/**
 * [INPUT]: depends on SocialPostMeta, SocialVideoMeta, SocialLinkCard, RssArticle from ../types and bookServer from ../store/bookStore
 * [OUTPUT]: exports SOCIAL_PLATFORM_REGISTRY, resolveSocialMediaUrl, extractSocialThumbnail, parseSocialMeta, platformBadgeMeta, stripLegacyQuotedTail, extractSocialPlainText, and prepareSocialArticleView
 * [POS]: Single source of truth for parsing structured social envelopes, normalizing/re-signing proxy media URLs, cleaning legacy quote pollution, and deduplicating social headlines across StreamList, ArticleReader, SocialStreamView, Sidebar, and PreviewDrawer
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { bookServer } from "../store/bookStore";
import type { RssArticle, SocialLinkCard, SocialPostMeta, SocialVideoMeta } from "../types";

export type SocialDisplayHint = "microblog" | "visual" | "longform";

export interface PlatformBadgeSpec {
  id: string;
  label: string;
  glyph: string;
  badgeBg: string;
  badgeFg: string;
  displayHint: SocialDisplayHint;
  pillClass: string;
  textClass: string;
}

export const SOCIAL_PLATFORM_REGISTRY: Record<string, PlatformBadgeSpec> = {
  x: {
    id: "x",
    label: "X",
    glyph: "𝕏",
    badgeBg: "#181715",
    badgeFg: "#FFFFFF",
    displayHint: "microblog",
    pillClass: "bg-[#EFECE6] dark:bg-[#252420]",
    textClass: "text-[#3D3A34] dark:text-[#D5D0C7]",
  },
  weibo: {
    id: "weibo",
    label: "微博",
    glyph: "微",
    badgeBg: "#E65100",
    badgeFg: "#FFFFFF",
    displayHint: "microblog",
    pillClass: "bg-[#FFF3E6] dark:bg-[#322315]",
    textClass: "text-[#AF490C] dark:text-[#FFA45C]",
  },
  bluesky: {
    id: "bluesky",
    label: "Bluesky",
    glyph: "B",
    badgeBg: "#1D7AFC",
    badgeFg: "#FFFFFF",
    displayHint: "microblog",
    pillClass: "bg-[#EAF3FF] dark:bg-[#19283A]",
    textClass: "text-[#1D5FA7] dark:text-[#7BB8FF]",
  },
  jike: {
    id: "jike",
    label: "即刻",
    glyph: "J",
    badgeBg: "#FFE411",
    badgeFg: "#181715",
    displayHint: "microblog",
    pillClass: "bg-[#FEF7DB] dark:bg-[#332B12]",
    textClass: "text-[#8A6500] dark:text-[#FCD34D]",
  },
  threads: {
    id: "threads",
    label: "Threads",
    glyph: "@",
    badgeBg: "#272522",
    badgeFg: "#FFFFFF",
    displayHint: "microblog",
    pillClass: "bg-[#EFECE6] dark:bg-[#252420]",
    textClass: "text-[#3D3A34] dark:text-[#D5D0C7]",
  },
  mastodon: {
    id: "mastodon",
    label: "Mastodon",
    glyph: "M",
    badgeBg: "#5B43D6",
    badgeFg: "#FFFFFF",
    displayHint: "microblog",
    pillClass: "bg-[#EFEAFF] dark:bg-[#241E38]",
    textClass: "text-[#5842A8] dark:text-[#B9A8FF]",
  },
  xiaohongshu: {
    id: "xiaohongshu",
    label: "小红书",
    glyph: "红",
    badgeBg: "#FF2442",
    badgeFg: "#FFFFFF",
    displayHint: "visual",
    pillClass: "bg-[#FFEBEF] dark:bg-[#35181F]",
    textClass: "text-[#C81B34] dark:text-[#FF7D91]",
  },
  rsshub: {
    id: "rsshub",
    label: "RSSHub",
    glyph: "R",
    badgeBg: "#E96F1A",
    badgeFg: "#FFFFFF",
    displayHint: "longform",
    pillClass: "bg-[#EFECE6] dark:bg-[#252420]",
    textClass: "text-[#5C5952] dark:text-[#B5B0A6]",
  },
};

export const PLATFORM_ORDER = [
  "x",
  "weibo",
  "bluesky",
  "jike",
  "threads",
  "mastodon",
  "xiaohongshu",
  "rsshub",
] as const;

export function platformBadgeMeta(platform?: string | null): PlatformBadgeSpec {
  const key = (platform ?? "").trim().toLowerCase();
  return SOCIAL_PLATFORM_REGISTRY[key] ?? SOCIAL_PLATFORM_REGISTRY.rsshub;
}

export interface SocialThumbInfo {
  url: string;
  kind: "image" | "video" | "link" | "quoted";
  extraCount: number;
}

/**
 * 4 级社交列表缩略图兜底提取：
 * 1. 主帖首图（多图带 extraCount）；2. 主帖视频封面；3. 外链卡片图；4. 引用原帖配图/视频封面；5. art.image。
 */
