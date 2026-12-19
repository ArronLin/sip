/**
 * [INPUT]: none (pure TypeScript video artifact serialization, intent detection, and config defaults)
 * [OUTPUT]: 导出视频任务配置、可改写的导演提示、单次联网授权、二次编辑请求和耗时摘要。videoRunOptions 仅为可见双语字幕请求翻译。
 * [POS]: Shared frontend contract for conversational AI explainer videos across ArticleReader, MediaCompanionPanel, BookReaderInspector, AiArtifactCard, SettingsVideoGenCard, and VideoGenPopover
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

export type VideoAspectRatio = "9:16" | "3:4" | "16:9" | "1:1";
export type VideoQuality = "720p" | "1080p";

export type ProductionMode = "studio" | "custom" | "preview";
export type Exploration = "auto" | "bold" | "faithful";
export type ResearchMode = "off" | "auto" | "deep";
export type VideoAction =
  | { mode: "create"; researchMode: ResearchMode; researchQuery: string; useSourceImages?: boolean }
  | { mode: "refine"; sourceJobId: string; refineInstruction: string }
  | { mode: "restyle"; sourceJobId: string }
  | { mode: "manuscript"; sourceJobId: string }
  | { mode: "reshoot"; sourceJobId: string; sceneIndex: number; refineInstruction: string }
  | { mode: "reframe"; sourceJobId: string; aspectRatio: VideoAspectRatio };
export type VideoEditHandler = (prompt: string, label: string, action?: VideoAction) => void;

export const PRODUCTION_MODES = [
  { id: "studio", label: "精品快制", hint: "本机合成，按内容编排图解与素材" },
  { id: "custom", label: "自由定制", hint: "为每条视频单独设计动效，耗时较长" },
  { id: "preview", label: "快速预览", hint: "低清样片，跳过插画和视觉审稿" },
] as const;

export const EXPLORATION_MODES = [
  { id: "auto", label: "自动" },
  { id: "bold", label: "大胆实验" },
  { id: "faithful", label: "忠实原文" },
] as const;

export const VIDEO_LANGUAGES = [
  { id: "zh", label: "中文", legacy: "Chinese" },
  { id: "en", label: "英语", legacy: "English" },
  { id: "ja", label: "日语", legacy: "日本語" },
  { id: "ko", label: "韩语", legacy: "한국어" },
  { id: "fr", label: "法语", legacy: "Français" },
  { id: "es", label: "西班牙语", legacy: "Español" },
  { id: "de", label: "德语", legacy: "Deutsch" },
  { id: "it", label: "意大利语", legacy: "Italiano" },
  { id: "pt", label: "葡萄牙语", legacy: "Português" },
] as const;
export type VideoLanguage = typeof VIDEO_LANGUAGES[number]["id"];

export function videoLanguages(primary: unknown, secondary: unknown) {
  const id = (value: unknown) => {
    if (typeof value !== "string") return undefined;
    const code = value.trim().toLowerCase();
    return VIDEO_LANGUAGES.find((lang) =>
      code === lang.id || code === lang.label || code === lang.legacy.toLowerCase()
    )?.id;
  };
  const primaryLang = id(primary) ?? "zh";
  let secondaryLang = id(secondary) ?? "en";
  if (secondaryLang === primaryLang) secondaryLang = primaryLang === "zh" ? "en" : "zh";
  return { primaryLang, secondaryLang };
}

export interface VideoGenOptions {
  productionMode: ProductionMode;
  exploration: Exploration;
  aspectRatio: VideoAspectRatio;
  quality: VideoQuality;
  fps: 24 | 30;
  durationSec: number;
  enableTts: boolean;
  showSubtitles: boolean;
  bilingualSubtitles: boolean;
  primaryLang: VideoLanguage;
  secondaryLang: VideoLanguage;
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
  productionMode?: ProductionMode;
  primaryLang?: string;
  secondaryLang?: string;
  kitPath?: string;
  scenes?: string[];
  timingsMs?: Record<string, number>;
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
  { id: "auto", label: "自动匹配", desc: "按内容自动匹配最合适的创意结构，并避开近期套路" },
  { id: "火柴人风格，米白纸上的靛蓝和朱红，孔版印刷，形状匹配剪辑", label: "纸上火柴人", desc: "细线人物、纸面留白与双色套印" },
  { id: "纪实摄影，真实影像优先，动机剪辑，克制排字", label: "纪录短片", desc: "用有出处的现场影像和真实细节叙事" },
  { id: "品牌广告，微距特写，材质与光影，动作接剪", label: "广告短片", desc: "围绕一个可见的变化调度画面" },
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
  const quality: VideoQuality = s.videoQuality === "720p" ? "720p" : "1080p";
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
    productionMode: s.videoProductionMode === "custom" || s.videoProductionMode === "preview" ? s.videoProductionMode : "studio",
    exploration: s.videoExploration === "bold" || s.videoExploration === "faithful" ? s.videoExploration : "auto",
    aspectRatio,
    quality,
    fps,
    durationSec,
    enableTts,
    showSubtitles,
    bilingualSubtitles,
    ...videoLanguages(s.videoPrimaryLang, s.videoSecondaryLang),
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
      productionMode: PRODUCTION_MODES.find((item) => item.id === parsed.productionMode)?.id,
      primaryLang: typeof parsed.primaryLang === "string" ? parsed.primaryLang : undefined,
      secondaryLang: typeof parsed.secondaryLang === "string" ? parsed.secondaryLang : undefined,
      kitPath: typeof parsed.kitPath === "string" ? parsed.kitPath : undefined,
      scenes: Array.isArray(parsed.scenes) && parsed.scenes.every((v) => typeof v === "string") ? parsed.scenes : undefined,
      timingsMs: readTimings(parsed.timingsMs),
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

// 搜索词只来自这次弹层提交。命令、改画幅和单镜重做不继承上一次的联网请求。
export function videoRunOptions(options: VideoGenOptions, action?: VideoAction) {
  const mode = action?.mode ?? "create";
  const create = action?.mode === "create" ? action : undefined;
  const enabled = create && create.researchMode !== "off";
  if (enabled && !create.researchQuery.trim()) throw new Error("请输入可公开的搜索关键词");
  const productionMode = mode === "create" ? options.productionMode :
    mode === "restyle" || mode === "refine" ? "custom" : "studio";
  return {
    ...options,
    ...videoLanguages(options.primaryLang, options.secondaryLang),
    bilingualSubtitles: options.showSubtitles && options.bilingualSubtitles,
    productionMode,
    mode,
    researchMode: enabled ? create.researchMode : ("off" as const),
    researchQuery: enabled ? create.researchQuery.trim() : undefined,
    useSourceImages: create?.useSourceImages === true,
    aspectRatio: action?.mode === "reframe" ? action.aspectRatio : options.aspectRatio,
    sourceJobId: action && action.mode !== "create" ? action.sourceJobId : undefined,
    sceneIndex: action?.mode === "reshoot" ? action.sceneIndex : undefined,
    refineInstruction: action?.mode === "refine" || action?.mode === "reshoot" ? action.refineInstruction : undefined,
    enableKeyArt: productionMode !== "preview" && (options.enableKeyArt ?? true),
    enableVlmCritique: productionMode !== "preview" && (options.enableVlmCritique ?? true),
  };
}

const TIMING_LABELS = {
  prepare: "准备", director: "编导", production: "制作", stage: "动效", render: "渲染", review: "审片",
};

function readTimings(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const clean: Record<string, number> = {};
  for (const key of Object.keys(TIMING_LABELS)) {
    const ms = (raw as Record<string, unknown>)[key];
    if (typeof ms === "number" && Number.isFinite(ms) && ms >= 0) clean[key] = ms;
  }
  return Object.keys(clean).length ? clean : undefined;
}

export function videoTimingSummary(video: AiVideoArtifactData) {
  return Object.entries(TIMING_LABELS).flatMap(([key, label]) => {
    const ms = video.timingsMs?.[key];
    return ms ? [label + " " + (ms / 1000).toFixed(1) + " 秒"] : [];
  }).join(" · ");
}
