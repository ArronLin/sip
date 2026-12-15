/**
 * [INPUT]: pure geometry and scroll-intent heuristics with zero external dependencies
 * [OUTPUT]: exports wheel/drag unpin & repin predicates and createProgrammaticScrollGuard to prevent auto-follow from fighting user scrolling
 * [POS]: Shared scroll-follow intent controller used by MediaTranscriptBody and AI Q&A streams
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

export const UNPIN_MIN_SCROLLABLE_PX = 1;
export const REPIN_AT_BOTTOM_PX = 10;
export const PROGRAMMATIC_SCROLL_GRACE_MS = 260;

export interface WheelIntent {
  deltaX?: number;
  deltaY?: number;
}

/** True when a wheel event expresses meaningful vertical scrolling rather than horizontal panning. */
export function isVerticalWheelIntent({ deltaX = 0, deltaY = 0 }: WheelIntent): boolean {
  if (Math.abs(deltaY) < 0.5) return false;
  return Math.abs(deltaY) >= Math.abs(deltaX);
}

/** True when the user scrolls upward on a scrollable container. */
export function shouldUnpinOnWheel(args: {
  deltaX?: number;
  deltaY?: number;
  scrollHeight: number;
  clientHeight: number;
}): boolean {
  const deltaY = args.deltaY ?? 0;
  if (deltaY >= 0 || !isVerticalWheelIntent(args)) return false;
  return args.scrollHeight - args.clientHeight > UNPIN_MIN_SCROLLABLE_PX;
}

/** True when the user scrolls back down to the bottom threshold and should re-engage auto-follow. */
export function shouldRepinOnWheel(args: {
  deltaX?: number;
  deltaY?: number;
  distanceFromBottom: number;
}): boolean {
  const deltaY = args.deltaY ?? 0;
  if (deltaY <= 0 || !isVerticalWheelIntent(args)) return false;
  return args.distanceFromBottom <= REPIN_AT_BOTTOM_PX;
}

export function shouldRepinAtBottom(distanceFromBottom: number): boolean {
  return distanceFromBottom <= REPIN_AT_BOTTOM_PX;
}

/**
 * Tracks a short grace window after programmatic scrollToIndex / scrollToEnd calls
 * so synthetic scroll events emitted by the native scroll view do not falsely unpin auto-follow.
 */
export interface ProgrammaticScrollGuard {
  markProgrammatic: (nowMs?: number) => void;
  isProgrammatic: (nowMs?: number) => boolean;
  clear: () => void;
}

export function createProgrammaticScrollGuard(
  graceMs: number = PROGRAMMATIC_SCROLL_GRACE_MS,
): ProgrammaticScrollGuard {
  let untilMs = 0;
  return {
    markProgrammatic(nowMs = Date.now()) {
      untilMs = nowMs + graceMs;
    },
    isProgrammatic(nowMs = Date.now()) {
      return nowMs <= untilMs;
    },
    clear() {
      untilMs = 0;
    },
  };
}
