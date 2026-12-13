/**
 * [INPUT]: none (pure design tokens for macOS native geometry, surface hierarchy, and NSVisualEffectView presets)
 * [OUTPUT]: SIP_ACCENT 统一橙色强调与深浅色链接。exports SIP_LAYOUT geometry tokens (TITLEBAR_SAFE_H, TOP_BAR_H, TRAFFIC_LIGHT_SAFE_LEFT, TOOLBAR_BTN_H) and SIP_BACKDROP macOS NSVisualEffectView presets
 * [POS]: Single source of truth for cross-column baseline alignment, native vibrancy, and hairline divider styling across SipShell, Sidebar, StreamList, ArticleReader, BookshelfView, BookReaderWorkspace, and CommandModal
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

// 小号链接加深，亮橙仅用于圆点、进度和描边。
export const SIP_ACCENT = {
  mark: "#E96F1A",
  text: "text-[#AF490C] dark:text-[#FFA45C]",
  icon: "text-[#D85D0B] dark:text-[#FFA45C]",
  link: (scheme: "light" | "dark") => scheme === "dark" ? "#FFA45C" : "#AF490C",
} as const;

export const SIP_LAYOUT = {
  /** Matches App.tsx titleBar={{ style: "hidden", height: 36 }} */
  TITLEBAR_SAFE_H: 36,
  /** Unified top header bar height across all columns & studio views */
  TOP_BAR_H: 48,
  /** Safe left inset when Sidebar is hidden so traffic lights never overlap content */
  TRAFFIC_LIGHT_SAFE_LEFT: 84,
  /** Unified toolbar button height (28px) for crisp horizontal visual alignment */
  TOOLBAR_BTN_H: 28,
} as const;

export const SIP_BACKDROP = {
  /** Authentic macOS Finder / Notes / Reeder translucent sidebar seeing softly behind the window */
  sidebar: {
    backdrop: {
      material: "sidebar" as const,
      blending: "behindWindow" as const,
      state: "followsWindowActiveState" as const,
    },
  },
  /** Floating Command Palette, Aa popovers, and dropdown menus */
  popover: {
    backdrop: {
      material: "popover" as const,
      blending: "withinWindow" as const,
      state: "active" as const,
    },
  },
  /** Floating reader HUD (Read-Aloud transport pill, selection bars) */
  hud: {
    backdrop: {
      material: "hudWindow" as const,
      blending: "withinWindow" as const,
      state: "active" as const,
    },
  },
  /** Sticky list header over scrolling stream items */
  header: {
    backdrop: {
      material: "headerView" as const,
      blending: "withinWindow" as const,
      state: "followsWindowActiveState" as const,
    },
  },
} as const;
