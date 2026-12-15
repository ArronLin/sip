/**
 * [INPUT]: depends on bundled WOFF2 font assets in assets/fonts/ (auto-registered before first frame by NSH), registerFont/signal from "nsh", sipApi from ../api/client, and font types from ../types
 * [OUTPUT]: exports FONT_OPTIONS, systemFonts/loading signals, loadSystemFonts(), registerCustomFontNative(), syncCustomFontsToNative(), isBuiltInFont(), resolveFontFamily(), fontDisplayLabel(), and resolveBookWebFont()
 * [POS]: Unified typography registry powering Sip's bundled, imported custom, and macOS local system fonts across native Text and WKWebView book surfaces
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { registerFont, signal } from "nsh";
import { sipApi } from "../api/client";
import type { BookAppearance, CustomFontEntry, SystemFontEntry } from "../types";
import WENKAI_FAMILY from "../../assets/fonts/wenkai.woff2";
import NOTO_SERIF_FAMILY from "../../assets/fonts/notoserif.woff2";
import NOTO_SANS_FAMILY from "../../assets/fonts/notosans.woff2";
import ZHUQUE_FAMILY from "../../assets/fonts/zhuque.woff2";

export const FONT_OPTIONS = [
  { id: "LXGW WenKai", label: "霞鹜文楷", family: WENKAI_FAMILY },
  { id: "Noto Serif SC", label: "思源宋体", family: NOTO_SERIF_FAMILY },
  { id: "Noto Sans SC", label: "思源黑体", family: NOTO_SANS_FAMILY },
  { id: "Zhuque Fangsong", label: "朱雀仿宋", family: ZHUQUE_FAMILY },
  { id: "PingFang SC", label: "苹方系统", family: "PingFang SC" },
] as const;

export const systemFonts = signal<SystemFontEntry[]>([]);
export const systemFontsLoaded = signal(false);
export const systemFontsLoading = signal(false);
export const registeredCustomFamilies = signal<Record<string, string>>({});

let inFlightScan: Promise<SystemFontEntry[]> | null = null;

export function isBuiltInFont(id: string): boolean {
  return FONT_OPTIONS.some((f) => f.id === id);
}

export async function loadSystemFonts(refresh = false): Promise<SystemFontEntry[]> {
  if (!refresh && systemFontsLoaded() && systemFonts().length > 0) {
    return systemFonts();
  }
  if (inFlightScan && !refresh) {
    return inFlightScan;
  }
  systemFontsLoading.set(true);
  const job = (async () => {
    try {
      const res = await sipApi.listSystemFonts(refresh);
      const list = Array.isArray(res?.fonts) ? res.fonts : [];
      systemFonts.set(list);
      systemFontsLoaded.set(true);
      return list;
    } catch {
      return systemFonts();
    } finally {
      systemFontsLoading.set(false);
      inFlightScan = null;
    }
  })();
  inFlightScan = job;
  return job;
}

export async function registerCustomFontNative(
  entry: Pick<CustomFontEntry, "id" | "name">,
  source: Uint8Array | string
): Promise<string | null> {
  try {
    const res = await registerFont(source);
    const fam = res?.family;
    if (fam) {
      registeredCustomFamilies.update((prev) => ({
        ...prev,
        [entry.id]: fam,
        [entry.name]: fam,
      }));
      return fam;
    }
  } catch {
    // Headless test runners or unsupported sources fail gracefully without breaking UI
  }
  return null;
}

export async function syncCustomFontsToNative(
  customFonts: CustomFontEntry[],
  baseUrl?: string
): Promise<void> {
  if (!baseUrl || !Array.isArray(customFonts) || customFonts.length === 0) return;
  const reg = registeredCustomFamilies();
  for (const cf of customFonts) {
    if (reg[cf.id] || reg[cf.name]) continue;
    const url = `${baseUrl}/fonts/custom/${encodeURIComponent(cf.id)}`;
    await registerCustomFontNative(cf, url);
  }
}

export function resolveFontFamily(id: string): string {
  const found = FONT_OPTIONS.find((f) => f.id === id);
  if (found) return found.family;
  const custom = registeredCustomFamilies()[id];
  if (custom) return custom;
  const trimmed = (id || "").trim();
  if (trimmed && trimmed !== "system") return trimmed;
  return WENKAI_FAMILY;
}

export function fontDisplayLabel(id: string, customFonts: CustomFontEntry[] = []): string {
  const builtIn = FONT_OPTIONS.find((f) => f.id === id);
  if (builtIn) return builtIn.label;
  const sys = systemFonts().find((f) => f.family === id || f.id === id);
  if (sys) return sys.label || sys.family;
  const cf = customFonts.find((f) => f.name === id || f.id === id);
  if (cf) return cf.name;
  return id;
}

export function resolveBookWebFont(
  fontFamily: string,
  appearance: BookAppearance,
  baseUrl?: string
): { customFontName?: string; customFontUrl?: string } {
  if (!baseUrl || !fontFamily) return {};
  const cf = (appearance.customFonts || []).find(
    (f) => f.name === fontFamily || f.id === fontFamily
  );
  if (cf) {
    return {
      customFontName: cf.name,
      customFontUrl: `${baseUrl}/fonts/custom/${encodeURIComponent(cf.id)}`,
    };
  }
  const sf = systemFonts().find((f) => f.family === fontFamily && f.webServable);
  if (sf) {
    return {
      customFontName: sf.family,
      customFontUrl: `${baseUrl}/fonts/system/${encodeURIComponent(sf.id)}`,
    };
  }
  return {};
}
