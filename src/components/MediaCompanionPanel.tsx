/**
 * [INPUT]: SelectionBar 按精读、导读与问答记录选文。study 核对时间引用并定位原声。DeepReader 负责逐句朗读。Popup 在根层显示菜单。SIP_ACCENT 提供品牌橙。depends on nsh primitives (TextView, Input, Scroll), appStore, MediaTranscriptBody, Icons, SipPixelFriend
 * [OUTPUT]: 精读正文与朗读模式互切。exports MediaCompanionPanel SubCast-style right panel (.ep-right) with clean underline tabs (字幕/导读/问答), Aa popover, and collapse toggle
 * [POS]: Resizable right companion column of MediaWorkspace paired with MediaWorkspace's left player stage via Splitter
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { DeepReader, readSentences, resumeLine } from "./DeepReader";
import { Popup, popupAnchor } from "./Popup";
import { colorScheme,Overlay,type Bounds } from "nsh";
import {SelectionBar} from "./SelectionTools";
import {companionPassage,type Passage} from "../store/selection";
import {sentenceFor} from "./WordCard";
import { SIP_ACCENT } from "../utils/tokens";
import { cleanup, Clipboard, computed, effect, Scroll, signal, Text, View } from "nsh";
import { citeTimes,hasCue,playbackTime } from "../store/study";
import { Input, TextView } from "nsh/base";
import {
  askActiveEpisode,
  companionPrefs,
  episodeChatStream,
  episodeDeepStream,
  episodeGuideStream,
  escapeDismissTick,
  generateActiveDeepArticle,
  generateActiveGuide,
  hasAiReady,
  mediaAiJob,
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
import { FONT_OPTIONS, resolveFontFamily } from "../utils/fonts";
import { formatDuration } from "../utils/format";
import {
  BookOpen,
  Volume2,
  Check,
  Columns2,
  Copy,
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
import { MediaCardDeckPanel } from "./MediaCardDeckPanel";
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
  const elapsedSec = signal(0);
  const copiedDeep = signal(false);
  const reading=signal<{id:string;lines:string[]}|null>(null);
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

  const activeDeepJob = computed(() => {
    const job = mediaAiJob();
    return job && job.episodeId === props.detail().episode.id && job.kind === "deep" ? job : null;
  });
  const activeGuideJob = computed(() => {
    const job = mediaAiJob();
    return job && job.episodeId === props.detail().episode.id && job.kind === "guide" ? job : null;
  });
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

  // Live 1-second timer while an AI Deep Read or Guide job is running for this episode
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  effect(() => {
    const job = activeDeepJob() || activeGuideJob();
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    if (job) {
      elapsedSec.set(Math.max(0, Math.floor((Date.now() - job.startedAt) / 1000)));
      tickTimer = setInterval(() => {
        elapsedSec.set(Math.max(0, Math.floor((Date.now() - job.startedAt) / 1000)));
      }, 1000);
    } else {
      elapsedSec.set(0);
    }
  });
  cleanup(() => {
    if (tickTimer) clearInterval(tickTimer);
  });

  function AiStageProgressCard(pProps: { kind: "deep" | "guide"; modelLabel: string; compact?: boolean }) {
    return (
      <SipAiCraftStage
        kind={pProps.kind}
        modelLabel={pProps.modelLabel}
        compact={pProps.compact}
      />
    );
  }

  /** Publication-grade Chinese editorial styles for Deep Read & AI Guide (SubCast ReadPrefs independent settings). */
  const editorialMarkdownStyles = () => {
    const prefs = companionPrefs();
    const fs = prefs.readFontSize;
    const lh = Math.round(fs * prefs.readLineHeight);
    const ff = readFontFamily();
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
        color: "#181715",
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
        borderLeftWidth: 0,
        backgroundColor: "#FAF9F7",
        borderWidth: 1,
        borderColor: "#EFECE7",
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
        backgroundColor: "#F4F3F0",
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 4,
      },
      codeBlock: {
        backgroundColor: "#FAF9F7",
        borderWidth: 1,
        borderColor: "#ECEAE5",
        borderRadius: 10,
        padding: 14,
        marginBottom: 16,
      },
    };
  };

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
    if (!epId || !hasSub || !hasAiReady() || Boolean(mediaAiJob())) return;

    if (
      tab === "deep" &&
      sipSettings().autoGenerateDeep === true &&
      !det.deepArticle &&
      !liveDeepStreamText() &&
      !autoDeepTriggered.has(epId)
    ) {
      autoDeepTriggered.add(epId);
      void generateActiveDeepArticle(epId, false);
    } else if (
      tab === "guide" &&
      sipSettings().autoGenerateGuide === true &&
      !det.guide &&
      !liveGuideStreamText() &&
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
              : "text-[#8E8A84]"
          }
        />
        <Text
          class={
            active()
              ? "text-[12.5px] font-medium text-[#181715] dark:text-[#F5F4F0]"
              : "text-[12.5px] font-medium text-[#7E7A74] dark:text-[#8E8A84]"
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
      class="bg-white dark:bg-[#141413] flex-col overflow-hidden relative"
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
        class="flex-row items-center justify-between px-2.5 border-b border-[#E7E5DF] dark:border-[#262420] overflow-hidden"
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
          <View ref={aaOpenAnchor.ref}
            onPress={() => aaOpen.update((v) => !v)}
            role="button"
            style={{ cursor: "pointer" }}
            class={
              aaOpen()
                ? "rounded-md bg-[#EAE7DF] dark:bg-[#262420] px-2 py-1"
                : "rounded-md px-2 py-1 hover:bg-[#EFECE5] dark:hover:bg-[#22201C] active:opacity-75"
            }
          >
            <Text class="text-[12px] font-semibold text-[#4A4741] dark:text-[#C5C0B6]">Aa</Text>
          </View>
          <View
            onPress={props.onCollapse}
            role="button"
            style={{ cursor: "pointer" }}
            class="p-1.5 rounded-md hover:bg-[#EFECE5] dark:hover:bg-[#22201C] active:opacity-75"
          >
            <Ico icon={PanelRightClose} size={15} class="text-[#7A766E] dark:text-[#9C978E]" />
          </View>
        </View>
      </View>

      {/* SubCast Context-Aware Aa Customization Popover (adapts per active tab: 字幕 / 精读·导读 / 问答) */}
      <If when={aaOpen()}>
        <Popup anchor={aaOpenAnchor} close={()=>aaOpen.set(false)}>
          <View
            class="rounded-xl border border-[#E2DFD7] dark:border-[#2E2C28] bg-white dark:bg-[#1C1B18] p-3.5 gap-3 shadow-lg"
            style={{ width: 296 }}
          >
            {/* Context 1: 字幕排版 */}
            <If when={shownTab() === "transcript"}>
              <View class="gap-3">
                <View class="flex-row items-center justify-between pb-1 border-b border-[#F0EEEA] dark:border-[#262420]">
                  <View class="flex-row items-center gap-1.5">
                    <Text class="text-[11.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                      字幕排版
                    </Text>
                    <Text class="text-[10px] text-[#8E8A84]">仅作用于字幕</Text>
                  </View>
                  <View
                    onPress={() => void resetTypographyScope("subtitle")}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded-md px-1.5 py-0.5 hover:bg-[#F2F1ED] dark:hover:bg-[#252420] active:opacity-75"
                  >
                    <Text class="text-[10.5px] text-[#AF490C] dark:text-[#FFA45C]">恢复默认</Text>
                  </View>
                </View>
                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-[#8A867E]">画面叠加双语字幕</Text>
                  <View
                    onPress={() =>
                      void updateSipTypography({ videoSubtitleOverlay: !videoOverlayOn() })
                    }
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="flex-row items-center gap-1.5"
                  >
                    <Text class="text-[11px] text-[#4A4741] dark:text-[#B5B0A6]">
                      {videoOverlayOn() ? "已开启" : "已关闭"}
                    </Text>
                    <View
                      class={
                        videoOverlayOn()
                          ? "w-4 h-4 rounded bg-[#E96F1A] items-center justify-center"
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
                  <Text class="text-[11px] font-medium text-[#8A867E]">字幕语言</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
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
                              ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">{m().label}</Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-[#8A867E]">双语顺序</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
                    <View
                      onPress={() => void updateSipTypography({ subtitleOrder: "zh-first" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        zhFirst()
                          ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                          : "rounded-md px-2.5 py-0.5"
                      }
                    >
                      <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">中文在上</Text>
                    </View>
                    <View
                      onPress={() => void updateSipTypography({ subtitleOrder: "orig-first" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        !zhFirst()
                          ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                          : "rounded-md px-2.5 py-0.5"
                      }
                    >
                      <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">原文在上</Text>
                    </View>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-[#8A867E]">播放布局</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
                    <View
                      onPress={() => void updateSipTypography({ mediaLayout: "side" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        isSideLayout()
                          ? "flex-row items-center gap-1 rounded-md bg-white dark:bg-[#171614] px-2 py-0.5"
                          : "flex-row items-center gap-1 rounded-md px-2 py-0.5"
                      }
                    >
                      <Ico icon={Columns2} size={11} class="text-[#5C5952]" />
                      <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">左播右字幕</Text>
                    </View>
                    <View
                      onPress={() => void updateSipTypography({ mediaLayout: "below" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        !isSideLayout()
                          ? "flex-row items-center gap-1 rounded-md bg-white dark:bg-[#171614] px-2 py-0.5"
                          : "flex-row items-center gap-1 rounded-md px-2 py-0.5"
                      }
                    >
                      <Ico icon={Rows2} size={11} class="text-[#5C5952]" />
                      <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">上播下字幕</Text>
                    </View>
                  </View>
                </View>

                <View class="gap-1.5">
                  <Text class="text-[11px] font-medium text-[#8A867E]">字幕字体</Text>
                  <View class="flex-row flex-wrap gap-1.5">
                    <Each of={FONT_OPTIONS}>
                      {(f) => (
                        <View
                          onPress={() => void updateCompanionPrefs({ subtitleFont: f().id })}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            companionPrefs().subtitleFont === f().id
                              ? "rounded-lg bg-[#181715] dark:bg-[#F5F4F2] px-2.5 py-1"
                              : "rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] hover:bg-[#F5F4F0] px-2.5 py-1"
                          }
                        >
                          <Text
                            class={
                              companionPrefs().subtitleFont === f().id
                                ? "text-[11.5px] font-medium text-white dark:text-[#181715]"
                                : "text-[11.5px] text-[#4A4741] dark:text-[#B5B0A6]"
                            }
                          >
                            {f().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-[#8A867E]">字幕字号</Text>
                  <View class="flex-row items-center gap-2">
                    <View
                      onPress={() =>
                        void updateSipTypography({ subtitleFontSize: Math.max(12, subFontSize() - 1) })
                      }
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded-md border border-[#E2DFD7] dark:border-[#2E2C28] hover:bg-[#F5F4F0] px-2.5 py-0.5"
                    >
                      <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">A-</Text>
                    </View>
                    <Text class="text-[12px] font-mono text-[#1C1B18] dark:text-[#F0EDE6]">
                      {subFontSize()}px
                    </Text>
                    <View
                      onPress={() =>
                        void updateSipTypography({ subtitleFontSize: Math.min(22, subFontSize() + 1) })
                      }
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded-md border border-[#E2DFD7] dark:border-[#2E2C28] hover:bg-[#F5F4F0] px-2.5 py-0.5"
                    >
                      <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">A+</Text>
                    </View>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-[#8A867E]">字幕行高</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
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
                              ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">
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
                <View class="flex-row items-center justify-between pb-1 border-b border-[#F0EEEA] dark:border-[#262420]">
                  <View class="flex-row items-center gap-1.5">
                    <Text class="text-[11.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                      精读与导读排版
                    </Text>
                    <Text class="text-[10px] text-[#8E8A84]">独立设置</Text>
                  </View>
                  <View
                    onPress={() => void resetTypographyScope("read")}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded-md px-1.5 py-0.5 hover:bg-[#F2F1ED] dark:hover:bg-[#252420] active:opacity-75"
                  >
                    <Text class="text-[10.5px] text-[#AF490C] dark:text-[#FFA45C]">恢复默认</Text>
                  </View>
                </View>

                <View class="gap-1.5">
                  <Text class="text-[11px] font-medium text-[#8A867E]">字体</Text>
                  <View class="flex-row flex-wrap gap-1.5">
                    <Each of={FONT_OPTIONS}>
                      {(f) => (
                        <View
                          onPress={() => void updateCompanionPrefs({ readFont: f().id })}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            companionPrefs().readFont === f().id
                              ? "rounded-lg bg-[#181715] dark:bg-[#F5F4F2] px-2.5 py-1"
                              : "rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] hover:bg-[#F5F4F0] px-2.5 py-1"
                          }
                        >
                          <Text
                            class={
                              companionPrefs().readFont === f().id
                                ? "text-[11.5px] font-medium text-white dark:text-[#181715]"
                                : "text-[11.5px] text-[#4A4741] dark:text-[#B5B0A6]"
                            }
                          >
                            {f().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-[#8A867E]">字号</Text>
                  <View class="flex-row items-center gap-2">
                    <View
                      onPress={() =>
                        void updateCompanionPrefs({
                          readFontSize: Math.max(14, companionPrefs().readFontSize - 1),
                        })
                      }
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded-md border border-[#E2DFD7] dark:border-[#2E2C28] hover:bg-[#F5F4F0] px-2.5 py-0.5"
                    >
                      <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">A-</Text>
                    </View>
                    <Text class="text-[12px] font-mono text-[#1C1B18] dark:text-[#F0EDE6]">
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
                      class="rounded-md border border-[#E2DFD7] dark:border-[#2E2C28] hover:bg-[#F5F4F0] px-2.5 py-0.5"
                    >
                      <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">A+</Text>
                    </View>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-[#8A867E]">行距</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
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
                              ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">
                            {opt().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-[#8A867E]">段距</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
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
                              ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">
                            {opt().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-[#8A867E]">字距</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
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
                              ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">
                            {opt().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-[#8A867E]">纸面</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
                    <View
                      onPress={() => void updateCompanionPrefs({ readPaper: "default" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        companionPrefs().readPaper === "default"
                          ? "rounded-md bg-white dark:bg-[#171614] px-3 py-0.5"
                          : "rounded-md px-3 py-0.5"
                      }
                    >
                      <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">默认</Text>
                    </View>
                    <View
                      onPress={() => void updateCompanionPrefs({ readPaper: "paper" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        companionPrefs().readPaper === "paper"
                          ? "rounded-md bg-white dark:bg-[#171614] px-3 py-0.5"
                          : "rounded-md px-3 py-0.5"
                      }
                    >
                      <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">暖纸</Text>
                    </View>
                  </View>
                </View>

                <View class="flex-row items-center justify-between pt-1 border-t border-[#F0EEEA] dark:border-[#262420]">
                  <Text class="text-[11px] font-medium text-[#8A867E]">播放布局</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
                    <View
                      onPress={() => void updateSipTypography({ mediaLayout: "side" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        isSideLayout()
                          ? "flex-row items-center gap-1 rounded-md bg-white dark:bg-[#171614] px-2 py-0.5"
                          : "flex-row items-center gap-1 rounded-md px-2 py-0.5"
                      }
                    >
                      <Ico icon={Columns2} size={11} class="text-[#5C5952]" />
                      <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">左播右字幕</Text>
                    </View>
                    <View
                      onPress={() => void updateSipTypography({ mediaLayout: "below" })}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        !isSideLayout()
                          ? "flex-row items-center gap-1 rounded-md bg-white dark:bg-[#171614] px-2 py-0.5"
                          : "flex-row items-center gap-1 rounded-md px-2 py-0.5"
                      }
                    >
                      <Ico icon={Rows2} size={11} class="text-[#5C5952]" />
                      <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">上播下字幕</Text>
                    </View>
                  </View>
                </View>
              </View>
            </If>

            {/* Context 3: AI 问答独立排版 (SubCast chatScale model) */}
            <If when={shownTab() === "chat"}>
              <View class="gap-3">
                <View class="flex-row items-center justify-between pb-1 border-b border-[#F0EEEA] dark:border-[#262420]">
                  <View class="flex-row items-center gap-1.5">
                    <Text class="text-[11.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                      AI 问答排版
                    </Text>
                    <Text class="text-[10px] text-[#8E8A84]">独立设置</Text>
                  </View>
                  <View
                    onPress={() => void resetTypographyScope("chat")}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded-md px-1.5 py-0.5 hover:bg-[#F2F1ED] dark:hover:bg-[#252420] active:opacity-75"
                  >
                    <Text class="text-[10.5px] text-[#AF490C] dark:text-[#FFA45C]">恢复默认</Text>
                  </View>
                </View>

                <View class="gap-1.5">
                  <Text class="text-[11px] font-medium text-[#8A867E]">问答字体</Text>
                  <View class="flex-row flex-wrap gap-1.5">
                    <Each of={FONT_OPTIONS}>
                      {(f) => (
                        <View
                          onPress={() => void updateCompanionPrefs({ chatFont: f().id })}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            companionPrefs().chatFont === f().id
                              ? "rounded-lg bg-[#181715] dark:bg-[#F5F4F2] px-2.5 py-1"
                              : "rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] hover:bg-[#F5F4F0] px-2.5 py-1"
                          }
                        >
                          <Text
                            class={
                              companionPrefs().chatFont === f().id
                                ? "text-[11.5px] font-medium text-white dark:text-[#181715]"
                                : "text-[11.5px] text-[#4A4741] dark:text-[#B5B0A6]"
                            }
                          >
                            {f().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-[#8A867E]">问答字号</Text>
                  <View class="flex-row items-center gap-2">
                    <View
                      onPress={() =>
                        void updateCompanionPrefs({
                          chatFontSize: Math.max(12, companionPrefs().chatFontSize - 1),
                        })
                      }
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded-md border border-[#E2DFD7] dark:border-[#2E2C28] hover:bg-[#F5F4F0] px-2.5 py-0.5"
                    >
                      <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">A-</Text>
                    </View>
                    <Text class="text-[12px] font-mono text-[#1C1B18] dark:text-[#F0EDE6]">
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
                      class="rounded-md border border-[#E2DFD7] dark:border-[#2E2C28] hover:bg-[#F5F4F0] px-2.5 py-0.5"
                    >
                      <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">A+</Text>
                    </View>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-[#8A867E]">行高</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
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
                              ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">
                            {opt().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-[#8A867E]">段距</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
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
                              ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">
                            {opt().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-medium text-[#8A867E]">字距</Text>
                  <View class="flex-row items-center gap-0.5 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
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
                              ? "rounded-md bg-white dark:bg-[#171614] px-2.5 py-0.5"
                              : "rounded-md px-2.5 py-0.5"
                          }
                        >
                          <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">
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
        <Scroll
          class={
            companionPrefs().readPaper === "paper"
              ? "flex-1 bg-[#FBF8F1] dark:bg-[#161513]"
              : "flex-1"
          }
          contentClass="px-7 py-6 pb-16 items-center"
        >
          <If
            when={liveDeepStreamText() || props.detail().deepArticle}
            else={
              <View class="w-full items-center justify-center py-12 px-4 gap-4">
                <SipPixelFriend kind="deep" />
                <Text class="text-[15px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                  整期深度精读长文
                </Text>
                <If
                  when={hasAiReady()}
                  else={
                    <View class="items-center gap-3 pt-1">
                      <Text class="text-[12px] text-[#8E8A84] text-center max-w-[260px]">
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
                      disabled={() => Boolean(mediaAiJob()) && !activeDeepJob()}
                      onPress={() => generateActiveDeepArticle(props.detail().episode.id, false)}
                    />
                    <If when={activeDeepJob()}>
                      {(job) => <AiStageProgressCard kind="deep" modelLabel={job().modelLabel} />}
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
                  <View class="gap-2.5 pb-5 border-b border-[#EFECE7] dark:border-[#232220]">
                    <View class="flex-row items-center justify-between gap-2">
                      <View class="flex-row items-center gap-1.5 flex-1 min-w-0 overflow-hidden">
                        <Text
                          class="text-[11.5px] font-semibold text-[#AF490C] dark:text-[#FFA45C]"
                          style={{ flexShrink: 0 }}
                        >
                          {isStreamingNow() ? "撰写中…" : "精读"}
                        </Text>
                        <Text class="text-[11px] text-[#C8C4BC]" style={{ flexShrink: 0 }}>
                          ·
                        </Text>
                        <Text class="flex-1 min-w-0 line-clamp-1 text-[11.5px] text-[#8E8A84]">
                          {estimateReadMeta(article(), isStreamingNow())}
                        </Text>
                      </View>
                      <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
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
                      class="text-[21px] leading-[31px] font-semibold tracking-tight text-[#181715] dark:text-[#F5F4F0]"
                      style={{ fontFamily: readFontFamily() }}
                    >
                      {zhTitle() || ep().title}
                    </Text>
                    <If when={Boolean(zhTitle())}>
                      <Text class="text-[12.5px] leading-snug text-[#8E8A84] dark:text-[#7F7B74]">
                        {ep().title}
                      </Text>
                    </If>
                    <View class="flex-row items-center gap-1.5">
                      <If when={lines().length>0}>
                        <SipButton testID="deep-read" size="xs" variant="secondary" icon={Volume2}
                          label={()=>resumeLine(ep().id,lines())?"继续朗读":"朗读"}
                          onPress={()=>{props.beforeReading();reading.set({id:ep().id,lines:lines()});}}/>
                      </If>
                      <Text class="flex-1 min-w-0 line-clamp-1 text-[11.5px] text-[#8E8A84]">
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
                      />
                    </View>
                  </If>

                  <TextView
                    onSelectionChange={e=>selectText("AI 精读",article(),e)}
                    markdown={citeTimes(cleanLeadingTitle(article()),props.detail())} onLinkPress={jumpToCue}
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
        </If>
      </If>

      {/* Tab 2.5: Inline Joka Xiaohongshu Multi-Card PPT Deck (zero modal overlay!) */}
      <If when={shownTab() === "cards"}>
        <MediaCardDeckPanel episodeId={() => props.detail().episode.id} />
      </If>

      {/* Tab 3: AI Guide */}
      <If when={shownTab() === "guide"}>
        <Scroll
          class={
            companionPrefs().readPaper === "paper"
              ? "flex-1 bg-[#FBF8F1] dark:bg-[#161513]"
              : "flex-1"
          }
          contentClass="px-7 py-6 pb-16 items-center"
        >
          <If
            when={liveGuideStreamText() || props.detail().guide}
            else={
              <View class="w-full items-center justify-center py-12 px-4 gap-4">
                <SipPixelFriend kind="guide" />
                <Text class="text-[15px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                  提炼核心观点与时间线
                </Text>
                <If
                  when={hasAiReady()}
                  else={
                    <View class="items-center gap-3 pt-1">
                      <Text class="text-[12px] text-[#8E8A84] text-center max-w-[260px]">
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
                      disabled={() => Boolean(mediaAiJob()) && !activeGuideJob()}
                      onPress={() => generateActiveGuide(props.detail().episode.id, false)}
                    />
                    <If when={activeGuideJob()}>
                      {(job) => <AiStageProgressCard kind="guide" modelLabel={job().modelLabel} />}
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
                  <View class="flex-row items-center justify-between gap-2 pb-3.5 border-b border-[#EFECE7] dark:border-[#232220]">
                    <View class="flex-row items-center gap-1.5 flex-1 min-w-0 overflow-hidden">
                      <Text
                        class="text-[12px] font-semibold text-[#AF490C] dark:text-[#FFA45C]"
                        style={{ flexShrink: 0 }}
                      >
                        {isStreamingGuide() ? "提炼中…" : "导读"}
                      </Text>
                      <Text class="text-[11px] text-[#C8C4BC]" style={{ flexShrink: 0 }}>
                        ·
                      </Text>
                      <Text class="flex-1 min-w-0 line-clamp-1 text-[11.5px] text-[#8E8A84]">
                        {estimateReadMeta(guide(), isStreamingGuide())}
                      </Text>
                    </View>
                    <View style={{ flexShrink: 0 }}>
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
                      />
                    </View>
                  </If>

                  <TextView
                    onSelectionChange={e=>selectText("AI 导读",guide(),e)}
                    markdown={citeTimes(guide(),props.detail())} onLinkPress={jumpToCue}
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
      </If>

      {/* Tab 4: AI Q&A (SubCast-style clean intro + real-time streaming answers) */}
      <If when={shownTab() === "chat"}>
        <View class="flex-1 flex-col overflow-hidden">
          <Scroll class="flex-1" contentClass="px-4 py-4 gap-3">
            <If
              when={props.detail().chat.length > 0 || Boolean(liveChatStream())}
              else={
                <If
                  when={hasAiReady()}
                  else={
                    <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#2A2825] bg-white dark:bg-[#1A1917] p-4 gap-3 items-start my-2">
                      <View class="gap-1">
                        <Text class="text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                          连接 AI 模型开始问答
                        </Text>
                        <Text class="text-[12px] text-[#75716B] dark:text-[#96928B] leading-[19px]">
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
                    onSelect={(prompt) => void askActiveEpisode(props.detail().episode.id, prompt)}
                  />
                </If>
              }
            >
              <Each of={props.detail().chat}>
                {(turn) => (
                  <View
                    class={
                      turn().role === "user"
                        ? "self-end rounded-2xl bg-[#181715] dark:bg-[#F5F4F2] px-3.5 py-2.5 max-w-[88%]"
                        : "self-start rounded-2xl bg-white dark:bg-[#1E1D1A] border border-[#ECEAE5] dark:border-[#2A2825] px-3.5 py-3 max-w-[96%] gap-1.5"
                    }
                  >
                    <TextView
                      onSelectionChange={e=>selectText(turn().role==="user"?"我的提问":"AI 回答",turn().content,e)}
                      markdown={turn().role==="user"?turn().content:citeTimes(turn().content,props.detail())} onLinkPress={jumpToCue}
                      selectable
                      styles={{
                        root: {
                          fontSize: companionPrefs().chatFontSize,
                          lineHeight: Math.round(
                            companionPrefs().chatFontSize * companionPrefs().chatLineHeight
                          ),
                          fontFamily: chatFontFamily(),
                          letterSpacing: companionPrefs().chatLetterSpacing,
                        },
                        paragraph: {
                          marginBottom: Math.round(
                            companionPrefs().chatFontSize * companionPrefs().chatParaSpacing
                          ),
                        },
                      }}
                      class={
                        turn().role === "user"
                          ? "text-[#FFFFFF] dark:text-[#1C1B18]"
                          : "text-[#23211E] dark:text-[#EAE6DD]"
                      }
                    />
                    <If when={turn().role === "assistant"}>
                      <View class="flex-row items-center justify-between pt-1.5 border-t border-[#F0EEEA] dark:border-[#2A2825]">
                        <Text class="text-[10px] font-mono text-[#8A867E]">
                          {turn().model || "AI"}
                        </Text>
                        <View
                          onPress={() => {
                            void Clipboard.write({ text: turn().content });
                            notify("已复制回答内容");
                          }}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="flex-row items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[#F4F3F0] active:opacity-75"
                        >
                          <Ico icon={Copy} size={10} class="text-[#8A867E]" />
                          <Text class="text-[10px] text-[#8A867E]">复制</Text>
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
                    <View class="flex-row items-center gap-2 rounded-2xl border border-[#ECEAE5] dark:border-[#2A2825] bg-white dark:bg-[#1E1D1A] px-3.5 py-3">
                      <SipSpinner size={14} color={SIP_ACCENT.mark} trackColor="rgba(233,111,26,0.2)" />
                      <Text class="text-[12px] text-[#55524C] dark:text-[#C5C0B6]">
                        AI 正在结合逐字稿思考…
                      </Text>
                    </View>
                  }
                >
                  <View class="self-start rounded-2xl bg-white dark:bg-[#1E1D1A] border border-[#ECEAE5] dark:border-[#2A2825] px-3.5 py-3 max-w-[96%]">
                    <TextView
                      onSelectionChange={e=>selectText("AI 回答",stream().text,e)}
                      markdown={citeTimes(stream().text,props.detail())} onLinkPress={jumpToCue}
                      streamingCaret={<AiStreamCaret />}
                      selectable
                      styles={{
                        root: {
                          fontSize: companionPrefs().chatFontSize,
                          lineHeight: Math.round(
                            companionPrefs().chatFontSize * companionPrefs().chatLineHeight
                          ),
                          fontFamily: chatFontFamily(),
                          letterSpacing: companionPrefs().chatLetterSpacing,
                        },
                        paragraph: {
                          marginBottom: Math.round(
                            companionPrefs().chatFontSize * companionPrefs().chatParaSpacing
                          ),
                        },
                      }}
                      class="text-[#23211E] dark:text-[#EAE6DD]"
                    />
                  </View>
                </If>
              )}
            </If>
          </Scroll>

          {/* SubCast-Style Composer: Input + Bottom Toolbar with Model Switcher + Quiet Prompt Menu */}
          <View class="px-3.5 py-2.5 border-t border-[#E7E5DF] dark:border-[#262420] bg-[#FAF9F7] dark:bg-[#151412] gap-2">
            <View class="rounded-xl border border-[#DDD9D0] dark:border-[#33312C] bg-white dark:bg-[#1C1B18] px-3 py-2">
              <Input
                value={questionInput()}
                placeholder="向这期节目提问…"
                onChange={(e) => questionInput.set(e.value)}
                onSubmit={() => {
                  const q = questionInput().trim();
                  if (!q || liveChatStream()) return;
                  questionInput.set("");
                  void askActiveEpisode(props.detail().episode.id, q);
                }}
                class="text-[13px] text-[#1C1B18] dark:text-[#F5F2EB]"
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
                  <View
                    onPress={() => {
                      const q = questionInput().trim();
                      if (q && !liveChatStream()) {
                        questionInput.set("");
                        void askActiveEpisode(props.detail().episode.id, q, true);
                      } else {
                        notify("输入新问题并点「新对话」可重置上下文");
                      }
                    }}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] bg-white dark:bg-[#1A1917] px-2 py-1 active:opacity-75"
                  >
                    <Text class="text-[11px] text-[#6E6B65] dark:text-[#9C978E]">新对话</Text>
                  </View>
                </If>
                <View
                  onPress={() => {
                    const q = questionInput().trim();
                    if (!q || liveChatStream()) return;
                    questionInput.set("");
                    void askActiveEpisode(props.detail().episode.id, q);
                  }}
                  role="button"
                  style={{ cursor: liveChatStream() ? "default" : "pointer" }}
                  class={
                    liveChatStream()
                      ? "rounded-lg bg-[#181715]/60 dark:bg-[#F5F4F2]/60 px-3 py-1.5 flex-row items-center gap-1"
                      : "rounded-lg bg-[#181715] dark:bg-[#F5F4F2] px-3 py-1.5 flex-row items-center gap-1 active:opacity-75"
                  }
                >
                  <If
                    when={Boolean(liveChatStream())}
                    else={
                      <Ico icon={Send} size={12} class="text-[#FFFFFF] dark:text-[#1C1B18]" />
                    }
                  >
                    <SipSpinner
                      size={12}
                      color="#FFFFFF"
                      trackColor="rgba(255,255,255,0.28)"
                    />
                  </If>
                  <Text class="text-[11px] font-medium text-[#FFFFFF] dark:text-[#1C1B18]">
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
