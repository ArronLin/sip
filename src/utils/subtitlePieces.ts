/**
 * [INPUT]: depends on splitCjk from ./subtitleText and TranscriptSegment/WordTiming from ../types
 * [OUTPUT]: exports pieces, pieceAt, timedPieces, wrapCjkLines, segmentProgress, isLiveGap, isUpcomingOrLiveError
 * [POS]: Subtitle piece chunking, word-level timing progression, balanced Chinese wrapping, and live-gap/premiere detection for MediaWorkspace and ShadowingBar
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import type { TranscriptSegment, WordTiming } from "../types";
import { splitCjk } from "./subtitleText";

const PIECES_CACHE_MAX = 300;
const piecesCache = new Map<string, string[]>();

/** Splits a subtitle block into reading-sized pieces (LRU cached). */
export function pieces(text: string, cjk: boolean): string[] {
  const key = `${cjk ? 1 : 0}|${text}`;
  const cached = piecesCache.get(key);
  if (cached) {
    piecesCache.delete(key);
    piecesCache.set(key, cached);
    return cached;
  }
  const res = split(text, cjk);
  piecesCache.set(key, res);
  if (piecesCache.size > PIECES_CACHE_MAX) {
    const oldest = piecesCache.keys().next().value;
    if (oldest !== undefined) piecesCache.delete(oldest);
  }
  return res;
}

function pushPiece(out: string[], piece: string, cjk: boolean, hard: number) {
  const trimmed = piece.trim();
  if (!trimmed) return;
  if (cjk && [...trimmed].length > hard) {
    for (const part of splitCjk(trimmed, hard)) {
      if (part.trim()) out.push(part.trim());
    }
    return;
  }
  out.push(trimmed);
}

