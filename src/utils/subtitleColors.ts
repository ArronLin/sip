/**
 * [INPUT]: Pure color constants and hex normalization helpers; zero runtime dependencies.
 * [OUTPUT]: exports SUB_COLOR_SWATCHES, SUB_SCENE_PRESETS, normalizeSubColor, isSwatchColor, matchSubScenePreset, isDarkHex.
 * [POS]: Single source of truth for video subtitle colors and three viewing scene presets shared by SubtitleStyleEditor and MediaWorkspace.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export type SubColorId = "white" | "yellow" | "cyan" | "mint" | "coral" | "lavender";

export interface SubColorSwatch {
  id: SubColorId;
  label: string;
  hex: string;
}

/** High-contrast colors tuned for legibility over dark video frames and outline shadows. */
export const SUB_COLOR_SWATCHES: readonly SubColorSwatch[] = [
  { id: "white", label: "纯白", hex: "#ffffff" },
  { id: "yellow", label: "暖黄", hex: "#ffd54f" },
  { id: "cyan", label: "天青", hex: "#7dd3fc" },
  { id: "mint", label: "薄荷绿", hex: "#86efac" },
  { id: "coral", label: "浅珊瑚", hex: "#fda4af" },
  { id: "lavender", label: "淡紫", hex: "#d8b4fe" },
] as const;

export type SubScenePresetId = "classic" | "learn" | "cinema";

export interface SubScenePreset {
  id: SubScenePresetId;
  label: string;
  zh?: string;
  orig?: string;
  order: "zh-first" | "orig-first";
  look: "box" | "outline";
  previewZh: string;
  previewOrig: string;
}

/** Three curated viewing scenes bundling color pair, bilingual order, and backing look. */
export const SUB_SCENE_PRESETS: readonly SubScenePreset[] = [
  { id: "classic", label: "经典白", order: "zh-first", look: "outline", previewZh: "#ffffff", previewOrig: "#cbd5e1" },
  { id: "learn", label: "学英语", zh: "#ffffff", orig: "#ffd54f", order: "orig-first", look: "box", previewZh: "#ffffff", previewOrig: "#ffd54f" },
  { id: "cinema", label: "影院黄", zh: "#ffd54f", orig: "#ffffff", order: "zh-first", look: "outline", previewZh: "#ffd54f", previewOrig: "#ffffff" },
] as const;

const SWATCH_HEXES = new Set(SUB_COLOR_SWATCHES.map((s) => s.hex));

/** Validates and normalizes a CSS hex color to lowercase `#rrggbb`, returning undefined for empty or invalid values. */
export function normalizeSubColor(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return undefined;
}

/** Returns true when `hex` matches one of the curated preset swatches. */
export function isSwatchColor(raw?: string | null): boolean {
  const norm = normalizeSubColor(raw);
  return !!norm && SWATCH_HEXES.has(norm);
}

/** Returns the matching viewing scene preset id, or null when customized away from all scenes. */
export function matchSubScenePreset(state: {
  zh?: string | null;
  orig?: string | null;
  order?: "zh-first" | "orig-first";
  look?: "box" | "outline";
}): SubScenePresetId | null {
  const nz = normalizeSubColor(state.zh);
  const no = normalizeSubColor(state.orig);
  const order = state.order ?? "zh-first";
  const look = state.look ?? "box";
  for (const scene of SUB_SCENE_PRESETS) {
    if (scene.zh === nz && scene.orig === no && scene.order === order && scene.look === look) {
      return scene.id;
    }
  }
  return null;
}

/** Returns true when a normalized hex color has low relative luminance, so overlaid check icons use white. */
export function isDarkHex(raw?: string | null): boolean {
  const norm = normalizeSubColor(raw);
  if (!norm) return false;
  const r = parseInt(norm.slice(1, 3), 16);
  const g = parseInt(norm.slice(3, 5), 16);
  const b = parseInt(norm.slice(5, 7), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 145;
}
