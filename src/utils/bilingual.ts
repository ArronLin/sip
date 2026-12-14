/**
 * [INPUT]: depends on BilingualDisplayMode from "../types"
 * [OUTPUT]: exports BilingualBlockKind, TranslatableBlock, isNonChineseText, extractTranslatableBlocks, and composeBilingualHtml
 * [POS]: Core bilingual line/paragraph segmentation & non-natural-language filtering shared by BilingualArticleBody, ArticleReader, and SocialStreamView
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { signal } from "nsh";
import type { BilingualDisplayMode } from "../types";

export const bilingualToggleTick = signal(0);

export type BilingualMode = BilingualDisplayMode;
export type BilingualBlockKind = "heading" | "paragraph" | "list" | "quote" | "code";

export interface TranslatableBlock {
  kind: BilingualBlockKind;
  rawHtml: string;
  plainText: string;
  isBlockTag: boolean;
  translatable: boolean;
}

const TAG_RE = /<[^>]+>/g;
const BLOCK_SPLIT_RE =
  /(<(?:p|h[1-6]|li|blockquote|pre|div)\b[^>]*>[\s\S]*?<\/(?:p|h[1-6]|li|blockquote|pre|div)>)/gi;

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'");
}

function stripTagsToPlain(html: string): string {
  return decodeBasicEntities(
    html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(TAG_RE, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function detectBlockKind(part: string): BilingualBlockKind {
  const lower = part.trim().slice(0, 18).toLowerCase();
  if (/^<(?:pre|code)\b/.test(lower)) return "code";
  if (/^<h[1-6]\b/.test(lower)) return "heading";
  if (/^<li\b/.test(lower)) return "list";
  if (/^<blockquote\b/.test(lower)) return "quote";
  return "paragraph";
}

function isPureNoiseLine(plain: string): boolean {
  const t = plain.trim();
  if (!t) return true;
  // Pure URLs, pure @handles, hashtags, or numeric/symbol strings need no translation
  const withoutRefs = t
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/@[A-Za-z0-9_.\-]+/g, "")
    .replace(/#[A-Za-z0-9_.\-]+/g, "")
    .replace(/[\d.,:%$/+\-–—()[\]{}•·\s]+/g, "")
    .trim();
  return withoutRefs.length < 4;
}

/**
 * 判断文本是否以非中文内容为主。
 * 规则：排除 URL/@handle/数字与代码块后，若存在足够外文字符且汉字占比低于 15%，则判定为需翻译的非中文段落。
 */
export function isNonChineseText(raw: string): boolean {
  const plain = stripTagsToPlain(raw).replace(/https?:\/\/\S+/gi, "").trim();
  if (plain.length < 8 || isPureNoiseLine(plain)) return false;
  const cjkMatches = plain.match(/[\u4E00-\u9FFF]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const kanaMatches = plain.match(/[\u3040-\u30FF]/g);
  if ((kanaMatches?.length ?? 0) >= 3) return true;
  const nonSpaceLen = plain.replace(/\s+/g, "").length;
  if (nonSpaceLen === 0) return false;
  const foreignLetters = plain.match(/[A-Za-z\uAC00-\uD7AF\u0400-\u04FF]/g)?.length ?? 0;
  if (foreignLetters < 6) return false;
  return cjkCount / nonSpaceLen < 0.15;
}

function splitParagraphInnerLines(part: string): string[] {
  const trimmed = part.trim();
  const pMatch = trimmed.match(/^<p\b[^>]*>([\s\S]*)<\/p>$/i);
  const inner = pMatch ? pMatch[1] : (!/^</.test(trimmed) ? trimmed : null);
  if (!inner) return [trimmed];

  // Double breaks always split into separate aligned blocks
  const byDouble = inner
    .split(/(?:<br\s*\/?>\s*){2,}|\n{2,}/gi)
    .map((s) => s.trim())
    .filter(Boolean);
  if (byDouble.length > 1) {
    return byDouble.map((seg) => `<p>${seg}</p>`);
  }

  // Single line breaks inside social threads split line-by-line when lines are distinct sentences (>= 18 chars)
  const bySingle = inner
    .split(/<br\s*\/?>|\n/gi)
    .map((s) => s.trim())
    .filter(Boolean);
  if (
    bySingle.length > 1 &&
    bySingle.length <= 16 &&
    bySingle.some((seg) => stripTagsToPlain(seg).length >= 18)
  ) {
    return bySingle.map((seg) => `<p>${seg}</p>`);
  }

  return [pMatch ? trimmed : `<p>${trimmed}</p>`];
}

/**
 * 将 HTML 或纯文本拆分为可独立逐行/逐段对照的翻译单元，跳过代码块、纯 URL 与数字行。
 */
export function extractTranslatableBlocks(htmlOrText: string): {
  blocks: TranslatableBlock[];
  translatableTexts: string[];
  blockToTextIdx: (number | null)[];
} {
  const trimmed = (htmlOrText || "").trim();
  if (!trimmed) return { blocks: [], translatableTexts: [], blockToTextIdx: [] };

  const coarseParts = /<(?:p|h[1-6]|li|blockquote|pre|div)\b/i.test(trimmed)
    ? trimmed.split(BLOCK_SPLIT_RE).filter((part) => part.trim().length > 0)
    : trimmed.split(/\n{2,}/).filter((part) => part.trim().length > 0);

  const rawParts: string[] = [];
  for (const part of coarseParts) {
    const kind = detectBlockKind(part);
    if (kind === "paragraph") {
      rawParts.push(...splitParagraphInnerLines(part));
    } else {
      rawParts.push(part);
    }
  }

  const blocks: TranslatableBlock[] = [];
  const translatableTexts: string[] = [];
  const blockToTextIdx: (number | null)[] = [];

  for (const part of rawParts) {
    const kind = detectBlockKind(part);
    const isBlock = /^<(?:p|h[1-6]|li|blockquote|pre|div)\b/i.test(part.trim());
    const plain = stripTagsToPlain(part);
    const wrapped = isBlock ? part : `<p>${part.replace(/\n/g, "<br/>")}</p>`;
    const canTranslate =
      kind !== "code" &&
      plain.length >= 4 &&
      isNonChineseText(plain) &&
      translatableTexts.length < 48;

    blocks.push({
      kind,
      rawHtml: wrapped,
      plainText: plain,
      isBlockTag: isBlock,
      translatable: canTranslate,
    });

    if (canTranslate) {
      blockToTextIdx.push(translatableTexts.length);
      translatableTexts.push(plain);
    } else {
      blockToTextIdx.push(null);
    }
  }

  return { blocks, translatableTexts, blockToTextIdx };
}

/**
 * 为外链全文字段或纯 HTML 输出降级合成双语 HTML。
 */
export function composeBilingualHtml(
  htmlOrText: string,
  translations: Record<string, string>,
  mode: BilingualDisplayMode,
): string {
  if (mode === "orig") return htmlOrText;

  const { blocks } = extractTranslatableBlocks(htmlOrText);
  if (blocks.length === 0) return htmlOrText;

  const out: string[] = [];
  for (const blk of blocks) {
    const zh = translations[blk.plainText];
    if (mode === "zh") {
      if (zh) {
        out.push(`<p>${escapeHtml(zh)}</p>`);
      } else {
        out.push(blk.rawHtml);
      }
      continue;
    }

    out.push(blk.rawHtml);
    if (zh && zh.trim() !== blk.plainText) {
      out.push(`<blockquote data-sip-bilingual="1">${escapeHtml(zh)}</blockquote>`);
    }
  }

  return out.join("\n");
}
