/**
 * [INPUT]: depends on computed, signal from "nsh", DailyBriefingPayload from ../types, and sipTts from ../utils/ttsController
 * [OUTPUT]: exports BRIEFING_TTS_OWNER, BriefingAudioSegment, activeBriefingPayload, briefingAudioSegments, isBriefingAudioActive, isBriefingAudioPlaying, currentBriefingSegment, buildNaturalBriefingScript, startBriefingAudio, toggleBriefingAudio, togglePauseBriefingAudio, prevBriefingSegment, nextBriefingSegment, stopBriefingAudio
 * [POS]: Global persistent Daily Briefing audio session enabling natural podcast-style narration, cross-page continuous playback, live card highlighting, and one-click jump to the spoken article
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, signal } from "nsh";
import type { DailyBriefingPayload } from "../types";
import { sipTts, type TtsItem } from "../utils/ttsController";

export const BRIEFING_TTS_OWNER = "daily-briefing-audio";

export interface BriefingAudioSegment extends TtsItem {
  section: "intro" | "deep" | "brief" | "outro";
  label: string;
  articleId?: string;
  sourceName?: string;
  isExternal?: boolean;
}

export const activeBriefingPayload = signal<DailyBriefingPayload | null>(null);
export const briefingAudioSegments = signal<BriefingAudioSegment[]>([]);

export const isBriefingAudioActive = computed(() => {
  if (sipTts.ownerId() !== BRIEFING_TTS_OWNER) return false;
  const st = sipTts.state();
  return st === "playing" || st === "paused" || st === "loading";
});

export const isBriefingAudioPlaying = computed(() => {
  if (sipTts.ownerId() !== BRIEFING_TTS_OWNER) return false;
  const st = sipTts.state();
  return st === "playing" || st === "loading";
});

export const currentBriefingSegment = computed<BriefingAudioSegment | null>(() => {
  if (!isBriefingAudioActive()) return null;
  const segs = briefingAudioSegments();
  if (segs.length === 0) return null;
  const idx = Math.max(0, Math.min(sipTts.index(), segs.length - 1));
  return segs[idx] ?? null;
});

function timeGreeting(): string {
  const h = new Date().getHours();
  if (h < 11) return "早上好";
  if (h < 14) return "中午好";
  if (h < 18) return "下午好";
  return "晚上好";
}

function cleanSpoken(raw?: string | null): string {
  return (raw ?? "")
    .replace(/\s+/g, " ")
    .replace(/[•·|]+/g, "，")
    .trim();
}

const DEEP_TRANSITIONS = [
  "先来看今天最值得花时间细品的一篇",
  "接着看第二篇颇有启发的长文",
  "第三篇焦点",
  "还有一篇值得留意的深度观察",
];

/**
 * Turns the 3+10 Daily Briefing into a natural, podcast-style spoken script
 * with smooth editorial transitions instead of robotic numbered list recitals.
 */
export function buildNaturalBriefingScript(cur: DailyBriefingPayload): BriefingAudioSegment[] {
  const segments: BriefingAudioSegment[] = [];
  const headline = cleanSpoken(cur.headline);
  const subhead = cleanSpoken(cur.subhead);

  segments.push({
    id: `intro-${cur.date}`,
    section: "intro",
    label: `第 ${cur.issueNumber} 期 · ${headline || "今日细品"}`,
    text: `${timeGreeting()}，欢迎收听今日细品第 ${cur.issueNumber} 期，今天是 ${cur.date} ${cur.weekday}。${
      headline ? `今天的焦点是：${headline}。` : ""
    }${subhead ? `${subhead}。` : ""}接下来用几分钟，带你听完今天的重点。`,
  });

  cur.deepReads.forEach((d, idx) => {
    const lead = DEEP_TRANSITIONS[idx] ?? `接下来看来自 ${cleanSpoken(d.sourceName)} 的文章`;
    const source = cleanSpoken(d.sourceName);
    const title = cleanSpoken(d.title);
    const hook = cleanSpoken(d.hook);
    const why = cleanSpoken(d.why);
    const whyPart = why && why !== hook ? `值得读的原因在于：${why}。` : "";
    segments.push({
      id: `deep-${d.id}`,
      section: "deep",
      articleId: d.id,
      sourceName: d.sourceName,
      isExternal: d.isExternal,
      label: title || d.title,
      text: `${lead}，来自 ${source}，标题是《${title}》。${hook}。${whyPart}`,
    });
  });

  if (cur.briefs.length > 0) {
    let lastGroup = "";
    cur.briefs.forEach((b, idx) => {
      const group = cleanSpoken(b.group);
      const head = cleanSpoken(b.headline);
      const summary = cleanSpoken(b.summary);
      let prefix = "";
      if (idx === 0) {
        prefix = group
          ? `下面快速扫一遍今天的行业速览。先看${group}方向：`
          : "下面快速扫一遍今天的行业速览。";
      } else if (group && group !== lastGroup) {
        prefix = `转到${group}方面，`;
      } else if (idx % 2 === 1) {
        prefix = "另外，";
      } else {
        prefix = "再看一条，";
      }
      lastGroup = group;
      segments.push({
        id: `brief-${b.id}`,
        section: "brief",
        articleId: b.articleIds?.[0] || b.id,
        sourceName: b.sources?.[0],
        isExternal: b.isExternal,
        label: head || b.headline,
        text: `${prefix}${head}。${summary}`,
      });
    });
  }

  segments.push({
    id: `outro-${cur.date}`,
    section: "outro",
    label: "本期播报结束",
    text: "以上就是今天今日细品的全部内容。听到感兴趣的话题，随时点一下就能跳进原文继续深读，祝你今天顺心。",
  });

  return segments;
}

export function startBriefingAudio(cur: DailyBriefingPayload, startAtArticleId?: string) {
  const segments = buildNaturalBriefingScript(cur);
  activeBriefingPayload.set(cur);
  briefingAudioSegments.set(segments);
  let startIndex = 0;
  if (startAtArticleId) {
    const found = segments.findIndex((s) => s.articleId === startAtArticleId);
    if (found >= 0) startIndex = found;
  }
  sipTts.start({
    ownerId: BRIEFING_TTS_OWNER,
    items: segments,
    index: startIndex,
  });
}

export function toggleBriefingAudio(cur: DailyBriefingPayload | null) {
  if (!cur) return;
  if (sipTts.ownerId() === BRIEFING_TTS_OWNER) {
    const st = sipTts.state();
    if (st === "playing" || st === "loading") {
      sipTts.pause();
      return;
    }
    if (st === "paused") {
      sipTts.toggle();
      return;
    }
  }
  startBriefingAudio(cur);
}

export function togglePauseBriefingAudio() {
  if (sipTts.ownerId() !== BRIEFING_TTS_OWNER) return;
  sipTts.toggle();
}

export function prevBriefingSegment() {
  if (sipTts.ownerId() !== BRIEFING_TTS_OWNER) return;
  const idx = sipTts.index();
  if (idx > 0) sipTts.seek(idx - 1);
}

export function nextBriefingSegment() {
  if (sipTts.ownerId() !== BRIEFING_TTS_OWNER) return;
  const segs = briefingAudioSegments();
  const idx = sipTts.index();
  if (idx + 1 < segs.length) sipTts.seek(idx + 1);
}

export function stopBriefingAudio() {
  sipTts.stop(BRIEFING_TTS_OWNER);
}
