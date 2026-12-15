/**
 * [INPUT]: FontChipStrip 提供字幕/精读/问答本机与内置字体切换。SelectionBar 按精读、导读与问答记录选文。study 核对时间引用并定位原声。DeepReader 负责逐句朗读。Popup 在根层显示菜单。SIP_ACCENT 提供品牌橙。articleImages 提供 Markdown 图片点击直达全局灯箱。depends on nsh primitives (TextView, Input, Scroll), appStore, MediaTranscriptBody, Icons, SipPixelFriend
 * [OUTPUT]: 精读正文与朗读模式互切，Markdown 正文图片支持点击灯箱放大。exports MediaCompanionPanel SubCast-style right panel (.ep-right) with clean underline tabs (字幕/导读/问答), Aa popover, and collapse toggle
 * [POS]: Resizable right companion column of MediaWorkspace paired with MediaWorkspace's left player stage via Splitter
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { DeepReader, readSentences, resumeLine } from "./DeepReader";
import { Popup, popupAnchor } from "./Popup";
import { colorScheme,Overlay,type Bounds } from "nsh";
import {SelectionBar} from "./SelectionTools";
import {companionPassage,type Passage} from "../store/selection";
import {sentenceFor} from "./WordCard";
import { activeThemePalette, SIP_ACCENT } from "../utils/tokens";
import { cleanup, Clipboard, computed, effect, Scroll, signal, Text, View } from "nsh";
import { citeTimes,hasCue,playbackTime,showCiteStamps } from "../store/study";
import { sipApi } from "../api/client";
import { buildChatPdfHtml, buildEpisodePdfHtml } from "../utils/exportPdfHtml";
import { Input, TextView } from "nsh/base";
import {
  askActiveEpisode,
  cancelMediaAiJob,
  companionPrefs,
  episodeChatStream,
  episodeDeepStream,
  episodeGuideStream,
  escapeDismissTick,
  generateActiveDeepArticle,
  generateActiveGuide,
  getMediaAiJob,
  hasAiReady,
  mediaBusyLabel,
  mediaPanelWidth,
  notify,
  openSettingsPage,
  resetTypographyScope,
  sipSettings,
  translatedTitles,
  updateCompanionPrefs,
  updateSipTypography,
} from "../store/appStore";
import type { EpisodeDetail } from "../types";
import { openMarkdownImageLightbox } from "../utils/articleImages";
import { resolveFontFamily } from "../utils/fonts";
import { formatDuration } from "../utils/format";
import {
  BookOpen,
  Volume2,
  Check,
  Columns2,
  Copy,
  Download,
  Feather,
  Ico,
  Layers,
  MessageSquare,
  PanelRightClose,
  RefreshCw,
  Rows2,
  Send,
  Subtitles,
} from "./Icons";
import { AiChatEmptyIntro, AiQuickPromptMenu, AiStreamCaret } from "./AiChatEmptyIntro";
import { ChatModelPicker } from "./ChatModelPicker";
import { FontChipStrip } from "./FontPicker";
import { MediaCardDeckPanel } from "./MediaCardDeckPanel";
import { SipTooltip } from "./SipTooltip";
import { MediaTranscriptBody } from "./MediaTranscriptBody";
import { SipAiCraftStage } from "./SipAiCraftStage";
import { SipPixelFriend } from "./SipPixelFriend";
import { SipSpinner } from "./SipArt";
import { SipButton } from "./SipButton";

export type CompanionTab = "transcript" | "deep" | "cards" | "guide" | "chat";

export interface MediaCompanionPanelProps {
  detail: () => EpisodeDetail;
  width?: () => number;
  activeTab: () => CompanionTab;
  setActiveTab: (t: CompanionTab) => void;
  activeSegmentIndex: () => number;
  autoFetchingSub: () => boolean;
  enginePickerOpen: () => boolean;
  setEnginePickerOpen: (v: boolean) => void;
  onSeek: (sec: number) => void;
  onCollapse: () => void;
  stopReading:()=>number;
  beforeReading:()=>void;
}

export function MediaCompanionPanel(props: MediaCompanionPanelProps) {
  const selected=signal<{passage:Passage;bounds:Bounds}|null>(null);
  const closeSelection=()=>selected.set(null);
  effect(()=>{props.detail().episode.id;props.activeTab();closeSelection();});
  function selectText(section:string,content:string,e:{dragging:boolean;text:string;start?:number|null;pageBounds?:Bounds|null}){
    const text=e.text.trim();
    if(e.dragging||!text||!e.pageBounds)return;
    const sentence=sentenceFor(content,text,e.start);
    selected.set({passage:companionPassage(props.detail(),section,text,sentence,e.start),bounds:e.pageBounds});
  }
  function jumpToCue(e:{url:string}){
    const match=/^#sip-jump-(\d+)$/.exec(e.url);
    const d=props.detail();
    if(match && hasCue(d,Number(match[1]))){
      reading.set(null);
      props.onSeek(playbackTime(Number(match[1]),d.study));
    }
  }
  const aaOpenAnchor = popupAnchor();
  const aaOpen = signal(false);
  const questionInput = signal("");
  const resetNextChat = signal(false);
  const copiedDeep = signal(false);
  const exportingPdf = signal<"deep" | "guide" | "chat" | null>(null);
  const exportedPdf = signal<"deep" | "guide" | "chat" | null>(null);
  const deepProgress = signal(0);
  const guideProgress = signal(0);
  const reading=signal<{id:string;lines:string[]}|null>(null);

  async function runExportPdf(kind: "deep" | "guide" | "chat", title: string, html: string) {
    if (exportingPdf()) return;
    exportingPdf.set(kind);
    try {
      const res = await sipApi.exportPdf(title, html);
      exportedPdf.set(kind);
      notify(`已导出 PDF：${res.path}`);
      setTimeout(() => {
        if (exportedPdf() === kind) exportedPdf.set(null);
      }, 2200);
    } catch (e) {
      notify(`导出 PDF 失败：${String(e)}`, "error");
    } finally {
      exportingPdf.set(null);
    }
  }
  let soundTick=props.stopReading();
  let lastEscTick = escapeDismissTick();

  effect(() => {
    const t = escapeDismissTick();
    if (t !== lastEscTick) {
      lastEscTick = t;
      aaOpen.set(false);
    }
  });

  const readFontFamily = computed(() => resolveFontFamily(companionPrefs().readFont));
  const chatFontFamily = computed(() => resolveFontFamily(companionPrefs().chatFont));
  const subMode = computed(() => sipSettings().subtitleMode || "bilingual");
  const zhFirst = computed(() => (sipSettings().subtitleOrder || "zh-first") === "zh-first");
  const isSideLayout = computed(() => (sipSettings().mediaLayout || "side") === "side");
  const subFontSize = computed(() => sipSettings().subtitleFontSize || 15);
  const videoOverlayOn = computed(() => sipSettings().videoSubtitleOverlay !== false);

  const activeDeepJob = computed(() => getMediaAiJob("deep", props.detail().episode.id));
  const activeGuideJob = computed(() => getMediaAiJob("guide", props.detail().episode.id));
  const liveDeepStreamText = computed(() => {
    const s = episodeDeepStream();
    return s && s.episodeId === props.detail().episode.id && s.text.length > 0 ? s.text : null;
  });
  const liveGuideStreamText = computed(() => {
    const s = episodeGuideStream();
    return s && s.episodeId === props.detail().episode.id && s.text.length > 0 ? s.text : null;
  });
  const liveChatStream = computed(() => {
    const s = episodeChatStream();
    return s && s.episodeId === props.detail().episode.id ? s : null;
  });

  effect(() => {
    void props.detail().episode.id;
    resetNextChat.set(false);
  });

  function AiStageProgressCard(pProps: {
    kind: "deep" | "guide";
    modelLabel: string;
    compact?: boolean;
    queueStatus?: () => string;
    onCancel?: () => void;
  }) {
    return (
      <SipAiCraftStage
        kind={pProps.kind}
        modelLabel={pProps.modelLabel}
        compact={pProps.compact}
        queueStatus={pProps.queueStatus}
        onCancel={pProps.onCancel}
      />
    );
  }

  /** Publication-grade Chinese editorial styles for Deep Read & AI Guide (SubCast ReadPrefs independent settings). */
  const editorialMarkdownStyles = computed(() => {
    const prefs = companionPrefs();
    const fs = prefs.readFontSize;
    const lh = Math.round(fs * prefs.readLineHeight);
    const ff = readFontFamily();
    const pal = activeThemePalette(colorScheme());
    return {
      root: {
        fontSize: fs,
        lineHeight: lh,
        fontFamily: ff,
        letterSpacing: prefs.readLetterSpacing,
      },
      paragraph: {
        marginBottom: Math.round(fs * prefs.readParaSpacing),
      },
      heading: {
        fontFamily: ff,
        color: pal.ink,
        fontWeight: "600" as const,
        marginTop: Math.round(fs * 1.7),
        marginBottom: Math.round(fs * 0.65),
      },
      heading1: {
        fontSize: Math.round(fs * 1.32),
        lineHeight: Math.round(fs * 1.78),
      },
      heading2: {
        fontSize: Math.round(fs * 1.18),
        lineHeight: Math.round(fs * 1.62),
      },
      heading3: {
        fontSize: Math.round(fs * 1.06),
        lineHeight: Math.round(fs * 1.52),
      },
      blockquote: {
        borderWidth: 0,
        backgroundColor: pal.list,
        color: pal.muted,
        borderRadius: 12,
        paddingLeft: 16,
        paddingRight: 16,
        paddingTop: 13,
        paddingBottom: 13,
        marginTop: 8,
        marginBottom: 18,
      },
      list: {
        marginBottom: 16,
      },
      listItem: {
        marginBottom: 8,
        lineHeight: Math.round(fs * 1.82),
      },
      listMarker: {
        color: SIP_ACCENT.link(colorScheme()),
      },
      link: {
        color: SIP_ACCENT.link(colorScheme()),
      },
      code: {
        backgroundColor: activeThemePalette(colorScheme()).card,
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 4,
      },
      codeBlock: {
        backgroundColor: activeThemePalette(colorScheme()).list,
        borderWidth: 1,
        borderColor: activeThemePalette(colorScheme()).border,
        borderRadius: 10,
        padding: 14,
        marginBottom: 16,
      },
      image: {
        borderRadius: 10,
        marginTop: 12,
        marginBottom: 12,
        cursor: "zoom-in" as const,
      },
    };
  });

  const chatMarkdownStyles = computed(() => {
    const prefs = companionPrefs();
    const fs = prefs.chatFontSize;
    const pal = activeThemePalette(colorScheme());
    return {
      root: {
        fontSize: fs,
        lineHeight: Math.round(fs * prefs.chatLineHeight),
        fontFamily: chatFontFamily(),
        letterSpacing: prefs.chatLetterSpacing,
      },
      paragraph: {
        marginBottom: Math.round(fs * prefs.chatParaSpacing),
      },
      blockquote: {
        borderWidth: 0,
        backgroundColor: pal.list,
        color: pal.muted,
        borderRadius: 10,
        paddingLeft: 13,
        paddingRight: 13,
        paddingTop: 9,
        paddingBottom: 9,
        marginTop: 6,
        marginBottom: 12,
      },
      link: {
        color: SIP_ACCENT.link(colorScheme()),
      },
      code: {
        backgroundColor: pal.card,
        paddingHorizontal: 4,
        paddingVertical: 1,
        borderRadius: 4,
      },
      codeBlock: {
        backgroundColor: pal.list,
        borderWidth: 1,
        borderColor: pal.border,
        borderRadius: 8,
        padding: 10,
        marginTop: 6,
        marginBottom: 10,
      },
    };
  });

  function estimateReadMeta(md: string, streaming = false): string {
    const clean = md.replace(/[#*_`>\-\s]/g, "");
    const chars = clean.length;
    if (streaming) {
      return chars > 0 ? `已写 ${chars.toLocaleString()} 字` : "准备中";
    }
    const mins = Math.max(1, Math.round(chars / 420));
    return `${mins} 分钟 · ${chars.toLocaleString()} 字`;
  }

  /** Strips a redundant leading H1 heading when it duplicates the episode title already shown in our editorial masthead. */
  function cleanLeadingTitle(md: string): string {
    return md.replace(/^\s*#\s+[^\n]+\n+/, "").trimStart();
  }

  // In SubCast's "below" mode, transcript sits under the video so the right panel opens on Deep Read / Guide / Q&A
  const shownTab = computed<CompanionTab>(() => {
    const t = props.activeTab();
    if (!isSideLayout() && t === "transcript") return "deep";
    return t;
  });
  effect(()=>{
    const n=props.stopReading();
    if(n!==soundTick || shownTab()!=="deep" || (reading() && reading()?.id!==props.detail().episode.id))reading.set(null);
    soundTick=n;
  });

  // Optional auto-generation when user explicitly enables autoGenerateDeep / autoGenerateGuide in Settings
  const autoDeepTriggered = new Set<string>();
  const autoGuideTriggered = new Set<string>();
  effect(() => {
    const tab = shownTab();
    const det = props.detail();
    const epId = det.episode.id;
    const hasSub = Boolean(det.transcript && det.transcript.segments.length > 0);
    if (!epId || !hasSub || !hasAiReady()) return;

    if (
      tab === "deep" &&
      sipSettings().autoGenerateDeep === true &&
      !det.deepArticle &&
      !liveDeepStreamText() &&
      !activeDeepJob() &&
      !autoDeepTriggered.has(epId)
    ) {
      autoDeepTriggered.add(epId);
      void generateActiveDeepArticle(epId, false);
    } else if (
      tab === "guide" &&
      sipSettings().autoGenerateGuide === true &&
      !det.guide &&
      !liveGuideStreamText() &&
      !activeGuideJob() &&
      !autoGuideTriggered.has(epId)
    ) {
      autoGuideTriggered.add(epId);
      void generateActiveGuide(epId, false);
    }
  });

  function UnderlineTab(tabProps: { id: CompanionTab; label: string; icon: string }) {
    const active = () => shownTab() === tabProps.id;
    return (
      <View
        onPress={() => props.setActiveTab(tabProps.id)}
        role="button"
        class="h-full flex-row items-center gap-1 px-2"
        style={{
          flexShrink: 0,
          borderBottomWidth: 2,
          borderBottomColor: active() ? SIP_ACCENT.mark : "transparent",
        }}
      >
        <Ico
          icon={tabProps.icon}
          size={12}
          class={
            active()
              ? SIP_ACCENT.text
              : "text-muted-foreground"
          }
        />
        <Text
          class={
            active()
              ? "text-[12.5px] font-medium text-foreground"
              : "text-[12.5px] font-medium text-muted-foreground"
          }
        >
          {tabProps.label}
        </Text>
      </View>
    );
  }

  const panelW = () => (props.width ? props.width() : mediaPanelWidth());

  return (
    <View
      class="bg-background flex-col overflow-hidden relative"
      style={{ width: panelW(), flexShrink: 0 }}
    >
      <If when={selected()}>{sel=>
        <Overlay anchor={sel().bounds} placement="top" offset={8} margin={12} onCancel={closeSelection} onPressOutside={closeSelection}>
          <SelectionBar prefix="companion" passage={()=>sel().passage} close={closeSelection}
            canLookup={/[a-zA-Z]/.test(sel().passage.quote.quoteOrig)}/>
        </Overlay>}
      </If>
      {/* SubCast-Style Right Panel Header: Clean Underline Tabs (字幕 | 精读 | 导读 | 问答) + Aa + Collapse */}
      <View
        desktop={{ windowDrag: true }}
        class="flex-row items-center justify-between px-2.5 border-b border-border overflow-hidden"
        style={{ height: 44 }}
      >
        <View class="flex-row items-center gap-0.5 h-full flex-1 min-w-0 overflow-hidden">
          <If when={isSideLayout()}>
            <UnderlineTab id="transcript" label="字幕" icon={Subtitles} />
          </If>
          <UnderlineTab id="deep" label="精读" icon={BookOpen} />
          <UnderlineTab id="cards" label="卡片" icon={Layers} />
          <UnderlineTab id="guide" label="导读" icon={Feather} />
          <UnderlineTab id="chat" label="问答" icon={MessageSquare} />
        </View>

        <View class="flex-row items-center gap-1" style={{ flexShrink: 0 }}>
          <If when={shownTab() !== "cards"}>
            <View ref={aaOpenAnchor.ref}
              onPress={() => aaOpen.update((v) => !v)}
              role="button"
              accessibilityLabel="伴读排版设置"
              tooltip={<SipTooltip label="排版设置" disabled={aaOpen} />}
              style={{ cursor: "pointer" }}
              class={
                aaOpen()
                  ? "rounded-md bg-muted px-2 py-1"
                  : "rounded-md px-2 py-1 hover:bg-muted active:opacity-75"
              }
            >
              <Text class="text-[12px] font-semibold text-muted-foreground">Aa</Text>
            </View>
          </If>
          <View
            onPress={() => {
              aaOpen.set(false);
              props.onCollapse();
            }}
            role="button"
            accessibilityLabel="收起伴读栏"
            tooltip={<SipTooltip label="收起伴读栏" />}
            style={{ cursor: "pointer" }}
            class="p-1.5 rounded-md hover:bg-muted active:opacity-75"
          >
            <Ico icon={PanelRightClose} size={15} class="text-muted-foreground" />
          </View>
        </View>
      </View>

      {/* SubCast Context-Aware Aa Customization Popover (adapts per active tab: 字幕 / 精读·导读 / 问答) */}
      <If when={aaOpen() && shownTab() !== "cards"}>
        <Popup anchor={aaOpenAnchor} close={()=>aaOpen.set(false)}>
          <View
            class="rounded-xl border border-border bg-card p-3.5 gap-3 shadow-lg"
            style={{ width: 296 }}
          >
            {/* Context 1: 字幕排版 */}
            <If when={shownTab() === "transcript"}>
              <View class="gap-3">
                <View class="flex-row items-center justify-between pb-1 border-b border-border">
                  <View class="flex-row items-center gap-1.5">
                    <Text class="text-[11.5px] font-semibold text-foreground">
                      字幕排版
                    </Text>
                    <Text class="text-[10px] text-muted-foreground">仅作用于字幕</Text>
                  </View>
                  <View
                    onPress={() => void resetTypographyScope("subtitle")}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded-md px-1.5 py-0.5 hover:bg-accent active:opacity-75"
                  >
                    <Text class="text-[10.5px] text-sip-accent">恢复默认</Text>
                  </View>
                </View>
                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">画面叠加双语字幕</Text>
                  <View
                    onPress={() =>
                      void updateSipTypography({ videoSubtitleOverlay: !videoOverlayOn() })
                    }
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="flex-row items-center gap-1.5"
                  >
                    <Text class="text-[11px] text-muted-foreground">
                      {videoOverlayOn() ? "已开启" : "已关闭"}
                    </Text>
                    <View
                      class={
                        videoOverlayOn()
                          ? "w-4 h-4 rounded bg-sip-dot items-center justify-center"
                          : "w-4 h-4 rounded border border-[#D4D1CB] dark:border-[#3D3B37]"
                      }
                    >
                      <If when={videoOverlayOn()}>
                        <Ico icon={Check} size={10} class="text-white" />
                      </If>
                    </View>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">字幕语言</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-muted p-0.5">
                    <Each
                      of={[
                        { id: "bilingual" as const, label: "双语" },
                        { id: "zh" as const, label: "中文" },
                        { id: "en" as const, label: "原文" },
                      ]}
                    >
                      {(m) => (
                        <View
                          onPress={() => void updateSipTypography({ subtitleMode: m().id })}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            subMode() === m().id
                              ? "rounded-md bg-background px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-foreground">{m().label}</Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">双语顺序</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-muted p-0.5">
                    <View
                      onPress={() => void updateSipTypography({ subtitleOrder: "zh-first" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        zhFirst()
                          ? "rounded-md bg-background px-2.5 py-0.5"
                          : "rounded-md px-2.5 py-0.5"
                      }
                    >
                      <Text class="text-[11px] text-foreground">中文在上</Text>
                    </View>
                    <View
                      onPress={() => void updateSipTypography({ subtitleOrder: "orig-first" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        !zhFirst()
                          ? "rounded-md bg-background px-2.5 py-0.5"
                          : "rounded-md px-2.5 py-0.5"
                      }
                    >
                      <Text class="text-[11px] text-foreground">原文在上</Text>
                    </View>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">播放布局</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-muted p-0.5">
                    <View
                      onPress={() => void updateSipTypography({ mediaLayout: "side" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        isSideLayout()
                          ? "flex-row items-center gap-1 rounded-md bg-background px-2 py-0.5"
                          : "flex-row items-center gap-1 rounded-md px-2 py-0.5"
                      }
                    >
                      <Ico icon={Columns2} size={11} class="text-muted-foreground" />
                      <Text class="text-[11px] text-foreground">左播右字幕</Text>
                    </View>
                    <View
                      onPress={() => void updateSipTypography({ mediaLayout: "below" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        !isSideLayout()
                          ? "flex-row items-center gap-1 rounded-md bg-background px-2 py-0.5"
                          : "flex-row items-center gap-1 rounded-md px-2 py-0.5"
                      }
                    >
                      <Ico icon={Rows2} size={11} class="text-muted-foreground" />
                      <Text class="text-[11px] text-foreground">上播下字幕</Text>
                    </View>
                  </View>
                </View>

                <FontChipStrip
                  title="字幕字体"
                  modalTitle="播客与视频字幕字体"
                  compact={true}
                  value={() => companionPrefs().subtitleFont}
                  onChange={(subtitleFont) => void updateCompanionPrefs({ subtitleFont })}
                  onBeforeOpenModal={() => aaOpen.set(false)}
                />

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">字幕字号</Text>
                  <View class="flex-row items-center gap-2">
                    <View
                      onPress={() =>
                        void updateSipTypography({ subtitleFontSize: Math.max(12, subFontSize() - 1) })
                      }
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded-md border border-border hover:bg-accent px-2.5 py-0.5"
                    >
                      <Text class="text-[12px] text-foreground">A-</Text>
                    </View>
                    <Text class="text-[12px] font-mono text-foreground">
                      {subFontSize()}px
                    </Text>
                    <View
                      onPress={() =>
                        void updateSipTypography({ subtitleFontSize: Math.min(22, subFontSize() + 1) })
                      }
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded-md border border-border hover:bg-accent px-2.5 py-0.5"
                    >
                      <Text class="text-[12px] text-foreground">A+</Text>
                    </View>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">字幕行高</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-muted p-0.5">
                    <Each
                      of={[
                        { v: 1.4, label: "紧凑" },
                        { v: 1.6, label: "舒适" },
                        { v: 1.85, label: "舒展" },
                      ]}
                    >
                      {(opt) => (
                        <View
                          onPress={() => void updateCompanionPrefs({ subtitleLineHeight: opt().v })}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            Math.abs(companionPrefs().subtitleLineHeight - opt().v) < 0.08
                              ? "rounded-md bg-background px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-foreground">
                            {opt().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>
              </View>
            </If>

            {/* Context 2: 精读与导读独立排版 (SubCast ReadPrefs.tsx) */}
            <If when={shownTab() === "deep" || shownTab() === "guide"}>
              <View class="gap-3">
                <View class="flex-row items-center justify-between pb-1 border-b border-border">
                  <View class="flex-row items-center gap-1.5">
                    <Text class="text-[11.5px] font-semibold text-foreground">
                      精读与导读排版
                    </Text>
                    <Text class="text-[10px] text-muted-foreground">独立设置</Text>
                  </View>
                  <View
                    onPress={() => void resetTypographyScope("read")}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded-md px-1.5 py-0.5 hover:bg-accent active:opacity-75"
                  >
                    <Text class="text-[10.5px] text-sip-accent">恢复默认</Text>
                  </View>
                </View>

                <FontChipStrip
                  title="字体"
                  modalTitle="精读与导读字体"
                  compact={true}
                  value={() => companionPrefs().readFont}
                  onChange={(readFont) => void updateCompanionPrefs({ readFont })}
                  onBeforeOpenModal={() => aaOpen.set(false)}
                />

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">字号</Text>
                  <View class="flex-row items-center gap-2">
                    <View
                      onPress={() =>
                        void updateCompanionPrefs({
                          readFontSize: Math.max(14, companionPrefs().readFontSize - 1),
                        })
                      }
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded-md border border-border hover:bg-accent px-2.5 py-0.5"
                    >
                      <Text class="text-[12px] text-foreground">A-</Text>
                    </View>
                    <Text class="text-[12px] font-mono text-foreground">
                      {companionPrefs().readFontSize}px
                    </Text>
                    <View
                      onPress={() =>
                        void updateCompanionPrefs({
                          readFontSize: Math.min(22, companionPrefs().readFontSize + 1),
                        })
                      }
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded-md border border-border hover:bg-accent px-2.5 py-0.5"
                    >
                      <Text class="text-[12px] text-foreground">A+</Text>
                    </View>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">行距</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-muted p-0.5">
                    <Each
                      of={[
                        { v: 1.65, label: "紧凑" },
                        { v: 1.88, label: "适中" },
                        { v: 2.08, label: "舒展" },
                      ]}
                    >
                      {(opt) => (
                        <View
                          onPress={() => void updateCompanionPrefs({ readLineHeight: opt().v })}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            Math.abs(companionPrefs().readLineHeight - opt().v) < 0.08
                              ? "rounded-md bg-background px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-foreground">
                            {opt().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">段距</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-muted p-0.5">
                    <Each
                      of={[
                        { v: 0.7, label: "紧凑" },
                        { v: 1.1, label: "适中" },
                        { v: 1.5, label: "宽裕" },
                      ]}
                    >
                      {(opt) => (
                        <View
                          onPress={() => void updateCompanionPrefs({ readParaSpacing: opt().v })}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            Math.abs(companionPrefs().readParaSpacing - opt().v) < 0.1
                              ? "rounded-md bg-background px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-foreground">
                            {opt().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">字距</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-muted p-0.5">
                    <Each
                      of={[
                        { v: 0, label: "标准" },
                        { v: 0.4, label: "微松" },
                        { v: 0.9, label: "舒展" },
                      ]}
                    >
                      {(opt) => (
                        <View
                          onPress={() => void updateCompanionPrefs({ readLetterSpacing: opt().v })}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            Math.abs(companionPrefs().readLetterSpacing - opt().v) < 0.15
                              ? "rounded-md bg-background px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-foreground">
                            {opt().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">纸面</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-muted p-0.5">
                    <View
                      onPress={() => void updateCompanionPrefs({ readPaper: "default" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        companionPrefs().readPaper === "default"
                          ? "rounded-md bg-background px-3 py-0.5"
                          : "rounded-md px-3 py-0.5"
                      }
                    >
                      <Text class="text-[11px] text-foreground">默认</Text>
                    </View>
                    <View
                      onPress={() => void updateCompanionPrefs({ readPaper: "paper" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        companionPrefs().readPaper === "paper"
                          ? "rounded-md bg-background px-3 py-0.5"
                          : "rounded-md px-3 py-0.5"
                      }
                    >
                      <Text class="text-[11px] text-foreground">暖纸</Text>
                    </View>
                  </View>
                </View>

                <View class="flex-row items-center justify-between pt-1 border-t border-border">
                  <Text class="text-[11px] font-medium text-muted-foreground">播放布局</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-muted p-0.5">
                    <View
                      onPress={() => void updateSipTypography({ mediaLayout: "side" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        isSideLayout()
                          ? "flex-row items-center gap-1 rounded-md bg-background px-2 py-0.5"
                          : "flex-row items-center gap-1 rounded-md px-2 py-0.5"
                      }
                    >
                      <Ico icon={Columns2} size={11} class="text-muted-foreground" />
                      <Text class="text-[11px] text-foreground">左播右字幕</Text>
                    </View>
                    <View
                      onPress={() => void updateSipTypography({ mediaLayout: "below" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        !isSideLayout()
                          ? "flex-row items-center gap-1 rounded-md bg-background px-2 py-0.5"
                          : "flex-row items-center gap-1 rounded-md px-2 py-0.5"
                      }
                    >
                      <Ico icon={Rows2} size={11} class="text-muted-foreground" />
                      <Text class="text-[11px] text-foreground">上播下字幕</Text>
                    </View>
                  </View>
                </View>
              </View>
            </If>

            {/* Context 3: AI 问答独立排版 (SubCast chatScale model) */}
            <If when={shownTab() === "chat"}>
              <View class="gap-3">
                <View class="flex-row items-center justify-between pb-1 border-b border-border">
                  <View class="flex-row items-center gap-1.5">
                    <Text class="text-[11.5px] font-semibold text-foreground">
                      AI 问答排版
                    </Text>
                    <Text class="text-[10px] text-muted-foreground">独立设置</Text>
                  </View>
                  <View
                    onPress={() => void resetTypographyScope("chat")}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded-md px-1.5 py-0.5 hover:bg-accent active:opacity-75"
                  >
                    <Text class="text-[10.5px] text-sip-accent">恢复默认</Text>
                  </View>
                </View>

                <FontChipStrip
                  title="问答字体"
                  modalTitle="AI 问答字体"
                  compact={true}
                  value={() => companionPrefs().chatFont}
                  onChange={(chatFont) => void updateCompanionPrefs({ chatFont })}
                  onBeforeOpenModal={() => aaOpen.set(false)}
                />

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">问答字号</Text>
                  <View class="flex-row items-center gap-2">
                    <View
                      onPress={() =>
                        void updateCompanionPrefs({
                          chatFontSize: Math.max(12, companionPrefs().chatFontSize - 1),
                        })
                      }
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded-md border border-border hover:bg-accent px-2.5 py-0.5"
                    >
                      <Text class="text-[12px] text-foreground">A-</Text>
                    </View>
                    <Text class="text-[12px] font-mono text-foreground">
                      {companionPrefs().chatFontSize}px
                    </Text>
                    <View
                      onPress={() =>
                        void updateCompanionPrefs({
                          chatFontSize: Math.min(18, companionPrefs().chatFontSize + 1),
                        })
                      }
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded-md border border-border hover:bg-accent px-2.5 py-0.5"
                    >
                      <Text class="text-[12px] text-foreground">A+</Text>
                    </View>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">行高</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-muted p-0.5">
                    <Each
                      of={[
                        { v: 1.48, label: "紧凑" },
                        { v: 1.68, label: "舒适" },
                        { v: 1.92, label: "舒展" },
                      ]}
                    >
                      {(opt) => (
                        <View
                          onPress={() => void updateCompanionPrefs({ chatLineHeight: opt().v })}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            Math.abs(companionPrefs().chatLineHeight - opt().v) < 0.08
                              ? "rounded-md bg-background px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-foreground">
                            {opt().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">段距</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-muted p-0.5">
                    <Each
                      of={[
                        { v: 0.5, label: "紧凑" },
                        { v: 0.8, label: "适中" },
                        { v: 1.2, label: "宽裕" },
                      ]}
                    >
                      {(opt) => (
                        <View
                          onPress={() => void updateCompanionPrefs({ chatParaSpacing: opt().v })}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            Math.abs(companionPrefs().chatParaSpacing - opt().v) < 0.1
                              ? "rounded-md bg-background px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-foreground">
                            {opt().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-muted-foreground">字距</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-muted p-0.5">
                    <Each
                      of={[
                        { v: 0, label: "标准" },
                        { v: 0.35, label: "微松" },
                        { v: 0.8, label: "舒展" },
                      ]}
                    >
                      {(opt) => (
                        <View
                          onPress={() => void updateCompanionPrefs({ chatLetterSpacing: opt().v })}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            Math.abs(companionPrefs().chatLetterSpacing - opt().v) < 0.15
                              ? "rounded-md bg-background px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-foreground">
                            {opt().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>
              </View>
            </If>
          </View>
        </Popup>
      </If>

      {/* Tab 1: Synced Bilingual Transcript */}
      <If when={shownTab() === "transcript"}>
        <MediaTranscriptBody
          detail={props.detail}
          activeSegmentIndex={props.activeSegmentIndex}
          autoFetchingSub={props.autoFetchingSub}
          enginePickerOpen={props.enginePickerOpen}
          setEnginePickerOpen={props.setEnginePickerOpen}
          onSeek={props.onSeek}
        />
      </If>

      {/* Tab 2: SubCast Deep Read (精读长文 — supports Qiaomu Deep, Community Shared & AI Generated) */}
      <If when={shownTab() === "deep"}>
        <If when={reading()}>{session=><DeepReader id={session().id} lines={session().lines} close={()=>reading.set(null)}/>}</If>
        <If when={!reading()}>
        <View class="flex-1 flex-col overflow-hidden">
          <If when={Boolean(liveDeepStreamText() || props.detail().deepArticle)}>
            <View class="h-[2px] w-full bg-border/50">
              <View class="h-full bg-sip-dot" style={{ width: `${Math.round(deepProgress() * 100)}%` }} />
            </View>
          </If>
        <Scroll
          class={
            companionPrefs().readPaper === "paper"
              ? "flex-1 bg-[#FBF8F1] dark:bg-[#161513]"
              : "flex-1"
          }
          contentClass="px-7 py-6 pb-16 items-center"
          onScroll={(e) => {
            const maxY = Math.max(1, e.contentSize.height - e.size.height);
            deepProgress.set(Math.min(1, Math.max(0, e.offset.y / maxY)));
          }}
        >
          <If
            when={liveDeepStreamText() || props.detail().deepArticle}
            else={
              <View class="w-full items-center justify-center py-12 px-4 gap-4">
                <SipPixelFriend kind="deep" />
                <Text class="text-[15px] font-semibold text-foreground">
                  整期深度精读长文
                </Text>
                <If
                  when={hasAiReady()}
                  else={
                    <View class="items-center gap-3 pt-1">
                      <Text class="text-[12px] text-muted-foreground text-center max-w-[260px]">
                        精读还差一个模型。推荐连接 DeepSeek 或直接选用本机 AI Agent。
                      </Text>
                      <SipButton
                        label="去配置 AI 模型"
                        icon={BookOpen}
                        size="md"
                        variant="primary"
                        onPress={() => openSettingsPage("ai")}
                      />
                    </View>
                  }
                >
                  <View class="w-full items-center gap-3.5">
                    <SipButton
                      label="生成深度精读"
                      loadingLabel="正在生成精读…"
                      icon={BookOpen}
                      size="md"
                      variant="primary"
                      loading={() => Boolean(activeDeepJob())}
                      onPress={() => generateActiveDeepArticle(props.detail().episode.id, false)}
                    />
                    <If when={activeDeepJob()}>
                      {(job) => (
                        <AiStageProgressCard
                          kind="deep"
                          modelLabel={job().modelLabel}
                          queueStatus={() => activeDeepJob()?.queueStatus ?? ""}
                          onCancel={() => void cancelMediaAiJob("deep", props.detail().episode.id)}
                        />
                      )}
                    </If>
                  </View>
                </If>
              </View>
            }
          >
            {(article) => {
              const ep = () => props.detail().episode;
              const isStreamingNow = () => Boolean(liveDeepStreamText());
              const lines=computed(()=>isStreamingNow()?[]:readSentences(cleanLeadingTitle(article())));
              const zhTitle = () => {
                const z = translatedTitles()[ep().id];
                return z && z !== ep().title ? z : null;
              };
              return (
                <View class="w-full gap-5" style={{ maxWidth: 640 }}>
                  {/* Editorial Deep Read Masthead */}
                  <View class="gap-2.5 pb-5 border-b border-border">
                    <View class="flex-row items-center justify-between gap-2">
                      <View class="flex-row items-center gap-1.5 flex-1 min-w-0 overflow-hidden">
                        <Text
                          class="text-[11.5px] font-semibold text-sip-accent"
                          style={{ flexShrink: 0 }}
                        >
                          {isStreamingNow() ? "撰写中…" : "精读"}
                        </Text>
                        <Text class="text-[11px] text-[#C8C4BC]" style={{ flexShrink: 0 }}>
                          ·
                        </Text>
                        <Text class="flex-1 min-w-0 line-clamp-1 text-[11.5px] text-muted-foreground">
                          {estimateReadMeta(article(), isStreamingNow())}
                        </Text>
                      </View>
                      <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                        <If when={Boolean(activeDeepJob())}>
                          <SipButton
                            label="停止"
                            size="xs"
                            variant="secondary"
                            onPress={() => void cancelMediaAiJob("deep", ep().id)}
                          />
                        </If>
                        <SipButton
                          label="复制"
                          doneLabel="已复制"
                          icon={Copy}
                          size="xs"
                          variant="secondary"
                          done={copiedDeep}
                          onPress={() => {
                            void Clipboard.write({ text: article() });
                            copiedDeep.set(true);
                            setTimeout(() => copiedDeep.set(false), 2000);
                            notify("已复制精读长文");
                          }}
                        />
                        <SipButton
                          label="导出 PDF"
                          loadingLabel="导出中…"
                          doneLabel="已导出"
                          icon={Download}
                          size="xs"
                          variant="secondary"
                          loading={() => exportingPdf() === "deep"}
                          done={() => exportedPdf() === "deep"}
                          onPress={() => {
                            const html = buildEpisodePdfHtml(props.detail(), "deep", article());
                            void runExportPdf("deep", `${ep().title} - 精读`, html);
                          }}
                        />
                        <SipButton
                          label="重新生成"
                          loadingLabel="生成中…"
                          icon={RefreshCw}
                          size="xs"
                          variant="secondary"
                          loading={() => Boolean(activeDeepJob())}
                          onPress={() => generateActiveDeepArticle(ep().id, true)}
                        />
                      </View>
                    </View>

                    <Text
                      class="text-[21px] leading-[31px] font-semibold tracking-tight text-foreground"
                      style={{ fontFamily: readFontFamily() }}
                    >
                      {zhTitle() || ep().title}
                    </Text>
                    <If when={Boolean(zhTitle())}>
                      <Text class="text-[12.5px] leading-snug text-muted-foreground">
                        {ep().title}
                      </Text>
                    </If>
                    <View class="flex-row items-center gap-1.5">
                      <If when={lines().length>0}>
                        <SipButton testID="deep-read" size="xs" variant="secondary" icon={Volume2}
                          label={()=>resumeLine(ep().id,lines())?"继续朗读":"朗读"}
                          onPress={()=>{props.beforeReading();reading.set({id:ep().id,lines:lines()});}}/>
                      </If>
                      <Text class="flex-1 min-w-0 line-clamp-1 text-[11.5px] text-muted-foreground">
                        {[
                          props.detail().show?.title || ep().showTitle || "",
                          ep().duration ? formatDuration(ep().duration) : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                    </View>
                  </View>

                  <If when={activeDeepJob() && !isStreamingNow()}>
                    <View class="items-center">
                      <AiStageProgressCard
                        kind="deep"
                        modelLabel={activeDeepJob()?.modelLabel ?? ""}
                        queueStatus={() => activeDeepJob()?.queueStatus ?? ""}
                        onCancel={() => void cancelMediaAiJob("deep", ep().id)}
                      />
                    </View>
                  </If>

                  <TextView
                    onSelectionChange={e=>selectText("AI 精读",article(),e)}
                    markdown={citeTimes(cleanLeadingTitle(article()),props.detail(),showCiteStamps())} onLinkPress={jumpToCue}
                    onImagePress={({ image }) =>
                      openMarkdownImageLightbox(
                        cleanLeadingTitle(article()),
                        image.src
                      )
                    }
                    streamingCaret={isStreamingNow() ? <AiStreamCaret /> : undefined}
                    selectable
                    links="open"
                    styles={editorialMarkdownStyles()}
                    class="text-[#23211E] dark:text-[#EAE6DD]"
                  />
                </View>
              );
            }}
          </If>
        </Scroll>
        </View>
        </If>
      </If>

      {/* Tab 2.5: Inline Joka Xiaohongshu Multi-Card PPT Deck (zero modal overlay!) */}
      <If when={shownTab() === "cards"}>
        <MediaCardDeckPanel episodeId={() => props.detail().episode.id} />
      </If>

      {/* Tab 3: AI Guide */}
      <If when={shownTab() === "guide"}>
        <View class="flex-1 flex-col overflow-hidden">
          <If when={Boolean(liveGuideStreamText() || props.detail().guide)}>
            <View class="h-[2px] w-full bg-border/50">
              <View class="h-full bg-sip-dot" style={{ width: `${Math.round(guideProgress() * 100)}%` }} />
            </View>
          </If>
        <Scroll
          class={
            companionPrefs().readPaper === "paper"
              ? "flex-1 bg-[#FBF8F1] dark:bg-[#161513]"
              : "flex-1"
          }
          contentClass="px-7 py-6 pb-16 items-center"
          onScroll={(e) => {
            const maxY = Math.max(1, e.contentSize.height - e.size.height);
            guideProgress.set(Math.min(1, Math.max(0, e.offset.y / maxY)));
          }}
        >
          <If
            when={liveGuideStreamText() || props.detail().guide}
            else={
              <View class="w-full items-center justify-center py-12 px-4 gap-4">
                <SipPixelFriend kind="guide" />
                <Text class="text-[15px] font-semibold text-foreground">
                  提炼核心观点与时间线
                </Text>
                <If
                  when={hasAiReady()}
                  else={
                    <View class="items-center gap-3 pt-1">
                      <Text class="text-[12px] text-muted-foreground text-center max-w-[260px]">
                        尚未连接 AI 模型或本机 Agent，配置后即可一键生成导读。
                      </Text>
                      <SipButton
                        label="去配置 AI 模型"
                        icon={Feather}
                        size="md"
                        variant="primary"
                        onPress={() => openSettingsPage("ai")}
                      />
                    </View>
                  }
                >
                  <View class="w-full items-center gap-3.5">
                    <SipButton
                      label="生成 AI 导读"
                      loadingLabel="正在生成 AI 导读…"
                      icon={Feather}
                      size="md"
                      variant="primary"
                      loading={() => Boolean(activeGuideJob())}
                      onPress={() => generateActiveGuide(props.detail().episode.id, false)}
                    />
                    <If when={activeGuideJob()}>
                      {(job) => (
                        <AiStageProgressCard
                          kind="guide"
                          modelLabel={job().modelLabel}
                          queueStatus={() => activeGuideJob()?.queueStatus ?? ""}
                          onCancel={() => void cancelMediaAiJob("guide", props.detail().episode.id)}
                        />
                      )}
                    </If>
                  </View>
                </If>
              </View>
            }
          >
            {(guide) => {
              const isStreamingGuide = () => Boolean(liveGuideStreamText());
              return (
                <View class="w-full gap-5" style={{ maxWidth: 640 }}>
                  <View class="flex-row items-center justify-between gap-2 pb-3.5 border-b border-border">
                    <View class="flex-row items-center gap-1.5 flex-1 min-w-0 overflow-hidden">
                      <Text
                        class="text-[12px] font-semibold text-sip-accent"
                        style={{ flexShrink: 0 }}
                      >
                        {isStreamingGuide() ? "提炼中…" : "导读"}
                      </Text>
                      <Text class="text-[11px] text-[#C8C4BC]" style={{ flexShrink: 0 }}>
                        ·
                      </Text>
                      <Text class="flex-1 min-w-0 line-clamp-1 text-[11.5px] text-muted-foreground">
                        {estimateReadMeta(guide(), isStreamingGuide())}
                      </Text>
                    </View>
                    <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                      <If when={Boolean(activeGuideJob())}>
                        <SipButton
                          label="停止"
                          size="xs"
                          variant="secondary"
                          onPress={() => void cancelMediaAiJob("guide", props.detail().episode.id)}
                        />
                      </If>
                      <SipButton
                        label="导出 PDF"
                        loadingLabel="导出中…"
                        doneLabel="已导出"
                        icon={Download}
                        size="xs"
                        variant="secondary"
                        loading={() => exportingPdf() === "guide"}
                        done={() => exportedPdf() === "guide"}
                        onPress={() => {
                          const html = buildEpisodePdfHtml(props.detail(), "guide", guide());
                          void runExportPdf("guide", `${props.detail().episode.title} - 导读`, html);
                        }}
                      />
                      <SipButton
                        label="重新生成"
                        loadingLabel="提炼中…"
                        icon={RefreshCw}
                        size="xs"
                        variant="secondary"
                        loading={() => Boolean(activeGuideJob())}
                        onPress={() => generateActiveGuide(props.detail().episode.id, true)}
                      />
                    </View>
                  </View>

                  <If when={activeGuideJob() && !isStreamingGuide()}>
                    <View class="items-center">
                      <AiStageProgressCard
                        kind="guide"
                        modelLabel={activeGuideJob()?.modelLabel ?? ""}
                        queueStatus={() => activeGuideJob()?.queueStatus ?? ""}
                        onCancel={() => void cancelMediaAiJob("guide", props.detail().episode.id)}
                      />
                    </View>
                  </If>

                  <TextView
                    onSelectionChange={e=>selectText("AI 导读",guide(),e)}
                    markdown={citeTimes(guide(),props.detail(),showCiteStamps())} onLinkPress={jumpToCue}
                    onImagePress={({ image }) => openMarkdownImageLightbox(guide(), image.src)}
                    streamingCaret={isStreamingGuide() ? <AiStreamCaret /> : undefined}
                    selectable
                    links="open"
                    styles={editorialMarkdownStyles()}
                    class="text-[#23211E] dark:text-[#EAE6DD]"
                  />
                </View>
              );
            }}
          </If>
        </Scroll>
        </View>
      </If>

      {/* Tab 4: AI Q&A (SubCast-style clean intro + real-time streaming answers) */}
      <If when={shownTab() === "chat"}>
        <View class="flex-1 flex-col overflow-hidden">
          <Scroll class="flex-1" contentClass="px-4 py-4 gap-3">
            <If
              when={(!resetNextChat() && props.detail().chat.length > 0) || Boolean(liveChatStream())}
              else={
                <If
                  when={hasAiReady()}
                  else={
                    <View class="rounded-2xl border border-border bg-card p-4 gap-3 items-start my-2">
                      <View class="gap-1">
                        <Text class="text-[13.5px] font-semibold text-foreground">
                          连接 AI 模型开始问答
                        </Text>
                        <Text class="text-[12px] text-muted-foreground leading-[19px]">
                          配置 DeepSeek / OpenAI / Anthropic 或本机 Coding Agent 后，即可基于完整逐字稿实时对话。
                        </Text>
                      </View>
                      <SipButton
                        label="去配置 AI 模型"
                        size="sm"
                        variant="primary"
                        onPress={() => openSettingsPage("ai")}
                      />
                    </View>
                  }
                >
                  <AiChatEmptyIntro
                    kind="media"
                    disabled={() => Boolean(liveChatStream())}
                    onSelect={(prompt) => {
                      const shouldReset = resetNextChat();
                      resetNextChat.set(false);
                      void askActiveEpisode(props.detail().episode.id, prompt, shouldReset);
                    }}
                  />
                </If>
              }
            >
              <Each of={props.detail().chat}>
                {(turn) => (
                  <View
                    class={
                      turn().role === "user"
                        ? "self-end rounded-2xl bg-primary px-3.5 py-2.5 max-w-[88%]"
                        : "self-start rounded-2xl bg-card border border-border px-3.5 py-3 max-w-[96%] gap-1.5"
                    }
                  >
                    <TextView
                      onSelectionChange={e=>selectText(turn().role==="user"?"我的提问":"AI 回答",turn().content,e)}
                      markdown={turn().role==="user"?turn().content:citeTimes(turn().content,props.detail(),showCiteStamps())} onLinkPress={jumpToCue}
                      onImagePress={({ image }) =>
                        openMarkdownImageLightbox(turn().content, image.src)
                      }
                      selectable
                      links="open"
                      styles={chatMarkdownStyles()}
                      class={
                        turn().role === "user"
                          ? "text-primary-foreground"
                          : "text-foreground"
                      }
                    />
                    <If when={turn().role === "assistant"}>
                      <View class="flex-row items-center justify-between pt-1.5 border-t border-border">
                        <Text class="text-[10px] font-mono text-muted-foreground">
                          {turn().model || "AI"}
                        </Text>
                        <View
                          onPress={() => {
                            void Clipboard.write({ text: turn().content });
                            notify("已复制回答内容");
                          }}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="flex-row items-center gap-1 px-1.5 py-0.5 rounded hover:bg-accent active:opacity-75"
                        >
                          <Ico icon={Copy} size={10} class="text-muted-foreground" />
                          <Text class="text-[10px] text-muted-foreground">复制</Text>
                        </View>
                      </View>
                    </If>
                  </View>
                )}
              </Each>
            </If>

            {/* Live Streaming Episode Q&A Reply */}
            <If when={liveChatStream()}>
              {(stream) => (
                <If
                  when={stream().text.length > 0}
                  else={
                    <View class="flex-row items-center gap-2 rounded-2xl border border-border bg-card px-3.5 py-3">
                      <SipSpinner size={14} color={SIP_ACCENT.mark} />
                      <Text class="text-[12px] text-muted-foreground">
                        AI 正在结合逐字稿思考…
                      </Text>
                    </View>
                  }
                >
                  <View class="self-start rounded-2xl bg-card border border-border px-3.5 py-3 max-w-[96%]">
                    <TextView
                      onSelectionChange={e=>selectText("AI 回答",stream().text,e)}
                      markdown={citeTimes(stream().text,props.detail(),showCiteStamps())} onLinkPress={jumpToCue}
                      onImagePress={({ image }) =>
                        openMarkdownImageLightbox(stream().text, image.src)
                      }
                      streamingCaret={<AiStreamCaret />}
                      selectable
                      links="open"
                      styles={chatMarkdownStyles()}
                      class="text-foreground"
                    />
                  </View>
                </If>
              )}
            </If>
          </Scroll>

          {/* SubCast-Style Composer: Input + Bottom Toolbar with Model Switcher + Quiet Prompt Menu */}
          <View class="px-3.5 py-2.5 border-t border-border bg-sidebar gap-2">
            <View class="rounded-xl border border-border bg-card px-3 py-2">
              <Input
                value={questionInput()}
                placeholder="向这期节目提问…"
                onChange={(e) => questionInput.set(e.value)}
                onSubmit={() => {
                  const q = questionInput().trim();
                  if (!q || liveChatStream()) return;
                  const shouldReset = resetNextChat();
                  resetNextChat.set(false);
                  questionInput.set("");
                  void askActiveEpisode(props.detail().episode.id, q, shouldReset);
                }}
                class="text-[13px] text-foreground"
              />
            </View>
            <View class="flex-row items-center justify-between gap-2">
              <View class="flex-row items-center gap-1 flex-1 min-w-0">
                <ChatModelPicker />
                <If when={props.detail().chat.length > 0}>
                  <AiQuickPromptMenu
                    kind="media"
                    disabled={() => Boolean(liveChatStream())}
                    onSelect={(prompt) => void askActiveEpisode(props.detail().episode.id, prompt)}
                  />
                </If>
              </View>
              <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                <If when={props.detail().chat.length > 0}>
                  <SipButton
                    size="xs"
                    variant="ghost"
                    icon={Download}
                    label="PDF"
                    loadingLabel="导出中"
                    doneLabel="已导出"
                    loading={() => exportingPdf() === "chat"}
                    done={() => exportedPdf() === "chat"}
                    onPress={() => {
                      const d = props.detail();
                      const html = buildChatPdfHtml(
                        d.episode.title,
                        d.show?.title || d.episode.showTitle || "",
                        d.chat,
                        d.episode.link
                      );
                      void runExportPdf("chat", `${d.episode.title} - 问答`, html);
                    }}
                  />
                  <View
                    onPress={() => {
                      if (liveChatStream()) return;
                      const q = questionInput().trim();
                      if (q) {
                        resetNextChat.set(false);
                        questionInput.set("");
                        void askActiveEpisode(props.detail().episode.id, q, true);
                      } else {
                        resetNextChat.update((v) => !v);
                      }
                    }}
                    role="button"
                    style={{ cursor: liveChatStream() ? "not-allowed" : "pointer" }}
                    class={`rounded-lg border border-border px-2 py-1 ${
                      liveChatStream()
                        ? "bg-card opacity-50"
                        : resetNextChat()
                          ? "bg-accent"
                          : "bg-card hover:bg-accent active:opacity-75"
                    }`}
                  >
                    <Text class="text-[11px] text-muted-foreground">
                      {resetNextChat() ? "返回历史" : "新对话"}
                    </Text>
                  </View>
                </If>
                <View
                  onPress={() => {
                    const q = questionInput().trim();
                    if (!q || liveChatStream()) return;
                    const shouldReset = resetNextChat();
                    resetNextChat.set(false);
                    questionInput.set("");
                    void askActiveEpisode(props.detail().episode.id, q, shouldReset);
                  }}
                  role="button"
                  style={{
                    cursor: liveChatStream() || !questionInput().trim() ? "not-allowed" : "pointer",
                  }}
                  class={
                    liveChatStream() || !questionInput().trim()
                      ? "rounded-lg bg-primary/45 px-3 py-1.5 flex-row items-center gap-1"
                      : "rounded-lg bg-primary px-3 py-1.5 flex-row items-center gap-1 hover:opacity-90 active:opacity-75"
                  }
                >
                  <If
                    when={Boolean(liveChatStream())}
                    else={
                      <Ico icon={Send} size={12} class="text-primary-foreground" />
                    }
                  >
                    <SipSpinner
                      size={12}
                      color="#FFFFFF"
                      trackColor="rgba(255,255,255,0.28)"
                    />
                  </If>
                  <Text class="text-[11px] font-medium text-primary-foreground">
                    {liveChatStream() ? "思考中" : "发送"}
                  </Text>
                </View>
              </View>
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
