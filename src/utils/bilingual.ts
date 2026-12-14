/**
 * [INPUT]: 无外部模块依赖，纯文本与轻量 HTML 段落处理
 * [OUTPUT]: 提供 isNonChineseText、extractTranslatableBlocks 与 composeBilingualHtml
 * [POS]: 双语对照核心工具，供 ArticleReader 与 SocialStreamView 共用
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

export type BilingualMode = "bilingual" | "zh" | "orig";

export interface TranslatableBlock {
  rawHtml: string;
  plainText: string;
  isBlockTag: boolean;
}

const TAG_RE = /<[^>]+>/g;
const BLOCK_SPLIT_RE = /(<(?:p|h[1-6]|li|blockquote|div)\b[^>]*>[\s\S]*?<\/(?:p|h[1-6]|li|blockquote|div)>)/gi;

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

/**
 * 判断文本是否以非中文内容为主。
 * 规则：若文本存在 >= 12 个有效字符且中文汉字占比低于 15%（含纯英/日/韩/多语），则判定为非中文需翻译。
 */
export function isNonChineseText(raw: string): boolean {
  const plain = stripTagsToPlain(raw).replace(/https?:\/\/\S+/gi, "").trim();
  if (plain.length < 10) return false;
  const cjkMatches = plain.match(/[\u4E00-\u9FFF]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  // Japanese Kana indicates Japanese content even when Kanji is present
  const kanaMatches = plain.match(/[\u3040-\u30FF]/g);
  if ((kanaMatches?.length ?? 0) >= 4) return true;
  const nonSpaceLen = plain.replace(/\s+/g, "").length;
  if (nonSpaceLen === 0) return false;
  // Require meaningful non-CJK text (letters or Hangul)
  const latinOrHangul = plain.match(/[A-Za-z\uAC00-\uD7AF\u0400-\u04FF]/g)?.length ?? 0;
  if (latinOrHangul < 8) return false;
  return cjkCount / nonSpaceLen < 0.15;
}

/**
 * 将 HTML 或纯文本拆分为可独立翻译的段落单元。
 */
export function extractTranslatableBlocks(htmlOrText: string): {
  blocks: TranslatableBlock[];
  translatableTexts: string[];
  blockToTextIdx: (number | null)[];
} {
  const trimmed = (htmlOrText || "").trim();
  if (!trimmed) return { blocks: [], translatableTexts: [], blockToTextIdx: [] };

  const rawParts = /<(?:p|h[1-6]|li|blockquote|div)\b/i.test(trimmed)
    ? trimmed.split(BLOCK_SPLIT_RE).filter(part => part.trim().length > 0)
    : trimmed.split(/\n{2,}/).filter(part => part.trim().length > 0);

  const blocks: TranslatableBlock[] = [];
  const translatableTexts: string[] = [];
  const blockToTextIdx: (number | null)[] = [];

  for (const part of rawParts) {
    const isBlock = /^<(?:p|h[1-6]|li|blockquote|div)\b/i.test(part.trim());
    const plain = stripTagsToPlain(part);
    const wrapped = isBlock ? part : `<p>${part.replace(/\n/g, "<br/>")}</p>`;
    blocks.push({ rawHtml: wrapped, plainText: plain, isBlockTag: isBlock });

    if (plain.length >= 4 && isNonChineseText(plain) && translatableTexts.length < 48) {
      blockToTextIdx.push(translatableTexts.length);
      translatableTexts.push(plain);
    } else {
      blockToTextIdx.push(null);
    }
  }

  return { blocks, translatableTexts, blockToTextIdx };
}

/**
 * 根据双语模式（bilingual / zh / orig）合成最终供 TextView 渲染的 HTML。
 * 中文译文使用 `<blockquote data-sip-bilingual="1">`，原生兼容 TextView 划词、高亮与深浅主题，无左竖线。
 */
export function composeBilingualHtml(
  htmlOrText: string,
  translations: Record<string, string>,
  mode: BilingualMode,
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

    // mode === "bilingual"
    out.push(blk.rawHtml);
    if (zh && zh.trim() !== blk.plainText) {
      out.push(`<blockquote data-sip-bilingual="1">${escapeHtml(zh)}</blockquote>`);
    }
  }

  return out.join("\n");
}
