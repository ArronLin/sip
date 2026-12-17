/**
 * [INPUT]: depends on AppUpdate and PackageUpdate types from "nsh/updater"
 * [OUTPUT]: exports SIP_RELEASES_URL, ResolvedUpdate, resolveAvailableUpdate (native shell update prioritized over TSX hot-package without swallowing errors), formatUpdateBytes, formatUpdateProgressText, and isAbortError
 * [POS]: Shared updater orchestration and formatting helpers reused by appStore startup check and SettingsAboutPanel
 * [PROTOCOL]: Update this header on change, then check ../GEMINI.md
 */
import type { AppUpdate, PackageUpdate } from "nsh/updater";

export const SIP_RELEASES_URL = "https://github.com/joeseesun/sip/releases/latest";

export type ResolvedUpdate =
  | {
      kind: "app";
      version: string;
      notes?: string | null;
      url: string;
      canInstall: boolean;
      shell: boolean;
    }
  | {
      kind: "pkg";
      version: string;
      build: number;
      notes?: string | null;
      size?: number | null;
    };

export interface ResolveUpdateDeps {
  checkApp: () => Promise<AppUpdate | null>;
  checkPkg: () => Promise<PackageUpdate | null>;
}

/**
 * Always prefer a native app shell update (zstd binary diff + Rust backend) over a
 * TSX-only hot-package so users on older shells never get stuck on mismatched native
 * kernels. Surfaces network/signature failures instead of falsely reporting up-to-date.
 */
export async function resolveAvailableUpdate(
  deps: ResolveUpdateDeps,
): Promise<ResolvedUpdate | null> {
  let appErr: unknown = null;
  let pkgErr: unknown = null;

  try {
    const app = await deps.checkApp();
    if (app) {
      return {
        kind: "app",
        version: app.version,
        notes: app.notes,
        url: app.url,
        canInstall: app.canInstall,
        shell: Boolean(app.shell),
      };
    }
  } catch (err) {
    appErr = err;
  }

  try {
    const pkg = await deps.checkPkg();
    if (pkg) {
      return {
        kind: "pkg",
        version: pkg.version,
        build: pkg.build,
        notes: pkg.notes,
        size: pkg.size ?? null,
      };
    }
  } catch (err) {
    pkgErr = err;
  }

  if (appErr || pkgErr) {
    throw appErr ?? pkgErr;
  }

  return null;
}

export function formatUpdateBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${Math.round(bytes)} B`;
}

export function formatUpdateProgressText(
  received: number,
  total?: number | null,
): { pct: number; text: string } {
  const safeReceived = Math.max(0, Number.isFinite(received) ? received : 0);
  const safeTotal = total && Number.isFinite(total) && total > 0 ? total : 0;
  if (safeTotal > 0) {
    const pct = Math.max(0, Math.min(100, Math.round((safeReceived / safeTotal) * 100)));
    return {
      pct,
      text: `正在下载并验证签名… ${pct}%（${formatUpdateBytes(safeReceived)} / ${formatUpdateBytes(safeTotal)}）`,
    };
  }
  if (safeReceived > 0) {
    return {
      pct: 0,
      text: `正在下载并验证签名… 已接收 ${formatUpdateBytes(safeReceived)}`,
    };
  }
  return {
    pct: 0,
    text: "正在连接 GitHub Releases 下载更新…",
  };
}

export function isAbortError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === "object") {
    const rec = err as { name?: unknown; code?: unknown };
    if (rec.name === "AbortError" || rec.code === "ABORT_ERR") return true;
  }
  const msg = String(err);
  return msg.includes("AbortError") || msg.includes("ABORT_ERR");
}
