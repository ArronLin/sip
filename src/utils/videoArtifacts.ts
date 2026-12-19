/**
 * [INPUT]: none (pure TypeScript video artifact serialization, intent detection, and config defaults)
 * [OUTPUT]: 提供自由定制、可编辑的风格提示和单次授权。重绘可单独选择风格，保留原始配置。
 * [POS]: Shared frontend contract for conversational AI explainer videos across ArticleReader, MediaCompanionPanel, BookReaderInspector, AiArtifactCard, SettingsVideoGenCard, and VideoGenPopover
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

export type VideoAspectRatio = "9:16" | "3:4" | "16:9" | "1:1";
export type VideoQuality = "720p" | "1080p";

export type ProductionMode = "studio" | "custom" | "preview";
export const DEFAULT_PRODUCTION_MODE: ProductionMode = "custom";
export type Exploration = "auto" | "bold" | "faithful";
export type ResearchMode = "off" | "auto" | "deep";
export type VideoAction =
  | { mode: "create"; researchMode: ResearchMode; researchQuery: string; useSourceImages?: boolean }
  | { mode: "refine"; sourceJobId: string; refineInstruction: string }
  | { mode: "restyle"; sourceJobId: string; creativeHint?: string }
  | { mode: "manuscript"; sourceJobId: string }
  | { mode: "reshoot"; sourceJobId: string; sceneIndex: number; refineInstruction: string }
  | { mode: "reframe"; sourceJobId: string; aspectRatio: VideoAspectRatio };
export type VideoEditHandler = (prompt: string, label: string, action?: VideoAction) => void;

export const PRODUCTION_MODES = [
  { id: "custom", label: "自由定制", hint: "为每条视频单独设计动效，耗时较长" },
  { id: "studio", label: "精品快制", hint: "本机合成，按内容编排图解与素材" },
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
  { id: "auto", label: "自动匹配", desc: "交给模型从原文里找画面，自由选择表现手法。" },
  {
    id: "水墨长卷｜在同一幅宣纸手卷里移步换景。挑一个出自原文的具体事物，用有起收、干湿和飞白的笔势画活它。跟着一笔的去向穿过几句旁白，近看墨边洇开，退远才看清它构成了什么。让前景遮挡或留白带出下一处景物。淡墨分远近，焦墨交代轮廓，只给关键变化一笔朱色。重要数字随事件落在画中干净处，保留比较条件，避免固定左右分栏。",
    label: "水墨长卷",
    desc: "跟着一笔墨走，浓淡、飞白和留白交代空间与时间。",
  },
  {
    id: "黏土定格｜把原文里的对象做成有手作痕迹的哑光黏土实物，近距离拍摄同一座微缩片场。侧向柔光擦过指纹、圆钝边缘与贴地投影。用几种大胆配色分清角色。主角受力时压扁、鼓起、分裂或留下凹痕，让变化的原因看得见。姿势可以每秒更新十二次，镜头和字幕仍流畅。用物体变形衔接下一场，让结论在动作完成处读清。",
    label: "黏土定格",
    desc: "捏、压、拉、拆，把抽象变化拍成有重量的桌面小戏。",
  },
  {
    id: "流场追踪｜把原文中的一个过程化成占满画面的流场示意。先认出一条与众不同的示踪线，贴着它穿过收窄、分岔或汇流处，再拉远看到整体结构，最后找回它。深色空间里用细密而有方向的短尾迹塑形，近疏远密，亮点只给关键对象。粒子必须沿有意义的路径运动，离开数据的部分标示为示意。只用原文支持的比例和单位，数字在变化处短暂停稳，别把背景做成仪表盘。",
    label: "流场追踪",
    desc: "从一条可追踪的路径拉远，看到分流、汇聚和整个系统。",
  },
  {
    id: "微距穿行｜把镜头缩到原文中一件具体事物的尺度，置身事件内部。微距开场，轮廓越过画框，侧光掠过有厚度的表面。找一处缝隙、边缘或交接点，跟着动作穿进去，近物从镜头前掠过，远处仍有空间。让几句讲解发生在同一个立体场景里。到关键比较，始终看得见刚才的主角，后撤或绕行才发现它和周围的数量、距离或层次关系。把数字与条件短暂标在真实变化处，留下整幅画面给事件，避开左右分栏、仪表盘和横移展板。",
    label: "微距穿行",
    desc: "从一个细节内部出发，退到远景才看清它在整个系统中的位置。",
  },
  {
    id: "彩绘皮影｜把原文里的角色或力量化成有辨识度的原创镂空彩皮剪影。暖灯照亮绢幕，透色的薄皮叠合变深，铆接关节依次牵动。把一个抽象关系演成推拉、阻挡、交接或让路的动作，给反应留一拍。借近处影子放大遮幕完成换景，转到下一幕仍能认出主角。正文数字放在幕面明净处，装饰纹样不能代替表演。",
    label: "彩绘皮影",
    desc: "借彩皮、灯影和关节动作演出冲突与因果。",
  },
  {
    id: "Douyin/TikTok Viral Explainer: 0-2.5s pattern-interrupt Cold Open, high-contrast 3-color kinetic captions (white + canary-yellow highlightPhrase + black rounded stroke), Smiley Sans display, 9:16 golden safe-zone, 2.5s micro-cut cadence, punch/crashZoom camera, finish=viral, font=condensed",
    label: "抖音/TikTok 爆款",
    desc: "黄金 3 秒反常识钩子、三色高亮粗字与伪多机位急推卡点",
  },
  {
    id: "王牌综艺感大后期（Variety Show）: bold bouncy 花字 captions with thick rounded black outline and canary-yellow keyword pops, playful tilted reaction OS sticker design.badge (e.g. 反直觉!/真相了), pseudo multi-cam punch-in jump-cuts, boing/ding/shutter comedic SFX timing, finish=variety, font=condensed, camera=punch",
    label: "王牌综艺感",
    desc: "厚描边弹跳花字、OS 吐槽贴纸、伪多机位跳切与踩点音效",
  },
  {
    id: "BBC Horizon & Planet Earth grammar: Macro probe lens to 70mm IMAX scale shift, Chiaroscuro rim lighting, physical metaphor for invisible mechanisms, measured authoritative cadence, graphic match-cuts, finish=imax",
    label: "BBC 科学奇观",
    desc: "微观探针到宏大尺度切换，用物理隐喻视觉化无形机制",
  },
  {
    id: "Higgsfield DoP Cinema Stack: 35mm Kodak Vision3 500T halation & fine silver grain, 2x Vintage Anamorphic streak flare, f/1.4 shallow isolation, Dolly-In & Crash-Zoom speed-ramp emphasis, moody low-key negative fill, finish=anamorphic",
    label: "Higgsfield 电影感",
    desc: "35mm 胶片卤化、变形宽银幕光斑与推轨急推张力",
  },
  {
    id: "Apple Keynote & Industrial Film: Macro tactile studio lighting on obsidian ground, razor-sharp specular rim, Robot-Arm precision speed-ramp, Hero metric counter reveal, Swiss minimal typography, finish=imax",
    label: "Apple 极致广告",
    desc: "工业微距光影、机械臂精准变速与高对比核心数据揭示",
  },
  {
    id: "BBC Adam Curtis Archival Montage: Kuleshov associative juxtaposition, documentary stills & B-roll footage, stark monospace/editorial kinetic slates, deadpan systemic thesis reveal, hypnotic pulse, finish=film35",
    label: "BBC 档案蒙太奇",
    desc: "库里肖夫档案拼贴、冷峻字卡与抽丝剥茧的系统真相",
  },
  {
    id: "Vox & NYT Visual Investigation: Warm tactile newsprint paper grain, spatial mechanism breakdown, voice-synced kinetic trend/bar charts, spotlight document callouts, crisp micro-editing, finish=paper, font=wenkai",
    label: "Vox 调查图解",
    desc: "暖纸调查画报、声画咬合动态图表与聚光灯标注",
  },
  {
    id: "Denis Villeneuve & Nolan Brutalist Scale: 70mm Grand Format deep space, monolithic architectural geometry, desert-amber & slate-cyan color script, inexorable slow Dolly-In & Dolly-Zoom, sub-bass tension, finish=imax",
    label: "维伦纽瓦史诗",
    desc: "70mm 巨物空间构图、极简几何张力与史诗慢推",
  },
  {
    id: "Wes Anderson Symmetrical Tableau: Dead-center orthographic symmetry, flat stage planes, whip-pan lateral cuts, pastel-ochre & crimson color script, serif chapter slates, camera=whipPan, finish=paper, font=serif",
    label: "韦斯安德森对称",
    desc: "绝对中心对称、平面舞台景深、横摇急切与复古撞色",
  },
  {
    id: "Risograph Double-Ink Print: Warm cotton paper, expressive stick-figure acting, indigo & vermilion overprint, generous negative space, shape-match cuts, finish=paper, font=wenkai",
    label: "纸上孔版火柴人",
    desc: "双色孔版套印、灵动火柴人表演与留白形状接剪",
  },
];

/** Extracts a concise public topic keyword hint (2–6 tokens) from a title for 1-click research input. */
export function extractPublicTopicHint(rawTitle?: string): string {
  if (!rawTitle) return "";
  const cleaned = rawTitle
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[《》「」『』【】[\]()（）"“”'‘’|｜·—–:;：；,，。!?！？/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const words = cleaned.split(" ").filter((w) => w.length >= 2);
  if (words.length <= 1) return cleaned.slice(0, 24).trim();
  return words.slice(0, 5).join(" ").slice(0, 40).trim();
}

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
    productionMode: PRODUCTION_MODES.find(({ id }) => id === s.videoProductionMode)?.id ?? DEFAULT_PRODUCTION_MODE,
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
    creativeHint: action?.mode === "restyle" && action.creativeHint !== undefined
      ? action.creativeHint.trim() || "auto" : options.creativeHint,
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