function split(text: string, cjk: boolean): string[] {
  const soft = cjk ? 14 : 38;
  const hard = cjk ? 30 : 80;
  const units = cjk ? text.split(/(?<=[，。！？；：、,!?;]|\.(?!\d))/) : text.split(/(?<=\s)/);
  const out: string[] = [];
  let cur = "";
  for (let n = 0; n < units.length; n++) {
    const u = units[n];
    const nextStart = (units[n + 1] ?? "").trimStart()[0] ?? "";
    const continues = !cjk && /\.$/.test(u.trim()) && /[a-z0-9]/.test(nextStart);
    if (cur && (cur + u).trim().length > hard) {
      pushPiece(out, cur, cjk, hard);
      cur = "";
    }
    cur += u;
    const t = cur.trim();
    const last = u.trim();
    const abbrev =
      !cjk &&
      /^(?:[A-Z]\.)+(?:[A-Z]\.?)?$|^(?:Mr|Mrs|Ms|Dr|St|vs|etc|Inc|Co|Jr|Sr|No|Vol)\.$/.test(last);
    if (
      (!abbrev && !continues && /[。！？.!?]["”')）]*$/.test(t)) ||
      (t.length >= soft && /[，；：,;:]$/.test(t))
    ) {
      pushPiece(out, t, cjk, hard);
      cur = "";
    }
  }
  if (cur.trim()) pushPiece(out, cur, cjk, hard);
  return out.length ? out : [text];
}

/** Balanced 1- or 2-line display wrapping for Chinese video overlay subtitles. */
export function wrapCjkLines(
  text: string,
  maxPerLine = 16
): { lines: string[]; compact: boolean } {
  const clean = text.replace(/\s+/g, " ").trim();
  const len = [...clean].length;
  if (!clean || len <= maxPerLine) return { lines: clean ? [clean] : [], compact: false };
  const limit = len <= maxPerLine * 2 ? maxPerLine : Math.ceil(len / 2);
  const raw = splitCjk(clean, limit).map((s) => s.trim()).filter(Boolean);
  if (raw.length <= 2) return { lines: raw, compact: len > maxPerLine * 2 };
  const mid = Math.ceil(raw.length / 2);
  return {
    lines: [raw.slice(0, mid).join(""), raw.slice(mid).join("")],
    compact: true,
  };
}

/** Reading progress [0, 1] within a segment at playback time `t`, preferring word-level timestamps. */
export function segmentProgress(
  seg: { start: number; end: number; words?: WordTiming[] | null },
  t: number
): number {
  const words = seg.words;
  if (words && words.length >= 2) {
    let total = 0;
    const weights = new Array<number>(words.length);
    for (let i = 0; i < words.length; i++) {
      const w = words[i].w.trim().length || 1;
      weights[i] = w;
      total += w;
    }
    if (total > 0) {
      let acc = 0;
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        const wt = weights[i];
        if (t <= w.s) return Math.min(1, Math.max(0, acc / total));
        const end = Math.max(w.e, w.s + 0.02);
        if (t < end) {
          return Math.min(1, Math.max(0, (acc + wt * ((t - w.s) / (end - w.s))) / total));
        }
        acc += wt;
      }
      return 1;
    }
  }
  return Math.min(1, Math.max(0, (t - seg.start) / Math.max(0.5, seg.end - seg.start)));
}

/** Picks the reading piece corresponding to normalized progress [0, 1]. */
export function pieceAt(text: string, cjk: boolean, progress: number): string {
  const ps = pieces(text, cjk);
  const total = ps.reduce((n, p) => n + p.length, 0) || 1;
  let acc = 0;
  for (const p of ps) {
    acc += p.length;
    if (acc / total >= progress) return p;
  }
  return ps[ps.length - 1] ?? text;
}

const MIN_CUE = 1;

/** Splits a block into timed sub-cues for piece-by-piece shadowing and overlay tracking. */
export function timedPieces(
  text: string,
  cjk: boolean,
  start: number,
  end: number
): { start: number; end: number; text: string }[] {
  const ps = pieces(text, cjk);
  const total = ps.reduce((n, p) => n + p.length, 0) || 1;
  const out: { start: number; end: number; text: string }[] = [];
  let acc = 0;
  for (const p of ps) {
    const s = start + (end - start) * (acc / total);
    acc += p.length;
    const e = start + (end - start) * (acc / total);
    const last = out[out.length - 1];
    if (last && last.end - last.start < MIN_CUE) {
      last.end = e;
      last.text += (cjk ? "" : " ") + p;
    } else {
      out.push({ start: s, end: e, text: p });
    }
  }
  const last = out[out.length - 1];
  if (out.length > 1 && last.end - last.start < MIN_CUE) {
    const prev = out[out.length - 2];
    prev.end = last.end;
    prev.text += (cjk ? "" : " ") + last.text;
    out.pop();
  }
  return out;
}

/** Detects whether playback `time` sits inside an unreturned concurrent cloud ASR chunk gap. */
export function isLiveGap(
  segs: readonly Pick<TranscriptSegment, "start" | "end">[],
  heard: number,
  time: number
): boolean {
  if (time >= heard - 0.05) return true;
  if (!segs.length) return true;
  if (segs[0].start >= 15 && time < segs[0].start - 1.5) return true;
  for (let i = 0; i + 1 < segs.length; i++) {
    const end = segs[i].end;
    const nextStart = segs[i + 1].start;
    if (time <= end + 1.5) return false;
    if (time < nextStart - 1.5) return nextStart - end >= 25;
  }
  return false;
}

/** Returns true when a backend error indicates an upcoming YouTube premiere/livestream or unavailable recording. */
export function isUpcomingOrLiveError(msg: string | null | undefined): boolean {
  if (!msg) return false;
  const m = msg.toLowerCase();
  return (
    msg.includes("尚未开始") ||
    msg.includes("正在直播或首映中") ||
    msg.includes("回放暂不可用") ||
    m.includes("live event will begin") ||
    m.includes("premieres in") ||
    m.includes("live stream recording is not available") ||
    m.includes("is_upcoming")
  );
}
