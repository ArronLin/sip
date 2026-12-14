/**
 * [INPUT]: none
 * [OUTPUT]: exports relative time, duration, timestamp formatting, and YouTube URL helpers
 * [POS]: Pure formatting utility module used by stream rows, media players, and transcript views
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */

export function formatRelativeTime(tsMs?: number | null): string {
  if (!tsMs || tsMs <= 0) return "";
  // Normalize seconds vs milliseconds
  const ms = tsMs < 1e12 ? tsMs * 1000 : tsMs;
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}天前`;
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const nowY = new Date().getFullYear();
  return y === nowY ? `${m}-${day}` : `${y}-${m}-${day}`;
}

export function formatDuration(seconds?: number | null): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Always returns a formatted playback clock (e.g. "00:00") even at 0 seconds. */
export function formatClock(seconds?: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function parseTimestampToSeconds(label: string): number | null {
  const parts = label.trim().split(":").map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

/** Extracts all unique [MM:SS] or [HH:MM:SS] timestamp anchors from AI Guide / AI Q&A text. */
export function extractTimestamps(text: string): { label: string; seconds: number }[] {
  const seen = new Set<string>();
  const out: { label: string; seconds: number }[] = [];
  const re = /\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const label = match[1];
    if (seen.has(label)) continue;
    const sec = parseTimestampToSeconds(label);
    if (sec !== null) {
      seen.add(label);
      out.push({ label, seconds: sec });
    }
    if (out.length >= 16) break;
  }
  return out;
}

/** Returns true when user input looks like a URL, RSS address, or @handle rather than a search keyword. */
export function looksLikeLink(input: string): boolean {
  const s = input.trim();
  if (!s || /\s/.test(s)) return false;
  const low = s.toLowerCase();
  if (
    low.startsWith("http://") ||
    low.startsWith("https://") ||
    low.startsWith("feed://") ||
    low.startsWith("podcast://") ||
    low.startsWith("itpc://") ||
    low.startsWith("rsshub://") ||
    low.startsWith("x:") ||
    low.startsWith("twitter:") ||
    low.startsWith("weibo:") ||
    low.startsWith("wb:") ||
    low.startsWith("bsky:") ||
    low.startsWith("bluesky:") ||
    low.startsWith("jike:") ||
    low.startsWith("jike://") ||
    s.startsWith("@")
  ) {
    return true;
  }
  // Domain-like patterns such as "weekly.tw93.fun/rss.xml" or "youtube.com/@lexfridman"
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(s);
}

export function isLikelySocialUrl(input: string): boolean {
  const s = input.trim().toLowerCase();
  return (
    s.startsWith("rsshub://") ||
    s.startsWith("x:") ||
    s.startsWith("twitter:") ||
    s.startsWith("weibo:") ||
    s.startsWith("wb:") ||
    s.startsWith("bsky:") ||
    s.startsWith("bluesky:") ||
    s.startsWith("jike:") ||
    s.startsWith("jike://") ||
    s.includes("x.com/") ||
    s.includes("twitter.com/") ||
    s.includes("weibo.com/") ||
    s.includes("m.weibo.cn/") ||
    s.includes("bsky.app/profile/") ||
    s.includes("okjike.com/") ||
    s.includes("rsshub.app/") ||
    s.includes("rsshub.")
  );
}

export function isLikelyMediaUrl(input: string): boolean {
  const s = input.trim().toLowerCase();
  if (isLikelySocialUrl(s)) return false;
  return (
    s.includes("youtube.com") ||
    s.includes("youtu.be") ||
    s.includes("podcasts.apple.com") ||
    s.includes("xiaoyuzhoufm.com") ||
    s.includes("xyzfm.space") ||
    s.includes("feeds.megaphone.fm") ||
    s.includes("anchor.fm") ||
    s.includes("fireside.fm") ||
    s.includes("transistor.fm") ||
    s.includes("buzzsprout.com") ||
    s.includes("simplecast.com") ||
    s.includes("libsyn.com") ||
    s.includes("podbean.com") ||
    s.includes("ximalaya.com") ||
    s.includes("typlog.com") ||
    s.includes("firstory.me") ||
    s.includes("acast.com") ||
    s.includes("castbox.fm") ||
    s.includes("omnycontent.com") ||
    s.includes("audioboom.com")
  );
}
