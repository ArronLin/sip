/**
 * [INPUT]: depends on TextView / TextViewBlock / TextViewDocument / TextViewImage / TextViewInline from "nsh/base", openImageLightbox from "../store/appStore", and resolveSocialMediaUrl from "./socialMeta"
 * [OUTPUT]: exports ArticleImageItem, PreparedDocumentImages, normalizeArticleImageUrl, isSkippableGalleryImage, looksLikeImageUrl, sanitizeImageCaption, prepareDocumentImages, openDocumentImageLightbox, and openMarkdownImageLightbox
 * [POS]: Pure AST utility normalizing inline document images across RSS, Obsidian, BilingualArticleBody, HnReaderPane, external fulltext, and AI companion Markdown so every image opens in the unified MediaLightbox with gallery paging
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {
  TextView,
  type TextViewBlock,
  type TextViewDocument,
  type TextViewImage,
  type TextViewInline,
} from "nsh/base";
import { openImageLightbox } from "../store/appStore";
import { resolveSocialMediaUrl } from "./socialMeta";

export interface ArticleImageItem {
  src: string;
  caption?: string | null;
}

export interface PreparedDocumentImages {
  doc: TextViewDocument;
  images: ArticleImageItem[];
}

const SKIP_GALLERY_SRC_RE =
  /(?:spacer|pixel|tracking|1x1|favicon|twemoji|emoji\/|shields\.io|badgen\.net|\.svg(?:$|\?))/i;

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif|bmp)(?:$|\?|#)/i;

const KNOWN_IMAGE_HOST_RE =
  /(?:substackcdn\.com\/image|substack-post-media|pbs\.twimg\.com\/media|sinaimg\.cn|mmbiz\.qpic\.cn|zhimg\.com|miro\.medium\.com|i\.imgur\.com|wp-content\/uploads|raw\.githubusercontent\.com|user-images\.githubusercontent\.com|private-user-images\.githubusercontent\.com)/i;

const GENERIC_CAPTION_RE =
  /^(?:image|img|photo|picture|pic|配图|X\s*配图|图片|cover|banner|avatar|\d+)$/i;

const BARE_FILENAME_RE = /^[\w.-]+\.(?:png|jpe?g|gif|webp|avif|svg)$/i;

/** Normalizes relative, protocol-relative, and anti-hotlink social/WeChat image URLs. */
export function normalizeArticleImageUrl(raw: string, baseUrl?: string | null): string {
  const trimmed = (raw ?? "").trim().replace(/&amp;/gi, "&");
  if (!trimmed) return "";

  const lower = trimmed.toLowerCase();
  if (lower.startsWith("data:") || lower.startsWith("file:") || lower.startsWith("blob:")) {
    return trimmed;
  }

  let resolved = trimmed;
  if (resolved.startsWith("//")) {
    resolved = `https:${resolved}`;
  } else if (!/^https?:\/\//i.test(resolved)) {
    const base = (baseUrl ?? "").trim();
    if (/^https?:\/\//i.test(base)) {
      try {
        resolved = new URL(resolved, base).href;
      } catch {
        // Keep original string if URL resolution fails
      }
    }
  }

  if (/^https?:\/\//i.test(resolved)) {
    return resolveSocialMediaUrl(resolved, "image");
  }
  return resolved;
}

/** Skips tracking pixels, tiny decorative icons/badges, and SVGs from the Lightbox gallery. */
export function isSkippableGalleryImage(img: TextViewImage): boolean {
  const src = (img.src ?? "").trim();
  if (!src) return true;
  if (/^data:image\/svg/i.test(src)) return true;
  if (SKIP_GALLERY_SRC_RE.test(src)) return true;
  if (typeof img.width === "number" && img.width > 0 && img.width <= 32) return true;
  if (typeof img.height === "number" && img.height > 0 && img.height <= 32) return true;
  return false;
}

/** Checks whether a link destination points directly to an image asset or CDN. */
export function looksLikeImageUrl(url: string): boolean {
  const clean = (url ?? "").trim();
  if (!clean) return false;
  return IMAGE_EXT_RE.test(clean) || KNOWN_IMAGE_HOST_RE.test(clean);
}

