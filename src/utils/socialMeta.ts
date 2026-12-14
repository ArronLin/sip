/**
 * [INPUT]: depends on SocialPostMeta and RssArticle from ../types
 * [OUTPUT]: exports parseSocialMeta, platformBadgeMeta, cleanLegacySocialHtml, splitSocialHeadline, and extractSocialPlainText
 * [POS]: Single source of truth for parsing structured social envelopes, cleaning legacy quote pollution, and deduplicating social headlines across StreamList, ArticleReader, SocialStreamView, and PreviewDrawer
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import type { RssArticle, SocialPostMeta } from "../types";

export interface PlatformBadgeSpec {
  id: string;
  label: string;
  pillClass: string;
  textClass: string;
}

const PLATFORM_SPECS: Record<string, PlatformBadgeSpec> = {
  x: {
    id: "x",
    label: "X",
    pillClass: "bg-[#EFECE6] dark:bg-[#252420]",
    textClass: "text-[#3D3A34] dark:text-[#D5D0C7]",
  },
  weibo: {
    id: "weibo",
    label: "微博",
    pillClass: "bg-[#FFF3E6] dark:bg-[#322315]",
    textClass: "text-[#AF490C] dark:text-[#FFA45C]",
  },
  bluesky: {
    id: "bluesky",
    label: "Bluesky",
    pillClass: "bg-[#EAF3FF] dark:bg-[#19283A]",
    textClass: "text-[#1D5FA7] dark:text-[#7BB8FF]",
  },
  jike: {
    id: "jike",
    label: "即刻",
    pillClass: "bg-[#FEF7DB] dark:bg-[#332B12]",
    textClass: "text-[#8A6500] dark:text-[#FCD34D]",
  },
  mastodon: {
    id: "mastodon",
    label: "Mastodon",
    pillClass: "bg-[#EFEAFF] dark:bg-[#241E38]",
    textClass: "text-[#5842A8] dark:text-[#B9A8FF]",
  },
  rsshub: {
    id: "rsshub",
    label: "RSSHub",
    pillClass: "bg-[#EFECE6] dark:bg-[#252420]",
    textClass: "text-[#5C5952] dark:text-[#B5B0A6]",
  },
};

export const PLATFORM_ORDER = ["x", "weibo", "bluesky", "jike", "mastodon", "rsshub"] as const;

export function platformBadgeMeta(platform?: string | null): PlatformBadgeSpec {
  const key = (platform ?? "").trim().toLowerCase();
  return PLATFORM_SPECS[key] ?? PLATFORM_SPECS.rsshub;
}

export function parseSocialMeta(raw?: string | null): SocialPostMeta | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SocialPostMeta;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      ...parsed,
      images: Array.isArray(parsed.images) ? parsed.images : [],
      quoted: parsed.quoted
        ? {
            ...parsed.quoted,
            images: Array.isArray(parsed.quoted.images) ? parsed.quoted.images : [],
          }
        : null,
      linkCard: parsed.linkCard ?? null,
    };
  } catch {
    return null;
  }
}

/** Strips legacy `\n\n> 引用 ...` or `<blockquote>` tails emitted by older sync runs when structured `quoted` metadata exists. */
export function stripLegacyQuotedTail(raw: string, hasQuoted: boolean): string {
  if (!raw) return "";
  let s = raw.trim();
  if (hasQuoted) {
    s = s
      .replace(/(?:\r?\n){1,3}>\s*(?:引用|转发)[^\r\n]*(?:\r?\n>[^\r\n]*)*/g, "")
      .replace(/<blockquote>\s*<(?:p|strong)>(?:引用|转发)[\s\S]*?<\/blockquote>/gi, "")
      .trim();
  }
  return s;
}

/** Converts HTML or plain social body to readable plain text (preserving line breaks). */
export function extractSocialPlainText(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface PreparedSocialView {
  hasDistinctHeadline: boolean;
  headline: string;
  bodyForTextView: string;
  plainBody: string;
}

/**
 * Prepares a social post for Sip's 3-pane ArticleReader:
 * - Removes legacy quote walls when `meta.quoted` is rendered separately.
 * - Avoids duplicate giant H1 titles on short micro-posts (e.g. tweets/weibos <= 180 chars).
 * - Preserves a single clean H1 headline on long-form social essays when the first line is a concise headline.
 */
export function prepareSocialArticleView(
  art: RssArticle,
  meta: SocialPostMeta | null,
  resolvedHeadline: string
): PreparedSocialView {
  const rawSource = stripLegacyQuotedTail(
    art.contentHtml || art.summary || "",
    Boolean(meta?.quoted)
  );
  const plain = extractSocialPlainText(rawSource);
  const lines = plain
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const firstLine = lines[0] ?? "";
  const isLongPost = plain.length > 180 && lines.length >= 2 && firstLine.length <= 72;

  if (!isLongPost) {
    return {
      hasDistinctHeadline: false,
      headline: "",
      bodyForTextView: rawSource || `<p>${art.summary || "暂无正文内容"}</p>`,
      plainBody: plain || art.summary || "",
    };
  }

  // Strip the exact leading headline paragraph from bodyForTextView so headline is not shown twice
  let cleanedHtml = rawSource;
  const escapedFirst = firstLine
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const leadingParaRe = new RegExp(
    `^\\s*(?:<p>\\s*${escapedFirst}\\s*</p>|${escapedFirst}(?:<br\\s*/?>|\\n)+)`,
    "i"
  );
  const stripped = cleanedHtml.replace(leadingParaRe, "").trim();
  if (stripped.length > 0 && stripped !== cleanedHtml) {
    cleanedHtml = stripped;
  }

  return {
    hasDistinctHeadline: true,
    headline: resolvedHeadline || firstLine,
    bodyForTextView: cleanedHtml,
    plainBody: plain,
  };
}
