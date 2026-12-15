/**
 * [INPUT]: Pure word-comparison and shadowing timing math; zero runtime dependencies.
 * [OUTPUT]: exports SHADOW_PAUSE_MIN, SHADOW_PAUSE_MAX, SHADOW_PAUSE_PRESETS, SHADOW_ACOUSTIC_RELEASE_MS, SHADOW_CONSERVATIVE_PAUSE_MS, SHADOW_TEXT_STABLE_MS, shouldCommitShadowUtterance, normalizeShadowPauseSec, computeShadowWaitMs, compareShadowWords, passesShadow, shadowWordStats, computeSessionDisplay.
 * [POS]: Pure scoring and pause-timing engine powering ShadowingBar in MediaTranscriptBody and MediaWorkspace.
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
export const SHADOW_PAUSE_MIN = 2;
export const SHADOW_PAUSE_MAX = 60;
export const SHADOW_PAUSE_PRESETS = [0, 6, 10, 15] as const;

/** Cindy-inspired dual-clock voice release thresholds (ms). */
export const SHADOW_ACOUSTIC_RELEASE_MS = 900;
export const SHADOW_CONSERVATIVE_PAUSE_MS = 1250;
export const SHADOW_TEXT_STABLE_MS = 350;
export const SHADOW_CLEAR_SPEECH_FRAMES = 4;

/**
 * Dual-clock utterance commit heuristic:
 * - Sustained clear speech (>= 4 voiced frames) commits at 900ms acoustic release for snappy turnaround.
 * - Brief/soft speech falls back to conservative 1250ms pause so weak endings are never clipped.
 */
export function shouldCommitShadowUtterance(args: {
  isListening: boolean;
  isHearing: boolean;
  heardSinceClear: boolean;
  speechFrames: number;
  silentMs: number;
}): boolean {
  if (!args.isListening || args.isHearing || !args.heardSinceClear) return false;
  const threshold =
    args.speechFrames >= SHADOW_CLEAR_SPEECH_FRAMES
      ? SHADOW_ACOUSTIC_RELEASE_MS
      : SHADOW_CONSERVATIVE_PAUSE_MS;
  return args.silentMs >= threshold;
}

export interface ShadowWordHit {
  word: string;
  ok: boolean;
}

/** Normalizes a custom pause setting: 0 means smart/adaptive, otherwise clamped integer seconds in [2, 60]. */
export function normalizeShadowPauseSec(value: number | null | undefined): number {
  if (value == null || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(SHADOW_PAUSE_MAX, Math.max(SHADOW_PAUSE_MIN, Math.round(value)));
}

/** Computes timed-mode pause duration (ms) from sentence length and optional user override (seconds). */
export function computeShadowWaitMs(sentenceDurationSec: number, pauseSec?: number | null): number {
  const fixed = normalizeShadowPauseSec(pauseSec);
  if (fixed > 0) return fixed * 1000;
  const dur = Number.isFinite(sentenceDurationSec) && sentenceDurationSec > 0 ? sentenceDurationSec : 2;
  const secs = Math.min(30, Math.max(5, Math.ceil(dur * 1.8 + 2.5)));
  return secs * 1000;
}

const normalizeToken = (raw: string) =>
  raw.toLowerCase().replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, "");

const tokenize = (text: string): string[] => {
  const trimmed = text.trim();
  if (!trimmed) return [];
  // Support CJK character matching when no whitespace is present alongside Latin word matching.
  if (!/\s/.test(trimmed) && /[\u4e00-\u9fff]/.test(trimmed)) {
    return [...trimmed].filter((c) => /[\p{L}\p{N}]/u.test(c));
  }
  return trimmed
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => normalizeToken(w).length > 0);
};

/** Compares reference text against heard ASR transcript, preserving order-flexible tolerance for minor ASR slips. */
export function compareShadowWords(targetText: string, heardText: string): ShadowWordHit[] {
  const targetTokens = targetText.trim().split(/\s+/).filter(Boolean);
  const heardNorms = tokenize(heardText).map(normalizeToken);
  if (targetTokens.length === 0) return [];
  let cursor = 0;
  return targetTokens.map((word) => {
    const clean = normalizeToken(word);
    if (!clean) return { word, ok: true };
    const hitIdx = heardNorms.findIndex((h, idx) => idx >= cursor && (h === clean || (clean.length >= 4 && h.startsWith(clean.slice(0, 4)))));
    if (hitIdx >= 0) {
      cursor = hitIdx + 1;
      return { word, ok: true };
    }
    const anywhere = heardNorms.some((h) => h === clean);
    return { word, ok: anywhere };
  });
}

/** Enough of the sentence was said: every word for <=3 words, at least 70% otherwise. */
export function passesShadow(words: { ok: boolean }[]): boolean {
  const n = words.length;
  if (!n) return true;
  const got = words.filter((w) => w.ok).length;
  return n <= 3 ? got === n : got >= Math.ceil(n * 0.7);
}

/** Per-sentence hit summary for UI feedback. */
export function shadowWordStats(words: { ok: boolean }[]): {
  got: number;
  total: number;
  ratio: number;
  pct: number;
} {
  const total = words.length;
  const got = words.filter((w) => w.ok).length;
  const ratio = total > 0 ? got / total : 0;
  return { got, total, ratio, pct: Math.round(ratio * 100) };
}

/** Session progress including the active sentence's best attempt. */
export function computeSessionDisplay(
  said: number,
  scoreSum: number,
  currentBest: number | null
): { count: number; avgPct: number } {
  if (currentBest !== null) {
    const count = said + 1;
    return { count, avgPct: Math.round(((scoreSum + currentBest) / count) * 100) };
  }
  return { count: said, avgPct: said > 0 ? Math.round((scoreSum / said) * 100) : 0 };
}
