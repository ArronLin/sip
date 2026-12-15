/**
 * [INPUT]: depends on TextViewDocument, TextViewBlock, TextViewInline from "nsh/base", HighlightItem from "../api/client"
 * [OUTPUT]: exports HIGHLIGHT_PALETTE, parseHighlightColor, stripHighlightColorTag, and applyHighlightsToDocument
 * [POS]: Pure AST utility injecting saved user highlights as native TextView `{ type: "highlight", color }` spans inside ArticleReader
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import type { TextViewBlock, TextViewDocument, TextViewInline } from "nsh/base";
import type { HighlightItem } from "../types";

export interface HighlightColorDef {
  id: "amber" | "rose" | "violet" | "sky" | "emerald";
  label: string;
  dot: string;
  bg: string;
  darkBg: string;
  cardClass: string;
}

/**
 * Sip's canonical 5-color highlight palette — aligned 1:1 with WeRead's 5 colors
 * (5/0 黄 -> amber, 1 红 -> rose, 2 紫 -> violet, 3 蓝 -> sky, 4 绿 -> emerald).
 */
export const HIGHLIGHT_PALETTE: readonly HighlightColorDef[] = [
  {
    id: "amber",
    label: "暖黄",
    dot: "#F59E0B",
    bg: "#FEF08A",
    darkBg: "#4A3B12",
    cardClass: "bg-[#FFFBEB] dark:bg-[#272113] border border-[#F5E3A8] dark:border-[#463A1D]",
  },
  {
    id: "rose",
    label: "柔红",
    dot: "#EF4444",
    bg: "#FECDD3",
    darkBg: "#4C1D24",
    cardClass: "bg-[#FFF5F5] dark:bg-[#2A191B] border border-[#FAD2D5] dark:border-[#4D282C]",
  },
  {
    id: "violet",
    label: "淡紫",
    dot: "#8B5CF6",
    bg: "#DDD6FE",
    darkBg: "#352554",
    cardClass: "bg-[#F9F6FF] dark:bg-[#231C32] border border-[#E2D8FA] dark:border-[#3E305C]",
  },
  {
    id: "sky",
    label: "晴蓝",
    dot: "#3B82F6",
    bg: "#BFDBFE",
    darkBg: "#1E3A5F",
    cardClass: "bg-[#F4F9FF] dark:bg-[#172334] border border-[#CFE3FA] dark:border-[#293E5C]",
  },
  {
    id: "emerald",
    label: "浅翠",
    dot: "#10B981",
    bg: "#A7F3D0",
    darkBg: "#164434",
    cardClass: "bg-[#F2FBF7] dark:bg-[#152820] border border-[#C6EEDF] dark:border-[#25493A]",
  },
] as const;

const COLOR_BY_ID: Record<HighlightColorDef["id"], HighlightColorDef> = {
  amber: HIGHLIGHT_PALETTE[0],
  rose: HIGHLIGHT_PALETTE[1],
  violet: HIGHLIGHT_PALETTE[2],
  sky: HIGHLIGHT_PALETTE[3],
  emerald: HIGHLIGHT_PALETTE[4],
};

function resolveColorToken(raw: string): HighlightColorDef | null {
  const token = raw.trim().toLowerCase();
  if (!token) return null;
  if (["rose", "red", "pink", "coral", "crimson", "柔红", "柔粉", "红色", "红"].includes(token)) {
    return COLOR_BY_ID.rose;
  }
  if (["violet", "purple", "lavender", "plum", "淡紫", "紫色", "紫"].includes(token)) {
    return COLOR_BY_ID.violet;
  }
  if (["sky", "blue", "cyan", "indigo", "晴蓝", "蓝色", "蓝"].includes(token)) {
    return COLOR_BY_ID.sky;
  }
  if (["emerald", "green", "olive", "sage", "mint", "浅翠", "绿色", "绿"].includes(token)) {
    return COLOR_BY_ID.emerald;
  }
  if (["amber", "yellow", "orange", "gold", "暖黄", "黄色", "黄"].includes(token)) {
    return COLOR_BY_ID.amber;
  }
  return null;
}

function extractColorFromNotePrefix(note: string): HighlightColorDef | null {
  const trimmed = note.trimStart();
  const m = trimmed.match(/^\[(?:color:)?([^\]]+)\]/i);
  if (!m) return null;
  return resolveColorToken(m[1]);
}

/**
 * Resolves a highlight's visual color from its structured `color` field and/or legacy `note` prefix.
 * Accepts either `(note)` (legacy single-arg) or `(color, note)` (preferred structured form).
 */
export function parseHighlightColor(
  colorOrNote?: string | null,
  legacyNote?: string | null
): HighlightColorDef {
  const first = (colorOrNote ?? "").trim();
  const second = (legacyNote ?? "").trim();

  if (legacyNote !== undefined) {
    const fromNote = extractColorFromNotePrefix(second);
    const fromField = resolveColorToken(first);
    if (fromField && !(fromField.id === "amber" && fromNote)) {
      return fromField;
    }
    if (fromNote) return fromNote;
    if (fromField) return fromField;
    return COLOR_BY_ID.amber;
  }

  return resolveColorToken(first) ?? extractColorFromNotePrefix(first) ?? COLOR_BY_ID.amber;
}

export function stripHighlightColorTag(note: string): string {
  let rest = (note || "").trim();
  while (rest.startsWith("[")) {
    const m = rest.match(/^\[(?:color:)?([^\]]+)\]\s*/i);
    if (!m || !resolveColorToken(m[1])) break;
    rest = rest.slice(m[0].length).trimStart();
  }
  return rest.trim();
}