/** Filters generic placeholder alt/title strings into clean optional Lightbox captions. */
export function sanitizeImageCaption(img: TextViewImage): string | null {
  const raw = (img.title || img.alt || "").trim();
  if (!raw || raw.length <= 1) return null;
  if (GENERIC_CAPTION_RE.test(raw)) return null;
  if (/^https?:\/\//i.test(raw)) return null;
  if (BARE_FILENAME_RE.test(raw)) return null;
  if (raw.length > 160) return `${raw.slice(0, 159)}…`;
  return raw;
}

function isWhitespaceText(node: TextViewInline): boolean {
  return node.type === "text" && node.text.trim() === "";
}

function extractSoleImageFromLink(content: TextViewInline[]): (TextViewImage & { type: "image" }) | null {
  let found: (TextViewImage & { type: "image" }) | null = null;
  for (const child of content) {
    if (isWhitespaceText(child)) continue;
    if (child.type === "image" && !found) {
      found = child;
      continue;
    }
    return null;
  }
  return found;
}

function hasSingleNonWhitespaceInline(inlines: TextViewInline[], targetIdx: number): boolean {
  for (let i = 0; i < inlines.length; i++) {
    if (i === targetIdx) continue;
    if (!isWhitespaceText(inlines[i])) return false;
  }
  return true;
}

/**
 * Rewrites image URLs across a TextViewDocument AST, unwraps standalone/image-linked `<img>`
 * wrappers so clicks open the unified Lightbox instead of jumping out to the browser,
 * and collects clean gallery items in reading order.
 */
export function prepareDocumentImages(
  doc: TextViewDocument,
  opts?: { baseUrl?: string | null }
): PreparedDocumentImages {
  const baseUrl = opts?.baseUrl ?? null;
  const images: ArticleImageItem[] = [];
  const seenSrc = new Set<string>();

  function collectImage(img: TextViewImage): TextViewImage {
    const normalizedSrc = normalizeArticleImageUrl(img.src, baseUrl);
    const nextImg: TextViewImage =
      normalizedSrc && normalizedSrc !== img.src ? { ...img, src: normalizedSrc } : img;

    if (!isSkippableGalleryImage(nextImg) && nextImg.src && !seenSrc.has(nextImg.src)) {
      seenSrc.add(nextImg.src);
      images.push({
        src: nextImg.src,
        caption: sanitizeImageCaption(nextImg),
      });
    }
    return nextImg;
  }

  function mapInlines(inlines: TextViewInline[], allowUnwrapStandalone: boolean): TextViewInline[] {
    let changed = false;
    const out: TextViewInline[] = [];

    for (let i = 0; i < inlines.length; i++) {
      const node = inlines[i];
      if (node.type === "image") {
        const nextImg = collectImage(node);
        if (nextImg !== node) {
          changed = true;
          out.push({ type: "image", ...nextImg });
        } else {
          out.push(node);
        }
        continue;
      }

      if (node.type === "link") {
        const soleImg = extractSoleImageFromLink(node.content);
        if (soleImg) {
          const normalizedHref = normalizeArticleImageUrl(node.url, baseUrl);
          const candidateSrc = normalizeArticleImageUrl(soleImg.src, baseUrl);
          const candidateCheck: TextViewImage = { ...soleImg, src: candidateSrc };
          const isStandalone =
            allowUnwrapStandalone && hasSingleNonWhitespaceInline(inlines, i);
          if (
            !isSkippableGalleryImage(candidateCheck) &&
            (looksLikeImageUrl(normalizedHref) || looksLikeImageUrl(node.url) || isStandalone)
          ) {
            const collected = collectImage(soleImg);
            changed = true;
            out.push({ type: "image", ...collected });
            continue;
          }
        }

        const nextContent = mapInlines(node.content, false);
        if (nextContent !== node.content) {
          changed = true;
          out.push({ ...node, content: nextContent });
        } else {
          out.push(node);
        }
        continue;
      }

      if (
        node.type === "strong" ||
        node.type === "emphasis" ||
        node.type === "strikethrough" ||
        node.type === "underline" ||
        node.type === "superscript" ||
        node.type === "subscript" ||
        node.type === "small" ||
        node.type === "highlight" ||
        node.type === "textStyle"
      ) {
        const nextContent = mapInlines(node.content, false);
        if (nextContent !== node.content) {
          changed = true;
          out.push({ ...node, content: nextContent });
        } else {
          out.push(node);
        }
        continue;
      }

      out.push(node);
    }

    return changed ? out : inlines;
  }

  function mapBlocks(blocks: TextViewBlock[]): TextViewBlock[] {
    let changed = false;
    const nextBlocks = blocks.map((block) => {
      switch (block.type) {
        case "paragraph": {
          const nextContent = mapInlines(block.content, true);
          if (nextContent !== block.content) {
            changed = true;
            return { ...block, content: nextContent };
          }
          return block;
        }
        case "heading": {
          const nextContent = mapInlines(block.content, false);
          if (nextContent !== block.content) {
            changed = true;
            return { ...block, content: nextContent };
          }
          return block;
        }
        case "blockquote": {
          const nextChildren = mapBlocks(block.children);
          if (nextChildren !== block.children) {
            changed = true;
            return { ...block, children: nextChildren };
          }
          return block;
        }
        case "list": {
          let listChanged = false;
          const nextItems = block.items.map((item) => {
            const nextChildren = mapBlocks(item.children);
            if (nextChildren !== item.children) {
              listChanged = true;
              return { ...item, children: nextChildren };
            }
            return item;
          });
          if (listChanged) {
            changed = true;
            return { ...block, items: nextItems };
          }
          return block;
        }
        case "details": {
          const nextSummary = mapInlines(block.summary, false);
          const nextChildren = mapBlocks(block.children);
          if (nextSummary !== block.summary || nextChildren !== block.children) {
            changed = true;
            return { ...block, summary: nextSummary, children: nextChildren };
          }
          return block;
        }
        case "table": {
          let tableChanged = false;
          const nextHead = block.head.map((cell) => {
            const nextContent = mapInlines(cell.content, false);
            if (nextContent !== cell.content) {
              tableChanged = true;
              return { ...cell, content: nextContent };
            }
            return cell;
          });
          const nextRows = block.rows?.map((row) =>
            row.map((cell) => {
              const nextContent = mapInlines(cell.content, false);
              if (nextContent !== cell.content) {
                tableChanged = true;
                return { ...cell, content: nextContent };
              }
              return cell;
            })
          );
          if (tableChanged) {
            changed = true;
            return { ...block, head: nextHead, rows: nextRows };
          }
          return block;
        }
        case "custom": {
          const nextChildren = block.children ? mapBlocks(block.children) : undefined;
          const nextContent = block.content ? mapInlines(block.content, false) : undefined;
          if (nextChildren !== block.children || nextContent !== block.content) {
            changed = true;
            return { ...block, children: nextChildren, content: nextContent };
          }
          return block;
        }
        default:
          return block;
      }
    });

    return changed ? nextBlocks : blocks;
  }

  const nextBlocks = mapBlocks(doc.blocks);
  let footnotesChanged = false;
  const nextFootnotes = doc.footnotes?.map((fn) => {
    const nextChildren = mapBlocks(fn.children);
    if (nextChildren !== fn.children) {
      footnotesChanged = true;
      return { ...fn, children: nextChildren };
    }
    return fn;
  });

  const nextDoc: TextViewDocument =
    nextBlocks !== doc.blocks || footnotesChanged
      ? { ...doc, blocks: nextBlocks, footnotes: nextFootnotes }
      : doc;

  return { doc: nextDoc, images };
}

/** Opens the unified MediaLightbox at the clicked image within the prepared document gallery. */
export function openDocumentImageLightbox(
  images: ArticleImageItem[],
  clickedSrc: string,
  originUrl?: string | null
): void {
  const rawClicked = (clickedSrc ?? "").trim();
  const normalized = normalizeArticleImageUrl(rawClicked, originUrl);
  const idx = images.findIndex(
    (item) => item.src === rawClicked || (normalized !== "" && item.src === normalized)
  );
  if (idx >= 0) {
    openImageLightbox(
      images.map((item) => item.src),
      idx,
      {
        originUrl: originUrl ?? null,
        captions: images.map((item) => item.caption ?? null),
      }
    );
    return;
  }

  const fallback = normalized || rawClicked;
  if (!fallback) return;
  openImageLightbox([fallback], 0, { originUrl: originUrl ?? null });
}

/** Lazy on-click helper for Markdown surfaces (e.g. AI Companion Deep Read / Guide / Chat). */
export function openMarkdownImageLightbox(
  markdown: string,
  clickedSrc: string,
  originUrl?: string | null
): void {
  const parsed = TextView.parse(markdown || "");
  const prepared = prepareDocumentImages(parsed, { baseUrl: originUrl });
  openDocumentImageLightbox(prepared.images, clickedSrc, originUrl);
}