export function extractSocialThumbnail(
  art: RssArticle,
  meta: SocialPostMeta | null,
): SocialThumbInfo | null {
  if (meta?.images && meta.images.length > 0) {
    const first = resolveSocialMediaUrl(meta.images[0], "image");
    if (first) {
      return {
        url: first,
        kind: "image",
        extraCount: Math.max(0, meta.images.length - 1),
      };
    }
  }
  if (meta?.video?.poster) {
    const poster = resolveSocialMediaUrl(meta.video.poster, "image");
    if (poster) return { url: poster, kind: "video", extraCount: 0 };
  }
  const linkThumb = meta?.linkCard?.thumb || meta?.links?.[0]?.thumb;
  if (linkThumb) {
    const url = resolveSocialMediaUrl(linkThumb, "image");
    if (url) return { url, kind: "link", extraCount: 0 };
  }
  if (meta?.quoted?.images && meta.quoted.images.length > 0) {
    const qImg = resolveSocialMediaUrl(meta.quoted.images[0], "image");
    if (qImg) return { url: qImg, kind: "quoted", extraCount: 0 };
  }
  if (meta?.quoted?.video?.poster) {
    const qPoster = resolveSocialMediaUrl(meta.quoted.video.poster, "image");
    if (qPoster) return { url: qPoster, kind: "quoted", extraCount: 0 };
  }
  if (art.image) {
    const fallback = resolveSocialMediaUrl(art.image, "image");
    if (fallback) {
      return { url: fallback, kind: art.videoUrl ? "video" : "image", extraCount: 0 };
    }
  }
  return null;
}

const REFERER_PROXY_HOSTS = [
  "sinaimg.cn",
  "weibocdn.com",
  "miaopai.com",
  "weibo.com",
  "weibo.cn",
  "qpic.cn",
  "qlogo.cn",
  "pximg.net",
  "jike.city",
  "ruguoapp.com",
  "twimg.com",
];