interface HighlightNeedle {
  text: string;
  bg: string;
}

function buildNeedles(items: HighlightItem[], scheme: "light" | "dark" = "light"): HighlightNeedle[] {
  const needles: HighlightNeedle[] = [];
  const isDark = scheme === "dark";
  for (const h of items) {
    const color = parseHighlightColor(h.color, h.note || "");
    const fill = isDark ? color.darkBg : color.bg;
    const raw = (h.quoteOrig || "").trim();
    if (!raw) continue;
    // Split multi-paragraph selections into individual matchable lines so each paragraph lights up cleanly
    const lines = raw
      .split(/\r?\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    for (const line of lines) {
      needles.push({ text: line, bg: fill });
    }
  }
  // Longer quotes first to avoid partial shadowing
  needles.sort((a, b) => b.text.length - a.text.length);
  return needles;
}

function highlightTextString(text: string, needles: HighlightNeedle[]): TextViewInline[] | null {
  if (!text || needles.length === 0) return null;

  // Find earliest match among all needles
  let bestIdx = -1;
  let bestNeedle: HighlightNeedle | null = null;
  for (const n of needles) {
    const idx = text.indexOf(n.text);
    if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx;
      bestNeedle = n;
    }
  }
  if (bestIdx === -1 || !bestNeedle) return null;

  const out: TextViewInline[] = [];
  const before = text.slice(0, bestIdx);
  const match = text.slice(bestIdx, bestIdx + bestNeedle.text.length);
  const after = text.slice(bestIdx + bestNeedle.text.length);

  if (before) {
    const sub = highlightTextString(before, needles);
    if (sub) out.push(...sub);
    else out.push({ type: "text", text: before });
  }
  out.push({
    type: "highlight",
    color: bestNeedle.bg,
    content: [{ type: "text", text: match }],
  });
  if (after) {
    const sub = highlightTextString(after, needles);
    if (sub) out.push(...sub);
    else out.push({ type: "text", text: after });
  }
  return out;
}

function collectPlainText(inlines: TextViewInline[]): string {
  let out = "";
  for (const node of inlines) {
    if (node.type === "text") out += node.text;
    else if (node.type === "code") out += node.code;
    else if (node.type === "keyboard") out += node.text;
    else if (node.type === "break") out += "\n";
    else if ("content" in node && Array.isArray(node.content)) {
      out += collectPlainText(node.content);
    }
  }
  return out;
}

function mapInlines(inlines: TextViewInline[], needles: HighlightNeedle[]): TextViewInline[] {
  let changed = false;
  const result: TextViewInline[] = [];

  for (const node of inlines) {
    if (node.type === "text") {
      const split = highlightTextString(node.text, needles);
      if (split) {
        result.push(...split);
        changed = true;
      } else {
        result.push(node);
      }
    } else if (
      node.type === "strong" ||
      node.type === "emphasis" ||
      node.type === "strikethrough" ||
      node.type === "underline" ||
      node.type === "superscript" ||
      node.type === "subscript" ||
      node.type === "small" ||
      node.type === "textStyle" ||
      node.type === "link"
    ) {
      const nextContent = mapInlines(node.content, needles);
      if (nextContent !== node.content) {
        changed = true;
        result.push({ ...node, content: nextContent });
      } else {
        result.push(node);
      }
    } else {
      result.push(node);
    }
  }

  // Fallback for selections that span across bold/link boundaries inside a single block:
  // If direct per-text-node matching didn't catch a needle contained in the block's flattened text,
  // highlight matching segments at block level cleanly.
  if (!changed && inlines.length > 1) {
    const flat = collectPlainText(inlines);
    for (const n of needles) {
      if (n.text.length >= 6 && flat.includes(n.text)) {
        const split = highlightTextString(flat, needles);
        if (split) return split;
      }
    }
  }

  return changed ? result : inlines;
}

function mapBlocks(blocks: TextViewBlock[], needles: HighlightNeedle[]): TextViewBlock[] {
  return blocks.map((block) => {
    switch (block.type) {
      case "paragraph":
        return { ...block, content: mapInlines(block.content, needles) };
      case "heading":
        return { ...block, content: mapInlines(block.content, needles) };
      case "blockquote":
        return { ...block, children: mapBlocks(block.children, needles) };
      case "list":
        return {
          ...block,
          items: block.items.map((item) => ({
            ...item,
            children: mapBlocks(item.children, needles),
          })),
        };
      case "details":
        return {
          ...block,
          summary: mapInlines(block.summary, needles),
          children: mapBlocks(block.children, needles),
        };
      case "table":
        return {
          ...block,
          head: block.head.map((cell) => ({
            ...cell,
            content: mapInlines(cell.content, needles),
          })),
          rows: block.rows?.map((row) =>
            row.map((cell) => ({
              ...cell,
              content: mapInlines(cell.content, needles),
            }))
          ),
        };
      default:
        return block;
    }
  });
}

export function applyHighlightsToDocument(
  doc: TextViewDocument,
  items: HighlightItem[],
  scheme: "light" | "dark" = "light"
): TextViewDocument {
  if (!items || items.length === 0) return doc;
  const needles = buildNeedles(items, scheme);
  if (needles.length === 0) return doc;
  return {
    ...doc,
    blocks: mapBlocks(doc.blocks, needles),
  };
}
