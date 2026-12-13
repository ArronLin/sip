/**
 * [INPUT]: depends on bundled WOFF2 font assets in assets/fonts/ (auto-registered before first frame by NSH)
 * [OUTPUT]: exports FONT_OPTIONS and resolveFontFamily() mapping user setting keys to registered native font families
 * [POS]: Typography registry powering Sip's editorial Chinese reading fonts (LXGW WenKai, Noto Serif SC, Noto Sans SC)
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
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

export function resolveFontFamily(id: string): string {
  const found = FONT_OPTIONS.find((f) => f.id === id);
  return found ? found.family : WENKAI_FAMILY;
}