function unwrapLegacyLocalProxy(raw: string): string {
  const m = raw.match(/^https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/(?:img-proxy|media-proxy)\?([^#]+)/i);
  if (!m) return raw;
  try {
    const params = new URLSearchParams(m[1]);
    const orig = params.get("url");
    return orig && /^https?:\/\//i.test(orig) ? orig : raw;
  } catch {
    return raw;
  }
}

function normalizeCanonicalSocialUrl(raw: string): string {
  let u = unwrapLegacyLocalProxy(raw.trim());
  if (u.startsWith("http://") && (u.includes("sinaimg.cn") || u.includes("twimg.com") || u.includes("bsky.app") || u.includes("jike.city") || u.includes("ruguoapp.com"))) {
    u = `https://${u.slice("http://".length)}`;
  }
  if (u.includes("cdn.bsky.app/img/") && !/@(jpeg|jpg|png|webp)(\?|$)/i.test(u)) {
    const qIdx = u.indexOf("?");
    u = qIdx >= 0 ? `${u.slice(0, qIdx)}@jpeg${u.slice(qIdx)}` : `${u}@jpeg`;
  }
  return u;
}

function needsProxyForHost(url: string, kind: "image" | "video"): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (kind === "video") {
      return host.endsWith("twimg.com")
        || host.endsWith("weibocdn.com")
        || host.endsWith("sinaimg.cn")
        || host.endsWith("miaopai.com")
        || host.endsWith("jike.city")
        || host.endsWith("ruguoapp.com")
        || host.endsWith("bsky.app")
        || host.endsWith("bsky.network");
    }
    return REFERER_PROXY_HOSTS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

/**
 * 统一解析并修正社交媒体头像、图片、视频 URL：
 * 1. 自动解开旧版 SQLite 中残留的过期 `127.0.0.1:<oldPort>/img-proxy?...`；
 * 2. 补齐 Bluesky CDN 的 `@jpeg` 后缀与微博/twimg HTTPS；
 * 3. 对需要防盗链 Referer 或 Range 代理的宿主，使用当前运行的 `bookServer` 动态重写为 `/img-proxy` 或 `/media-proxy`。
 */
export function resolveSocialMediaUrl(raw?: string | null, kind: "image" | "video" = "image"): string {
  if (!raw) return "";
  const canonical = normalizeCanonicalSocialUrl(raw);
  if (!canonical) return "";
  if (!/^https?:\/\//i.test(canonical)) return canonical;
  const srv = bookServer();
  if (!srv?.baseUrl || !srv?.token) return canonical;
  if (!needsProxyForHost(canonical, kind)) return canonical;
  const endpoint = kind === "video" ? "media-proxy" : "img-proxy";
  return `${srv.baseUrl}/${endpoint}?token=${encodeURIComponent(srv.token)}&url=${encodeURIComponent(canonical)}`;
}

function resolveVideoMeta(v?: SocialVideoMeta | null): SocialVideoMeta | null {
  if (!v || !v.url) return null;
  const resolvedUrl = resolveSocialMediaUrl(v.url, "video");
  if (!resolvedUrl) return null;
  return {
    ...v,
    url: resolvedUrl,
    poster: v.poster ? resolveSocialMediaUrl(v.poster, "image") : null,
  };
}

function resolveLinkCard(c?: SocialLinkCard | null): SocialLinkCard | null {
  if (!c || !c.url) return null;
  return {
    ...c,
    thumb: c.thumb ? resolveSocialMediaUrl(c.thumb, "image") : null,
  };
}

export function parseSocialMeta(raw?: string | null): SocialPostMeta | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SocialPostMeta;
    if (!parsed || typeof parsed !== "object") return null;
    const rawLinks = Array.isArray(parsed.links) ? parsed.links : [];
    const primaryCard = resolveLinkCard(parsed.linkCard ?? null);
    const mergedLinks: SocialLinkCard[] = [];
    const seen = new Set<string>();
    for (const item of [...(primaryCard ? [primaryCard] : []), ...rawLinks]) {
      const resolved = resolveLinkCard(item);
      if (resolved && !seen.has(resolved.url)) {
        seen.add(resolved.url);
        mergedLinks.push(resolved);
      }
    }
    return {
      ...parsed,
      avatar: parsed.avatar ? resolveSocialMediaUrl(parsed.avatar, "image") : null,
      images: (Array.isArray(parsed.images) ? parsed.images : [])
        .map((img) => resolveSocialMediaUrl(img, "image"))
        .filter(Boolean),
      video: resolveVideoMeta(parsed.video ?? null),
      quoted: parsed.quoted
        ? {
            ...parsed.quoted,
            images: (Array.isArray(parsed.quoted.images) ? parsed.quoted.images : [])
              .map((img) => resolveSocialMediaUrl(img, "image"))
              .filter(Boolean),
            video: resolveVideoMeta(parsed.quoted.video ?? null),
          }
        : null,
      linkCard: mergedLinks[0] ?? null,
      links: mergedLinks,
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
