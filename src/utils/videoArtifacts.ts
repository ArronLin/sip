/**
 * [INPUT]: none (pure TypeScript video artifact serialization, intent detection, and config defaults)
 * [OUTPUT]: exports AiVideoArtifactData, VideoGenOptions, VIDEO_ASPECT_RATIOS, VIDEO_DURATION_PRESETS, VIDEO_CREATIVE_STYLES, serializeVideoArtifactBlock, parseVideoArtifactBlock, detectVideoIntent, shouldSuggestVideoForAnswer, and readVideoDefaultsFromSettings
 * [POS]: Shared frontend contract for conversational AI explainer videos across ArticleReader, MediaCompanionPanel, BookReaderInspector, AiArtifactCard, SettingsVideoGenCard, and VideoGenPopover
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

export type VideoAspectRatio = "9:16" | "3:4" | "16:9" | "1:1";
export type VideoQuality = "720p" | "1080p";

export interface VideoGenOptions {
  aspectRatio: VideoAspectRatio;
  quality: VideoQuality;
  fps: 24 | 30;
  durationSec: number;
  enableTts: boolean;
  showSubtitles: boolean;
  bilingualSubtitles: boolean;
  secondaryLang: string;
  creativeHint: string;
  enableKeyArt?: boolean;
  enableVlmCritique?: boolean;
  providerId?: string;
  model?: string;
}

export interface AiVideoArtifactData {
  id: string;
  title: string;
  archetype: string;
  colorMood?: string;
  layoutMetaphor?: string;
  mp4Path: string;
  mp4Url: string;
  posterPath?: string;
  posterUrl?: string;
  stageHtmlPath?: string;
  aspectRatio: string;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  hasAudio: boolean;
  bilingual: boolean;
  provider?: string;
  model?: string;
  elapsedMs?: number;
  warning?: string | null;
  prompt?: string;
}

export const VIDEO_ASPECT_RATIOS: ReadonlyArray<{
  id: VideoAspectRatio;
  label: string;
  hint: string;
}> = [
  { id: "9:16", label: "9:16 竖屏", hint: "小红书 / 视频号" },
  { id: "3:4", label: "3:4 竖卡", hint: "小红书图文流" },
  { id: "16:9", label: "16:9 横屏", hint: "大屏 / B站 / YT" },
  { id: "1:1", label: "1:1 方形", hint: "微信朋友圈 / 即刻" },
];

export const VIDEO_DURATION_PRESETS: ReadonlyArray<{
  sec: number;
  label: string;
}> = [
  { sec: 0, label: "智能时长" },
  { sec: 30, label: "30s 速览" },
  { sec: 45, label: "45s 精讲" },
  { sec: 75, label: "75s 深度" },
];

export const VIDEO_CREATIVE_STYLES: ReadonlyArray<{
  id: string;
  label: string;
  desc: string;
}> = [
  { id: "auto", label: "每次自由惊喜", desc: "按内容自动匹配最合适的创意结构，并避开近期套路" },
  { id: "对比反转", label: "对比反转", desc: "常识误区 vs 反直觉真相，强传播钩子" },
  { id: "动态机制图解", label: "动态图解", desc: "SVG 流程演进与结构拆解，直观讲透原理" },
  { id: "杂志动态排版", label: "杂志排版", desc: "留白、霞鹜文楷大字与节奏卡点，适合金句书摘" },
  { id: "时间轴推演", label: "时间轴演进", desc: "脉络梳理与关键拐点聚焦，适合人物/商业故事" },
  { id: "对话交锋剧场", label: "对话剧场", desc: "双视角观点碰撞与洞察沉淀，适合播客与书评" },
];

export function readVideoDefaultsFromSettings(
  subcast?: Record<string, unknown> | null
): VideoGenOptions {
  const s = subcast ?? {};
  const rawRatio = typeof s.videoAspectRatio === "string" ? s.videoAspectRatio : "9:16";
  const aspectRatio: VideoAspectRatio =
    rawRatio === "3:4" || rawRatio === "16:9" || rawRatio === "1:1" ? rawRatio : "9:16";
  const quality: VideoQuality = s.videoQuality === "1080p" ? "1080p" : "720p";
  const fps: 24 | 30 = s.videoFps === 30 ? 30 : 24;
  const durationSec =
    typeof s.videoDurationSec === "number" && Number.isFinite(s.videoDurationSec)
      ? s.videoDurationSec <= 0
        ? 0
        : Math.max(20, Math.min(120, Math.round(s.videoDurationSec)))
      : 0;
  const enableTts = typeof s.videoEnableTts === "boolean" ? s.videoEnableTts : true;
  const showSubtitles = typeof s.videoShowSubtitles === "boolean" ? s.videoShowSubtitles : true;
  const bilingualSubtitles =
    typeof s.videoBilingualSubtitles === "boolean" ? s.videoBilingualSubtitles : true;
  const secondaryLang =
    typeof s.videoSecondaryLang === "string" && s.videoSecondaryLang.trim()
      ? s.videoSecondaryLang.trim()
      : "English";
  const creativeHint =
    typeof s.videoCreativeStyle === "string" && s.videoCreativeStyle.trim()
      ? s.videoCreativeStyle.trim()
      : "auto";
  const enableKeyArt = typeof s.videoEnableKeyArt === "boolean" ? s.videoEnableKeyArt : true;
  const enableVlmCritique =
    typeof s.videoEnableVlmCritique === "boolean" ? s.videoEnableVlmCritique : true;
  const providerId =
    typeof s.videoProvider === "string" && s.videoProvider.trim() ? s.videoProvider.trim() : undefined;
  const model =
    typeof s.videoModel === "string" && s.videoModel.trim() ? s.videoModel.trim() : undefined;

  return {
    aspectRatio,
    quality,
    fps,
    durationSec,
    enableTts,
    showSubtitles,
    bilingualSubtitles,
    secondaryLang,
    creativeHint,
    enableKeyArt,
    enableVlmCritique,
    providerId,
    model,
  };
}

export function serializeVideoArtifactBlock(data: AiVideoArtifactData): string {
  const json = JSON.stringify(data);
  const metaParts: string[] = [];
  if (data.archetype) metaParts.push(`创意结构：${data.archetype}`);
  if (data.layoutMetaphor) metaParts.push(`视觉隐喻：${data.layoutMetaphor}`);
  if (data.warning) metaParts.push(data.warning);
  const note = metaParts.length > 0 ? `\n\n${metaParts.join(" · ")}` : "";
  return `\`\`\`sip-video\n${json}\n\`\`\`${note}`;
}

export function parseVideoArtifactBlock(rawCode: string): AiVideoArtifactData | null {
  try {
    const parsed = JSON.parse(rawCode.trim()) as Partial<AiVideoArtifactData>;
    if (!parsed || typeof parsed !== "object" || !parsed.mp4Url) return null;
    return {
      id: String(parsed.id || `vid-${Date.now()}`),
      title: String(parsed.title || "AI 讲解视频"),
      archetype: String(parsed.archetype || "自由创意"),
      colorMood: typeof parsed.colorMood === "string" ? parsed.colorMood : undefined,
      layoutMetaphor: typeof parsed.layoutMetaphor === "string" ? parsed.layoutMetaphor : undefined,
      mp4Path: String(parsed.mp4Path || ""),
      mp4Url: String(parsed.mp4Url),
      posterPath: typeof parsed.posterPath === "string" ? parsed.posterPath : undefined,
      posterUrl: typeof parsed.posterUrl === "string" ? parsed.posterUrl : undefined,
      stageHtmlPath: typeof parsed.stageHtmlPath === "string" ? parsed.stageHtmlPath : undefined,
      aspectRatio: String(parsed.aspectRatio || "9:16"),
      width: Number(parsed.width) || 720,
      height: Number(parsed.height) || 1280,
      fps: Number(parsed.fps) || 24,
      durationSec: Number(parsed.durationSec) || 30,
      hasAudio: Boolean(parsed.hasAudio),
      bilingual: Boolean(parsed.bilingual),
      provider: typeof parsed.provider === "string" ? parsed.provider : undefined,
      model: typeof parsed.model === "string" ? parsed.model : undefined,
      elapsedMs: typeof parsed.elapsedMs === "number" ? parsed.elapsedMs : undefined,
      warning: typeof parsed.warning === "string" ? parsed.warning : null,
      prompt: typeof parsed.prompt === "string" ? parsed.prompt : undefined,
    };
  } catch {
    return null;
  }
}

export interface VideoIntent {
  mode: "none" | "direct";
  prompt: string;
}

export function detectVideoIntent(raw: string): VideoIntent {
  const text = raw.trim();
  if (!text) return { mode: "none", prompt: "" };
  const slashMatch = text.match(/^\/(?:video|视频|讲解视频|做视频)\s*([\s\S]*)$/i);
  if (slashMatch) {
    return {
      mode: "direct",
      prompt: (slashMatch[1] || "").trim() || "请把当前内容做成一个有创意、通俗易懂的讲解短视频",
    };
  }
  const directPatterns = [
    /^(?:帮我|请|给我)?(?:生成|制作|做|拍)(?:一个|一段|条)?(?:讲解|科普|解读|总结|图解)?视频/,
    /^(?:用视频|以视频形式)(?:讲|解释|总结|解读)/,
  ];
  if (directPatterns.some((re) => re.test(text))) {
    return { mode: "direct", prompt: text };
  }
  return { mode: "none", prompt: "" };
}

/**
 * Decides whether an assistant answer is rich enough to show a subtle "生成图解视频" suggestion chip.
 */
export function shouldSuggestVideoForAnswer(content: string): boolean {
  const clean = content.trim();
  if (clean.length < 120) return false;
  if (clean.includes("```sip-video")) return false;
  if (clean.startsWith("生图失败") || clean.startsWith("视频生成失败")) return false;
  const hasStructure =
    /(?:^|\n)(?:#{1,3}\s|[-*]\s|\d+\.\s)/.test(clean) ||
    /(?:核心|原理|步骤|对比|演进|原因|启示|结论|总结|机制|本质)/.test(clean);
  return hasStructure || clean.length >= 280;
}

export function formatVideoDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? "0" : ""}${rem}`;
}
