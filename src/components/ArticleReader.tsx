/**
 * [INPUT]: Popup 在根层显示菜单。SelectionBar 传递原始文章、上下文和选区起点。WordCard 提供选词与语境收藏。WalkView 提供漫步返回按钮。SIP_ACCENT 提供品牌橙。bilingual 提供段落双语合成，SocialVideoPlayer 提供行内视频播放，MediaLightbox 提供全屏图片与视频放大灯箱。depends on nsh primitives (AudioPlayer, Clipboard, openUrl, Overlay), TextView/Input from "nsh/base", appStore, fonts, textHighlights, Icons, MediaCardDeckPanel, SipPixelFriend, ReadingType
 * [OUTPUT]: 用收藏夹保存文章，非中文文章/动态与引用自动双语对照，支持行内视频播放与外链抓全文。 exports ArticleReader with Readwise-style header, persistent in-article TextView highlights, anchored selection pill, and 3-tab Inspector (AI 对话 | 卡片 | 摘录笔记)
 * [POS]: 信息流或正文加载时先显示骨架。加载结束仍未选文时显示阅读提示。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Popup, popupAnchor } from "./Popup";
import {
  AudioPlayer,
  type Bounds,
  Clipboard,
  computed,
  effect,
  Image,
  openUrl,
  Overlay,
  Scroll,
  signal,
  Text,
  untracked,
  View,
} from "nsh";
import { colorScheme } from "nsh";
import { SelectionBar,selectionAction } from "./SelectionTools";
import {articlePassage,prefs,tools,names,type Tool} from "../store/selection";
import { sentenceFor } from "./WordCard";
import { SIP_ACCENT } from "../utils/tokens";
import { Input, TextView } from "nsh/base";
import { sipApi } from "../api/client";
import type { AmbientConnection } from "../types";
import { xDeleteDialogTarget } from "../store/xBookmarks";
import {
  activeArticle,
  archiveAndAdvance,
  articleChat,
  articleChatBusy,
  articleChatStream,
  articleLoading,
  streamLoading,
  articleReadAloudTick,
  articleVersion,
  askActiveArticle,
  clearActiveArticleChat,
  companionPrefs,
  deleteHighlightById,
  escapeDismissTick,
  hasAiReady,
  highlights,
  INSPECTOR_DEFAULT_WIDTH,
  INSPECTOR_MIN_WIDTH,
  inspectorTab,
  inspectorVisible,
  inspectorWidth,
  lightboxActive,
  notify,
  openPosterForQuote,
  openSettingsPage,
  previewSession,
  resetTypographyScope,
  returnFromPreview,
  saveArticleMeta,
  saveHighlight,
  sidebarVisible,
  sipSettings,
  subscribeSmart,
  tryPromptSocialLogin,
  toggleArticleBookmark,
  toggleArticleRead,
  translatedTitles,
  unifiedSettings,
  updateCompanionPrefs,
  updateSipTypography,
} from "../store/appStore";
import { FONT_OPTIONS, resolveFontFamily } from "../utils/fonts";
import { formatDuration, formatRelativeTime } from "../utils/format";
import {
  type BilingualMode,
  bilingualToggleTick,
  extractTranslatableBlocks,
  isNonChineseText,
} from "../utils/bilingual";
import { parseSocialMeta, platformBadgeMeta, prepareSocialArticleView } from "../utils/socialMeta";
import { BilingualArticleBody } from "./BilingualArticleBody";
import { ReadingType } from "./ReadingType";
import { SocialAvatar } from "./SocialAvatar";
import { SIP_BACKDROP, SIP_LAYOUT } from "../utils/tokens";
import {
  applyHighlightsToDocument,
  HIGHLIGHT_PALETTE,
  parseHighlightColor,
  stripHighlightColorTag,
} from "../utils/textHighlights";
import { AiChatEmptyIntro, AiQuickPromptMenu, AiStreamCaret } from "./AiChatEmptyIntro";
import { ChatModelPicker } from "./ChatModelPicker";
import {
  Archive,
  Bookmark,
  CheckCircle2,
  Circle,
  Copy,
  Download,
  Ellipsis,
  ExternalLink,
  Feather,
  FolderSync,
  Headphones,
  Highlighter,
  Ico,
  ImageIcon,
  Languages,
  Layers,
  Link2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Send,
  Square,
  Subtitles,
  Tag,
  Trash2,
  Volume2,
  X,
} from "./Icons";
import { MediaCardDeckPanel } from "./MediaCardDeckPanel";
import { MediaLightbox } from "./MediaLightbox";
import { SocialVideoPlayer } from "./SocialVideoPlayer";
import { SipPixelFriend } from "./SipPixelFriend";
import { SipArticleSkeleton, SipLiveEq, SipSpinner } from "./SipArt";
import { SipButton } from "./SipButton";
import { Splitter } from "./Splitter";
import { isFromWalk, WalkReturn } from "./WalkView";

const articleContextMenu = () => [
  ...tools.filter(id=>id!=="read"&&prefs[id].enabled()).map(id=>({id,label:names[id]})),
];

export function ArticleReader() {
  const typoOpenAnchor = popupAnchor();
  const typoOpen = signal(false);
  const moreOpenAnchor = popupAnchor();
  const moreOpen = signal(false);
  const inspectorAaOpenAnchor = popupAnchor();
  const inspectorAaOpen = signal(false);
  const noteComposerOpen = signal(false);
  const aiQuestion = signal("");
  const quoteInput = signal("");
  const noteInput = signal("");
  // Qiaomu-Reader / Apple Books anchored text-selection floating pill state
  const selectedText = signal("");
  let wordStart: number | undefined;
  const selectionAnchor = signal<Bounds | null>(null);
  const selectionNoteOpen = signal(false);
  const savingSelection = signal(false);
  const docNoteDraft = signal("");
  const savingDocNote = signal(false);
  const labelInput = signal("");
  const mediaBridgeBusy = signal(false);
  const previewSubBusy = signal(false);
  const bilingualMode = signal<BilingualMode>("bilingual");
  const bilingualMap = signal<Record<string, string>>({});
  const bilingualBusy = signal(false);
  const quotedZhMap = signal<Record<string, string>>({});
  const expandedLinkUrl = signal<string | null>(null);
  const expandedLinkHtml = signal<string>("");
  const fetchingLinkUrl = signal<string | null>(null);
  let bilingualReqId = 0;

  async function openInMediaBridge(url: string) {
    if (!url || mediaBridgeBusy()) return;
    mediaBridgeBusy.set(true);
    try {
      await subscribeSmart(url, "media");
    } catch (e) {
      notify(`无法在音视频页打开：${String(e)}`, "error");
    } finally {
      mediaBridgeBusy.set(false);
    }
  }

  async function subscribeFromPreview(retried = false) {
    const sess = previewSession();
    if (!sess || !sess.url || previewSubBusy()) return;
    previewSubBusy.set(true);
    try {
      await subscribeSmart(sess.url, sess.kind === "social" ? "social" : "rss", undefined, true);
    } catch (e) {
      if (
        await tryPromptSocialLogin(e, {
          url: sess.url,
          label: sess.title || sess.url,
          retried,
          onRetry: () => subscribeFromPreview(true),
        })
      ) {
        return;
      }
      notify(`订阅失败：${String(e)}`, "error");
    } finally {
      previewSubBusy.set(false);
    }
  }
  const archivingOffline = signal(false);
  const enrichingXLink = signal(false);
  const offlineArchiveUrl = signal<string | null>(null);
  const ambientConnections = signal<AmbientConnection[]>([]);
  const expandedQuoteId = signal<string | null>(null);
  const lightboxImages = signal<string[]>([]);
  const lightboxIndex = signal(0);
  function openLightbox(urls: string[], idx: number) {
    if (!urls || urls.length === 0) return;
    lightboxImages.set(urls);
    lightboxIndex.set(Math.max(0, Math.min(urls.length - 1, idx)));
    lightboxActive.set(true);
  }
  let pillHovered = false;
  let dismissTimer: ReturnType<typeof setTimeout> | null = null;

  const audioWantPlaying = signal(false);
  const audioBuffering = signal(false);
  const audioTime = signal(0);
  const audioDur = signal(0);
  const readProgress = signal(0);
  const ttsLoading = signal(false);
  const ttsPlaying = signal(false);
  let player: AudioPlayer | null = null;
  let ttsPlayer: AudioPlayer | null = null;
  let loadedAudioUrl = "";
  let audioAnchorSec = 0;
  let audioReqId = 0;
  let lastReadAloudTick = articleReadAloudTick();
  let lastBilingualTick = bilingualToggleTick();
  let lastEscTick = escapeDismissTick();

  effect(() => {
    const t = escapeDismissTick();
    if (t !== lastEscTick) {
      lastEscTick = t;
      typoOpen.set(false);
      moreOpen.set(false);
      inspectorAaOpen.set(false);
      if (lightboxImages().length > 0) {
        lightboxImages.set([]);
        lightboxIndex.set(0);
        lightboxActive.set(false);
      }
      if (selectedText()) dismissSelection();
    }
  });

  const audioLoadingState = computed(() => audioWantPlaying() && audioBuffering());
  const audioActuallyPlaying = computed(() => audioWantPlaying() && !audioBuffering());

  effect(() => {
    const tick = articleReadAloudTick();
    if (tick !== lastReadAloudTick) {
      lastReadAloudTick = tick;
      void toggleReadAloud();
    }
  });

  effect(() => {
    const tick = bilingualToggleTick();
    if (tick !== lastBilingualTick) {
      lastBilingualTick = tick;
      if (!isForeignBody()) return;
      bilingualMode.update((m) => (m === "bilingual" ? "zh" : m === "zh" ? "orig" : "bilingual"));
    }
  });

  function stopTts() {
    if (ttsPlayer) {
      try {
        ttsPlayer.pause();
        ttsPlayer.dispose();
      } catch {
        // ignore
      }
      ttsPlayer = null;
    }
    ttsPlaying.set(false);
  }

  let lastResetArticleId: string | null = null;
  effect(() => {
    const art = activeArticle();
    const nextId = art?.id ?? null;
    if (nextId === lastResetArticleId) return;
    lastResetArticleId = nextId;
    readProgress.set(0);
    selectedText.set("");
    selectionAnchor.set(null);
    selectionNoteOpen.set(false);
    savingSelection.set(false);
    docNoteDraft.set(art?.docNote ?? "");
    labelInput.set("");
    offlineArchiveUrl.set(null);
    ambientConnections.set([]);
    expandedQuoteId.set(null);
    lightboxImages.set([]);
    lightboxIndex.set(0);
    lightboxActive.set(false);
    bilingualReqId++;
    bilingualMap.set({});
    bilingualBusy.set(false);
    quotedZhMap.set({});
    expandedLinkUrl.set(null);
    expandedLinkHtml.set("");
    fetchingLinkUrl.set(null);
    const s = untracked(() => sipSettings());
    const defMode = s.bilingualDefaultMode ?? (s.autoBilingual === false ? "orig" : "bilingual");
    bilingualMode.set(defMode);
    if (art?.id) {
      const targetId = art.id;
      void sipApi
        .getArticleArchiveStatus(targetId)
        .then((st) => {
          if (activeArticle()?.id === targetId && st.archived && st.archiveUrl) {
            offlineArchiveUrl.set(st.archiveUrl);
          }
        })
        .catch(() => {});
      void sipApi
        .getAmbientConnections({ articleId: targetId, limit: 5 })
        .then((res) => {
          if (activeArticle()?.id === targetId) {
            ambientConnections.set(res.connections ?? []);
          }
        })
        .catch(() => {});
    }
    stopTts();
    const url = art?.audioUrl ?? "";
    if (url !== loadedAudioUrl) {
      if (player) {
        player.pause();
        player.dispose();
        player = null;
      }
      loadedAudioUrl = url;
      audioReqId++;
      audioWantPlaying.set(false);
      audioBuffering.set(false);
      audioTime.set(0);
      audioDur.set(0);
    }
  });

  async function toggleReadAloud() {
    if (ttsPlaying()) {
      stopTts();
      return;
    }
    const art = activeArticle();
    if (!art || ttsLoading()) return;
    const raw =
      articleVersion() === "rewrite" && art.rewriteBody
        ? art.rewriteBody
        : articleVersion() === "translation" && art.translationMd
          ? art.translationMd
          : isSocialArticle()
            ? socialPrepared()?.plainBody || art.summary
            : art.contentHtml || art.summary;
    const prefix = isSocialArticle()
      ? (socialPrepared()?.hasDistinctHeadline ? `${displayTitle()}。` : "")
      : `${displayTitle()}。`;
    const plain = `${prefix}${raw.replace(/<[^>]+>/g, " ").replace(/[#*_>`]/g, " ").replace(/\s+/g, " ").trim()}`.slice(
      0,
      900
    );
    if (!plain) return;
    ttsLoading.set(true);
    try {
      const sub = (unifiedSettings()?.subcast ?? {}) as Record<string, unknown>;
      const engine =
        (typeof sub.ttsEngine === "string" && sub.ttsEngine && sub.ttsEngine !== "system"
          ? sub.ttsEngine
          : "edge");
      const voice = typeof sub.ttsVoice === "string" ? sub.ttsVoice : undefined;
      const rate = typeof sub.ttsRate === "number" ? sub.ttsRate : 1.0;
      const res = await sipApi.ttsPreview({ engine, voice, rate, text: plain });
      stopTts();
      const fileUrl = res.path.startsWith("file://") ? res.path : `file://${res.path}`;
      ttsPlayer = new AudioPlayer(fileUrl, { rate: 1 });
      ttsPlayer.on("end", () => ttsPlaying.set(false));
      ttsPlayer.on("error", () => ttsPlaying.set(false));
      await ttsPlayer.play();
      ttsPlaying.set(true);
    } catch (e) {
      notify(`朗读启动失败：${String(e)}`, "error");
    } finally {
      ttsLoading.set(false);
    }
  }

  function toggleInlineAudio(url: string) {
    if (!player) {
      player = new AudioPlayer(url);
      player.on("load", (l) => {
        if (Number.isFinite(l.duration) && l.duration > 0) audioDur.set(l.duration);
      });
      player.on("buffer", (b) => {
        if (audioWantPlaying()) audioBuffering.set(b.buffering);
      });
      player.on("progress", (p) => {
        const prev = audioTime();
        audioTime.set(p.currentTime);
        if (Number.isFinite(p.duration) && p.duration > 0) audioDur.set(p.duration);
        if (
          audioWantPlaying() &&
          (Math.abs(p.currentTime - audioAnchorSec) >= 0.04 ||
            p.currentTime > prev + 0.01 ||
            player?.state === "playing")
        ) {
          audioBuffering.set(false);
        }
      });
      player.on("end", () => {
        audioWantPlaying.set(false);
        audioBuffering.set(false);
      });
      player.on("error", (err) => {
        audioWantPlaying.set(false);
        audioBuffering.set(false);
        notify(`音频播放失败：${err.message ?? err.code}`, "error");
      });
    }
    if (audioWantPlaying()) {
      audioReqId++;
      player.pause();
      audioWantPlaying.set(false);
      audioBuffering.set(false);
    } else {
      const req = ++audioReqId;
      audioAnchorSec = audioTime();
      audioWantPlaying.set(true);
      audioBuffering.set(true);
      void player
        .play()
        .then(() => {
          if (req !== audioReqId || !audioWantPlaying()) return;
          if (player?.state === "playing" && audioTime() > audioAnchorSec + 0.02) {
            audioBuffering.set(false);
          }
        })
        .catch(() => {
          if (req === audioReqId) {
            audioWantPlaying.set(false);
            audioBuffering.set(false);
          }
        });
    }
  }

  const displayTitle = computed(() => {
    const art = activeArticle();
    if (!art) return "";
    if (articleVersion() === "rewrite" && art.rewriteTitle) return art.rewriteTitle;
    return art.titleZh || translatedTitles()[art.id] || art.title;
  });

  // Progressive disclosure: only show version switcher when >= 2 real versions exist
  const hasMultipleVersions = computed(() => {
    const art = activeArticle();
    if (!art) return false;
    return Boolean(art.rewriteBody) || Boolean(art.translationMd);
  });

  const activeFontFamily = computed(() => resolveFontFamily(sipSettings().fontFamily));

  const articleHighlights = computed(() => {
    const art = activeArticle();
    if (!art) return [];
    return highlights().filter((h) => h.sourceId === art.id);
  });

  const socialMeta = computed(() => parseSocialMeta(activeArticle()?.socialMetaJson));
  const isSocialArticle = computed(
    () => activeArticle()?.origin === "social" || Boolean(socialMeta())
  );
  const socialPrepared = computed(() => {
    const art = activeArticle();
    if (!art || !isSocialArticle()) return null;
    const resolvedTitle = art.titleZh || translatedTitles()[art.id] || art.title;
    return prepareSocialArticleView(art, socialMeta(), resolvedTitle);
  });

  const rawOriginalHtml = computed(() => {
    const art = activeArticle();
    if (!art) return "";
    if (isSocialArticle() && socialPrepared()) {
      return socialPrepared()!.bodyForTextView;
    }
    return (
      art.contentHtml ||
      `<p>${art.summary || "暂无正文内容，可在右上角「⋯」打开原文。"}</p>`
    );
  });

  const isForeignBody = computed(() => {
    const art = activeArticle();
    if (!art) return false;
    if (articleVersion() !== "original") return false;
    if (art.translationMd) return false;
    const { translatableTexts } = extractTranslatableBlocks(rawOriginalHtml());
    const qText = socialMeta()?.quoted?.text ?? "";
    return translatableTexts.length > 0 || (qText.length > 0 && isNonChineseText(qText));
  });

  function runBilingualTranslation(force: boolean) {
    const art = activeArticle();
    if (!art || !isForeignBody()) return;
    const rawHtml = rawOriginalHtml();
    const { translatableTexts } = extractTranslatableBlocks(rawHtml);
    const existing = force ? {} : bilingualMap();
    const qText = socialMeta()?.quoted?.text?.trim() ?? "";
    const existingQuoted = force ? {} : quotedZhMap();
    const missing: string[] = [];
    for (const t of translatableTexts) {
      if (!existing[t] && !missing.includes(t)) missing.push(t);
    }
    const needQuote = qText.length >= 4 && isNonChineseText(qText) && !existingQuoted[qText];
    if (needQuote && !missing.includes(qText)) {
      missing.push(qText);
    }
    if (missing.length === 0) return;

    const req = ++bilingualReqId;
    const targetId = art.id;
    bilingualBusy.set(true);
    void sipApi
      .translateBilingualParagraphs(missing, {
        force,
        title: displayTitle(),
        author: socialMeta()?.author || art.sourceName,
      })
      .then((res) => {
        if (req !== bilingualReqId || activeArticle()?.id !== targetId) return;
        const trs = res?.translations ?? [];
        const nextMap: Record<string, string> = {};
        let nextQ: string | null = null;
        missing.forEach((orig, idx) => {
          const zh = trs[idx]?.trim();
          if (zh) {
            nextMap[orig] = zh;
            if (needQuote && orig === qText) nextQ = zh;
          }
        });
        if (Object.keys(nextMap).length > 0) {
          bilingualMap.update((prev) => ({ ...prev, ...nextMap }));
        }
        if (nextQ) {
          quotedZhMap.update((prev) => ({ ...prev, [qText]: nextQ! }));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (req === bilingualReqId) bilingualBusy.set(false);
      });
  }

  effect(() => {
    const art = activeArticle();
    if (!art) return;
    const mode = bilingualMode();
    if (mode === "orig" || !isForeignBody()) return;
    runBilingualTranslation(false);
  });

  // Reactive TextViewDocument with persistent colored in-article highlights injected
  const highlightedDoc = computed(() => {
    const art = activeArticle();
    if (!art) return null;
    const ver = articleVersion();
    let baseDoc;
    if (ver === "rewrite" && art.rewriteBody) {
      baseDoc = TextView.parse(art.rewriteBody);
    } else if (ver === "translation" && art.translationMd) {
      const raw = art.translationMd;
      baseDoc = /<[a-z][\s\S]*>/i.test(raw) ? TextView.parseHtml(raw) : TextView.parse(raw);
    } else if (isSocialArticle() && socialPrepared()) {
      const raw = socialPrepared()!.bodyForTextView;
      baseDoc = /<[a-z][\s\S]*>/i.test(raw) ? TextView.parseHtml(raw) : TextView.parse(raw);
    } else {
      const raw = rawOriginalHtml();
      baseDoc =
        art.origin !== "obsidian" && /<[a-z][\s\S]*>/i.test(raw)
          ? TextView.parseHtml(raw)
          : TextView.parse(raw);
    }
    return applyHighlightsToDocument(baseDoc, articleHighlights());
  });

  function copyCurrentMarkdown() {
    const art = activeArticle();
    if (!art) return;
    const body =
      articleVersion() === "rewrite" && art.rewriteBody
        ? art.rewriteBody
        : articleVersion() === "translation" && art.translationMd
          ? art.translationMd
          : art.contentHtml || art.summary;
    const text = `# ${displayTitle()}\n\n来源：${art.sourceName}\n原文：${art.link}\n\n${body}`;
    void Clipboard.write({ text });
    notify("已复制文章 Markdown 到剪贴板");
  }

  async function submitAiQuestion(preset?: string) {
    const q = (preset ?? aiQuestion()).trim();
    if (!q || articleChatBusy()) return;
    if (!preset) aiQuestion.set("");
    await askActiveArticle(q);
  }

  async function handleSaveArticleHighlight() {
    const art = activeArticle();
    const q = quoteInput().trim();
    if (!art || !q) {
      notify("请先粘贴或输入要摘录的金句段落");
      return;
    }
    const rawBody = art.contentHtml || art.summary || "";
    const pos = Math.max(0, rawBody.indexOf(q));
    const created = await saveHighlight({
      sourceKind: art.origin === "obsidian" ? "obsidian" : "article",
      sourceId: art.id,
      sourceTitle: displayTitle(),
      sourceAuthor: art.sourceName,
      sourceUrl: art.link,
      quoteOrig: q,
      note: noteInput().trim(),
      color: "amber",
      positionOrder: pos,
    });
    if (created) {
      quoteInput.set("");
      noteInput.set("");
      noteComposerOpen.set(false);
    }
  }

  function VersionChip(props: { id: "rewrite" | "translation" | "original"; label: string }) {
    const active = () => articleVersion() === props.id;
    return (
      <View
        onPress={() => articleVersion.set(props.id)}
        role="button"
        class={
          active()
            ? "rounded-md bg-white dark:bg-[#272623] px-2.5 py-1 border border-[#E6E4DF] dark:border-[#363430]"
            : "rounded-md border border-transparent px-2.5 py-1 hover:bg-[#ECEAE5]/70 dark:hover:bg-[#232220]"
        }
      >
        <Text
          class={
            active()
              ? "text-[12px] font-medium text-[#181715] dark:text-[#F5F4F0]"
              : "text-[12px] text-[#75716B] dark:text-[#96928B]"
          }
        >
          {props.label}
        </Text>
      </View>
    );
  }

  function InspectorTabBtn(props: { id: "ai" | "cards" | "notes"; label: string; icon: string }) {
    const active = () => inspectorTab() === props.id;
    return (
      <View
        onPress={() => inspectorTab.set(props.id)}
        role="button"
        style={{ cursor: "pointer", flexShrink: 0 }}
        class={
          active()
            ? "flex-row items-center gap-1 rounded-md bg-white dark:bg-[#232220] border border-[#E6E4DF] dark:border-[#32302C] px-2 py-1"
            : "flex-row items-center gap-1 rounded-md border border-transparent px-2 py-1 hover:bg-[#ECEAE5]/70 dark:hover:bg-[#1E1D1B]"
        }
      >
        <Ico
          icon={props.icon}
          size={12}
          class={
            active()
              ? SIP_ACCENT.text
              : "text-[#75716B] dark:text-[#96928B]"
          }
        />
        <Text
          class={
            active()
              ? "text-[11.5px] font-medium text-[#181715] dark:text-[#F5F4F0]"
              : "text-[11.5px] font-medium text-[#75716B] dark:text-[#96928B]"
          }
        >
          {props.label}
        </Text>
      </View>
    );
  }

  function cancelDismissTimer() {
    if (dismissTimer) {
      clearTimeout(dismissTimer);
      dismissTimer = null;
    }
  }

  function dismissSelection() {
    cancelDismissTimer();
    pillHovered = false;
    selectedText.set("");
    selectionAnchor.set(null);
    selectionNoteOpen.set(false);
    savingSelection.set(false);
  }

  function passage(){
    const doc=highlightedDoc(),value=selectedText();
    const sentence=doc?sentenceFor(TextView.plainText(doc),value,wordStart):value;
    return articlePassage(activeArticle()!,displayTitle(),value,sentence,wordStart,articleVersion());
  }

  function askSelectedText() {
    cancelDismissTimer();
    const quote = selectedText().trim();
    if (!quote) return;
    dismissSelection();
    inspectorVisible.set(true);
    inspectorTab.set("ai");
    void submitAiQuestion(`请帮我深入解读并延伸这段原文：\n「${quote.slice(0, 600)}」`);
  }

  function handleSelectionChange(e: { text: string; start?: number | null; dragging: boolean; pageBounds?: Bounds | null }) {
    if (e.dragging) return;
    const clean = e.text.trim();
    if (clean) {
      cancelDismissTimer();
      wordStart = e.start == null ? undefined : e.start + e.text.indexOf(clean);
      selectedText.set(clean);
      selectionAnchor.set(e.pageBounds ?? null);
    } else if (!pillHovered && !selectionNoteOpen() && !savingSelection()) {
      // Delay clearing so clicking a button inside <Overlay> never races with TextView losing focus on mouseDown
      cancelDismissTimer();
      dismissTimer = setTimeout(() => {
        if (!pillHovered && !selectionNoteOpen() && !savingSelection()) {
          dismissSelection();
        }
      }, 260);
    }
  }

  function handleTextContextMenu(e: { id: string }) {
    if(!activeArticle()||!selectedText()||!tools.includes(e.id as Tool))return;
    if(e.id==="note"){selectionNoteOpen.set(true);return;}
    selectionAction(e.id as Tool,{passage,close:dismissSelection,ask:askSelectedText});
  }

  const editorialTextStyles = () => {
    const fs = sipSettings().fontSize;
    const lh = Math.round(fs * sipSettings().lineHeight);
    const ff = activeFontFamily();
    const cp = companionPrefs();
    return {
      root: {
        fontSize: fs,
        lineHeight: lh,
        fontFamily: ff,
        letterSpacing: cp.articleLetterSpacing,
      },
      paragraph: {
        marginBottom: Math.round(fs * cp.articleParaSpacing),
      },
      heading: {
        fontFamily: ff,
        color: "#181715",
        marginTop: Math.round(fs * 1.45),
        marginBottom: Math.round(fs * 0.55),
      },
      heading1: {
        fontSize: Math.round(fs * 1.38),
        lineHeight: Math.round(fs * 1.85),
      },
      heading2: {
        fontSize: Math.round(fs * 1.22),
        lineHeight: Math.round(fs * 1.65),
      },
      heading3: {
        fontSize: Math.round(fs * 1.1),
        lineHeight: Math.round(fs * 1.5),
      },
      blockquote: (() => {
        const dark = colorScheme() === "dark";
        return {
          borderWidth: 0,
          backgroundColor: dark ? "#1C1B18" : "#F7F5F0",
          color: dark ? "#D5D0C6" : "#433F3A",
          paddingLeft: 16,
          paddingRight: 16,
          paddingTop: 12,
          paddingBottom: 12,
          borderRadius: 12,
          marginTop: 12,
          marginBottom: 16,
        };
      })(),
      link: {
        color: SIP_ACCENT.link(colorScheme()),
      },
      highlight: {
        backgroundColor: "#FEF08A",
        color: "#181715",
        borderRadius: 3,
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
        marginTop: 12,
        marginBottom: 16,
      },
      image: {
        borderRadius: 10,
        marginTop: 14,
        marginBottom: 14,
      },
      rule: {
        borderTopColor: "#ECEAE5",
        marginTop: 22,
        marginBottom: 22,
      },
    };
  };

  return (
    <View class="flex-1 min-w-0 bg-white dark:bg-[#111110] flex-row overflow-hidden relative">
      {/* LEFT COLUMN: Article Header (strictly scoped to Article!) + Progress Hairline + Reading Canvas */}
      <View class="flex-1 min-w-0 flex-col relative overflow-hidden bg-white dark:bg-[#111110]">
        {/* Unified 48px Article Header with 28px baseline-locked controls */}
        <View
          desktop={{ windowDrag: true }}
          class="flex-row items-center justify-between gap-2 pr-4 border-b border-black/[0.06] dark:border-white/[0.07] bg-white dark:bg-[#111110]"
          style={{
            height: SIP_LAYOUT.TOP_BAR_H,
            paddingLeft: isFromWalk() && !sidebarVisible() ? SIP_LAYOUT.TRAFFIC_LIGHT_SAFE_LEFT : 16,
          }}
        >
        <View class="flex-row items-center gap-2 min-w-0">
          <View
            onPress={() => sidebarVisible.update((v) => !v)}
            role="button"
            style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H, flexShrink: 0 }}
            class="items-center justify-center rounded-md hover:bg-[#F4F3F0] dark:hover:bg-[#1E1D1B] active:opacity-75"
          >
            <Ico
              icon={sidebarVisible() ? PanelLeftClose : PanelLeftOpen}
              size={15}
              class="text-[#75716B] dark:text-[#96928B]"
            />
          </View>

          <If when={isFromWalk()}>
            <WalkReturn />
          </If>

          {/* Conditional Version Switcher: only rendered when >= 2 versions actually exist */}
          <If when={hasMultipleVersions()}>
            <View class="flex-row items-center gap-0.5 rounded-lg bg-[#F4F3F0] dark:bg-[#1C1B19] p-0.5">
              <If when={Boolean(activeArticle()?.rewriteBody)}>
                <VersionChip id="rewrite" label="乔木改写" />
              </If>
              <If when={Boolean(activeArticle()?.translationMd)}>
                <VersionChip id="translation" label="中文翻译" />
              </If>
              <VersionChip id="original" label="原文" />
            </View>
          </If>

          {/* Automatic Bilingual Comparison Bar for Foreign Content (Shortcut: T) */}
          <If when={isForeignBody()}>
            <View
              testID="article-bilingual-bar"
              class="flex-row items-center gap-0.5 rounded-lg bg-[#F4F3F0] dark:bg-[#1C1B19] p-0.5"
            >
              {(["bilingual", "zh", "orig"] as BilingualMode[]).map((mode) => {
                const active = () => bilingualMode() === mode;
                const label = mode === "bilingual" ? "双语" : mode === "zh" ? "中文" : "原文";
                return (
                  <View
                    testID={`bilingual-mode-${mode}`}
                    onPress={() => bilingualMode.set(mode)}
                    role="button"
                    style={{ cursor: "pointer", height: 24 }}
                    class={
                      active()
                        ? "flex-row items-center gap-1 rounded-md bg-white dark:bg-[#2B2926] border border-[#E5E3DD] dark:border-[#393631] px-2"
                        : "flex-row items-center gap-1 rounded-md border border-transparent px-2 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:opacity-75"
                    }
                  >
                    <If when={mode === "bilingual" && bilingualBusy()}>
                      <SipSpinner size={10} color={SIP_ACCENT.mark} trackColor="rgba(233,111,26,0.2)" />
                    </If>
                    <Text
                      class={
                        active()
                          ? "text-[11.5px] font-medium text-[#181715] dark:text-[#F5F4F0]"
                          : "text-[11.5px] text-[#7A7670] dark:text-[#96928B]"
                      }
                    >
                      {label}
                    </Text>
                  </View>
                );
              })}
              <View
                testID="bilingual-retranslate-btn"
                onPress={() => {
                  if (bilingualBusy()) return;
                  if (bilingualMode() === "orig") bilingualMode.set("bilingual");
                  runBilingualTranslation(true);
                }}
                role="button"
                style={{ cursor: bilingualBusy() ? "default" : "pointer", height: 24, width: 24 }}
                class="items-center justify-center rounded-md hover:bg-black/[0.05] dark:hover:bg-white/[0.07] active:opacity-75"
              >
                <Ico icon={RefreshCw} size={11} class="text-[#7A7670] dark:text-[#96928B]" />
              </View>
            </View>
          </If>
        </View>

        <If when={activeArticle()}>
          {(art) => (
            <View class="flex-row items-center gap-1">
              {/* Control 0: One-Click Article Read-Aloud (TTS with live waveform) */}
              <View
                onPress={() => void toggleReadAloud()}
                role="button"
                style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H }}
                class={
                  ttsPlaying() || ttsLoading()
                    ? "flex-row items-center gap-1.5 rounded-md bg-[#FFF3E6] dark:bg-[#322315] border border-[#F7D5AF] dark:border-[#653916] px-2.5 active:opacity-80"
                    : "flex-row items-center gap-1.5 rounded-md border border-transparent px-2.5 hover:bg-[#F4F3F0] dark:hover:bg-[#1E1D1B] active:opacity-75"
                }
              >
                <If
                  when={ttsLoading()}
                  else={
                    <If
                      when={ttsPlaying()}
                      else={
                        <Ico
                          icon={Volume2}
                          size={14}
                          class="text-[#6B6761] dark:text-[#9E9A93]"
                        />
                      }
                    >
                      <SipLiveEq playing={ttsPlaying} />
                    </If>
                  }
                >
                  <SipSpinner size={13} color={SIP_ACCENT.mark} trackColor="rgba(233,111,26,0.2)" />
                </If>
                <Text
                  class={
                    ttsPlaying() || ttsLoading()
                      ? "text-[11.5px] font-medium text-[#AF490C] dark:text-[#FFA45C]"
                      : "text-[11.5px] text-[#6B6761] dark:text-[#9E9A93]"
                  }
                >
                  {ttsLoading() ? "合成中…" : ttsPlaying() ? "停止朗读" : "朗读"}
                </Text>
              </View>

              {/* Control 1: Typography Aa Popover */}
              <View ref={typoOpenAnchor.ref}
                onPress={() => {
                  moreOpen.set(false);
                  typoOpen.update((v) => !v);
                }}
                role="button"
                style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H }}
                class={
                  typoOpen()
                    ? "items-center justify-center rounded-md bg-[#F2F1EE] dark:bg-[#252421] px-2"
                    : "items-center justify-center rounded-md px-2 hover:bg-[#F4F3F0] dark:hover:bg-[#1E1D1B] active:opacity-75"
                }
              >
                <Text class="text-[12px] font-semibold text-[#6B6761] dark:text-[#9E9A93]">Aa</Text>
              </View>

              {/* Control 2: Bookmark */}
              <View
                onPress={() => void toggleArticleBookmark(art())}
                role="button"
                style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
                class="items-center justify-center rounded-md hover:bg-[#F4F3F0] dark:hover:bg-[#1E1D1B] active:opacity-75"
              >
                <Ico
                  icon={Bookmark}
                  size={15}
                  class={
                    art().isBookmarked
                      ? SIP_ACCENT.text
                      : "text-[#6B6761] dark:text-[#9E9A93]"
                  }
                />
              </View>

              {/* X Bookmark Dedicated Quick Delete / Unbookmark Button */}
              <If when={art().origin === "x_bookmark"}>
                <View
                  testID="x-bookmark-delete-btn"
                  onPress={() => xDeleteDialogTarget.set(art())}
                  role="button"
                  style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
                  class="items-center justify-center rounded-md hover:bg-[#F4F3F0] dark:hover:bg-[#1E1D1B] active:opacity-75"
                >
                  <Ico icon={Trash2} size={14} class="text-[#6B6761] dark:text-[#9E9A93]" />
                </View>
              </If>

              {/* Control 3: Overflow More Menu (Archive / Read / Copy / Open URL) */}
              <View ref={moreOpenAnchor.ref}
                onPress={() => {
                  typoOpen.set(false);
                  moreOpen.update((v) => !v);
                }}
                role="button"
                style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
                class={
                  moreOpen()
                    ? "items-center justify-center rounded-md bg-[#F2F1EE] dark:bg-[#252421]"
                    : "items-center justify-center rounded-md hover:bg-[#F4F3F0] dark:hover:bg-[#1E1D1B] active:opacity-75"
                }
              >
                <Ico icon={Ellipsis} size={15} class="text-[#6B6761] dark:text-[#9E9A93]" />
              </View>

              {/* Control 4: Expand Right AI Assistant (shown ONLY when right column is collapsed; close button lives inside right column!) */}
              <If when={!inspectorVisible()}>
                <View
                  onPress={() => inspectorVisible.set(true)}
                  role="button"
                  style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H }}
                  class="flex-row items-center gap-1.5 rounded-md border border-[#E6E4DF] dark:border-[#32302C] hover:bg-[#F4F3F0] dark:hover:bg-[#1E1D1B] active:opacity-75 px-2.5 ml-0.5"
                >
                  <Ico
                    icon={PanelRightOpen}
                    size={13}
                    class="text-[#6B6761] dark:text-[#9E9A93]"
                  />
                  <Text class="text-[12px] font-medium text-[#55524C] dark:text-[#B5B1AA]">
                    AI 助手
                  </Text>
                </View>
              </If>
            </View>
          )}
        </If>
      </View>

      {/* Floating Article Typography Card Popover (Native Popover Vibrancy) */}
      <If when={typoOpen()}>
        <Popup anchor={typoOpenAnchor} close={()=>typoOpen.set(false)}>
          <ReadingType title="文章阅读排版" hint="仅作用于正文"
            type={sipSettings} spacing={companionPrefs} onType={updateSipTypography}
            onSpacing={updateCompanionPrefs}
            bilingual={() => ({
              bilingualOrder: sipSettings().bilingualOrder ?? "orig-first",
              bilingualStyle: sipSettings().bilingualStyle ?? "subtle",
            })}
            onBilingual={(patch) => void updateSipTypography(patch)}
            reset={() => void resetTypographyScope("article")} />
        </Popup>
      </If>

      {/* Self-Evident Overflow Actions Menu */}
      <If when={moreOpen() && Boolean(activeArticle())}>
        <Popup anchor={moreOpenAnchor} close={()=>moreOpen.set(false)}>
          <View
            class="rounded-xl border border-black/[0.08] dark:border-white/[0.10] bg-white dark:bg-[#1C1B18] p-1.5 gap-0.5 shadow-lg"
            style={{ width: 224 }}
          >
            <View
              onPress={() => {
                moreOpen.set(false);
                void archiveAndAdvance();
              }}
              role="button"
              class="flex-row items-center justify-between rounded-lg px-2.5 py-2 active:bg-[#F2EFE8] dark:active:bg-[#25231F]"
            >
              <View class="flex-row items-center gap-2">
                <Ico icon={Archive} size={13} class="text-[#6E6B65]" />
                <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">归档并读下一篇</Text>
              </View>
              <Text class="text-[10px] font-mono text-[#8A867E]">E</Text>
            </View>
            <View
              onPress={() => {
                moreOpen.set(false);
                const art = activeArticle();
                if (art) void toggleArticleRead(art);
              }}
              role="button"
              class="flex-row items-center gap-2 rounded-lg px-2.5 py-2 active:bg-[#F2EFE8] dark:active:bg-[#25231F]"
            >
              <Ico
                icon={activeArticle()?.isRead ? Circle : CheckCircle2}
                size={13}
                class="text-[#6E6B65]"
              />
              <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">
                {activeArticle()?.isRead ? "标为未读" : "标为已读"}
              </Text>
            </View>
            <View class="my-1 border-t border-[#ECEAE3] dark:border-[#2A2825]" />
            <View
              onPress={() => {
                moreOpen.set(false);
                copyCurrentMarkdown();
              }}
              role="button"
              class="flex-row items-center gap-2 rounded-lg px-2.5 py-2 active:bg-[#F2EFE8] dark:active:bg-[#25231F]"
            >
              <Ico icon={Copy} size={13} class="text-[#6E6B65]" />
              <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">复制为 Markdown</Text>
            </View>
            <View
              onPress={async () => {
                const art = activeArticle();
                if (!art || archivingOffline()) return;
                if (offlineArchiveUrl()) {
                  moreOpen.set(false);
                  void openUrl(offlineArchiveUrl()!);
                  return;
                }
                archivingOffline.set(true);
                try {
                  const res = await sipApi.archiveArticleOffline(art.id);
                  if (res.archiveUrl) {
                    offlineArchiveUrl.set(res.archiveUrl);
                    moreOpen.set(false);
                    notify(
                      `已生成永久离线快照（内嵌 ${res.inlinedImages ?? 0} 张图片 · ${Math.round(res.bytes / 1024)} KB）`,
                      "info",
                      { label: "打开快照", onPress: () => void openUrl(res.archiveUrl!) }
                    );
                  }
                } catch (e) {
                  notify(`离线归档失败：${String(e)}`, "error");
                } finally {
                  archivingOffline.set(false);
                }
              }}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-[#F4F2EC] dark:hover:bg-[#24231F] active:opacity-75"
            >
              <Ico icon={Download} size={13} class="text-[#6E6B65]" />
              <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">
                {archivingOffline()
                  ? "正在生成离线快照…"
                  : offlineArchiveUrl()
                    ? "打开离线永久快照"
                    : "永久离线归档（防死链）"}
              </Text>
            </View>
            <If when={activeArticle()?.origin === "x_bookmark"}>
              <View
                onPress={async () => {
                  const art = activeArticle();
                  if (!art || enrichingXLink()) return;
                  enrichingXLink.set(true);
                  try {
                    const res = await sipApi.enrichXBookmarkLink(art.id);
                    if (res.article) {
                      activeArticle.set(res.article);
                    }
                    moreOpen.set(false);
                    notify(`已抓取关联外链全文并离线归档：${res.pageTitle}`);
                  } catch (e) {
                    notify(`外链抓取失败：${String(e)}`, "error");
                  } finally {
                    enrichingXLink.set(false);
                  }
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="flex-row items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-[#F4F2EC] dark:hover:bg-[#24231F] active:opacity-75"
              >
                <Ico icon={Link2} size={13} class="text-[#6E6B65]" />
                <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">
                  {enrichingXLink() ? "正在抓取外链全文…" : "抓取关联外链全文并归档"}
                </Text>
              </View>
              <View
                onPress={() => {
                  const art = activeArticle();
                  moreOpen.set(false);
                  if (art) xDeleteDialogTarget.set(art);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="flex-row items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-[#F4F2EC] dark:hover:bg-[#24231F] active:opacity-75"
              >
                <Ico icon={Trash2} size={13} class="text-[#DC2626]" />
                <Text class="text-[12px] text-[#DC2626] dark:text-[#F87171]">
                  移除 / 取消 X 书签…
                </Text>
              </View>
            </If>
            <If when={Boolean(activeArticle()?.link)}>
              <View
                onPress={() => {
                  moreOpen.set(false);
                  const url = activeArticle()?.link;
                  if (url) void openUrl(url);
                }}
                role="button"
                class="flex-row items-center gap-2 rounded-lg px-2.5 py-2 active:bg-[#F2EFE8] dark:active:bg-[#25231F]"
              >
                <Ico icon={ExternalLink} size={13} class="text-[#6E6B65]" />
                <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">在浏览器打开原文</Text>
              </View>
            </If>
          </View>
        </Popup>
      </If>

      {/* Calm Preview Return & Subscribe Banner when reading an unsubscribed Discover preview item */}
      <If when={Boolean(previewSession())}>
        <View
          testID="article-preview-banner"
          class="flex-row items-center justify-between gap-3 px-6 py-2 bg-[#FFF8F2] dark:bg-[#231B14] border-b border-[#F3DFCC] dark:border-[#3A2B1D]"
        >
          <View class="flex-row items-center gap-2 flex-1 min-w-0">
            <View
              onPress={() => returnFromPreview()}
              role="button"
              style={{ cursor: "pointer" }}
              class="rounded-md border border-[#E6D1BC] dark:border-[#4A3826] bg-white dark:bg-[#1A1612] px-2.5 py-1 hover:opacity-85 active:opacity-75"
            >
              <Text class="text-[11.5px] font-medium text-[#272522] dark:text-[#F5F4F0]">
                ← 返回探索发现
              </Text>
            </View>
            <Text class="line-clamp-1 text-[12px] text-[#7A593E] dark:text-[#D9B696]">
              {`正在预览「${previewSession()?.title ?? ""}」`}
            </Text>
          </View>
          <View
            onPress={() => void subscribeFromPreview()}
            role="button"
            style={{ cursor: "pointer" }}
            class="flex-row items-center gap-1.5 rounded-lg bg-[#181715] dark:bg-[#F5F4F0] px-3 py-1 hover:opacity-90 active:opacity-75"
          >
            <If when={previewSubBusy()}>
              <SipSpinner size={11} color="#FFFFFF" />
            </If>
            <Text class="text-[11.5px] font-medium text-white dark:text-[#181715]">
              {previewSubBusy() ? "订阅中…" : "订阅此源"}
            </Text>
          </View>
        </View>
      </If>

      {/* Delicate 1.5px Orange Reading Progress Hairline */}
      <If when={Boolean(activeArticle())}>
        <View class="w-full bg-[#F3F2EE] dark:bg-[#1E1D1B]" style={{ height: 1.5 }}>
          <View
            class="h-full"
            style={{
              width: `${Math.round(readProgress() * 100)}%`,
              backgroundColor: SIP_ACCENT.mark,
            }}
          />
        </View>
      </If>

      {/* Main Article Scroll Canvas */}
      <Scroll
        class={
          companionPrefs().articlePaper === "paper"
            ? "flex-1 bg-[#FBF8F1] dark:bg-[#141311]"
            : companionPrefs().articlePaper === "mist"
              ? "flex-1 bg-[#F4F3F0] dark:bg-[#161615]"
              : "flex-1 bg-white dark:bg-[#111110]"
        }
        contentClass="px-12 py-10 items-center"
        onScroll={(e) => {
          const maxY = Math.max(1, e.contentSize.height - e.size.height);
          readProgress.set(Math.min(1, Math.max(0, e.offset.y / maxY)));
        }}
      >
          <If
            when={activeArticle()}
            else={
              <If
                when={streamLoading() || articleLoading()}
                else={
                  <View class="py-24 items-center gap-2.5 max-w-[420px]">
                    <SipPixelFriend kind="read" />
                    <Text
                      class="text-[18px] font-medium text-[#181715] dark:text-[#E5E0D8]"
                      style={{ fontFamily: activeFontFamily() }}
                    >
                      选一篇文章开始阅读
                    </Text>
                    <Text class="text-[12px] text-[#706D67] dark:text-[#ADA9A2] text-center">
                      从左侧选择，或按 ⌘ K 快速跳转
                    </Text>
                  </View>
                }
              >
                <View class="w-full" style={{ maxWidth: sipSettings().maxWidth }}>
                  <SipArticleSkeleton includeHeader />
                </View>
              </If>
            }
          >
            {(art) => (
              <View class="w-full gap-7" style={{ maxWidth: sipSettings().maxWidth }}>
                {/* Masthead: Social Author Card for social posts vs Editorial Masthead for long-form articles */}
                <If
                  when={isSocialArticle() && Boolean(socialMeta())}
                  else={
                    <View class="gap-3.5 pb-6 border-b border-[#EFECE7] dark:border-[#232220]">
                      <View class="flex-row flex-wrap items-center gap-2">
                        <Text class="text-[12px] font-semibold tracking-wide text-[#AF490C] dark:text-[#FFA45C]">
                          {art().sourceName}
                        </Text>
                        <Text class="text-[12px] text-[#C8C4BC]">·</Text>
                        <Text class="text-[12px] text-[#8E8A84]">
                          {formatRelativeTime(art().publishedTs)}
                        </Text>
                        <If when={articleLoading()}>
                          <Text class="text-[12px] text-[#8E8A84]">正在加载全文…</Text>
                        </If>
                      </View>

                      <Text
                        class={
                          sipSettings().fontFamily === "PingFang SC"
                            ? "text-[26px] leading-[37px] font-semibold tracking-tight text-[#181715] dark:text-[#F5F4F0]"
                            : "text-[28px] leading-[40px] tracking-tight text-[#181715] dark:text-[#F5F4F0]"
                        }
                        style={{ fontFamily: activeFontFamily() }}
                      >
                        {displayTitle()}
                      </Text>

                      <If
                        when={
                          Boolean(art().title) &&
                          art().title.trim() !== displayTitle().trim()
                        }
                      >
                        <Text class="text-[13.5px] leading-snug text-[#8E8A84] dark:text-[#8A8680]">
                          {art().title}
                        </Text>
                      </If>
                    </View>
                  }
                >
                  {(() => {
                    const m = socialMeta()!;
                    const badge = platformBadgeMeta(m.platform);
                    const prep = socialPrepared();
                    return (
                      <View
                        testID="article-social-masthead"
                        class="gap-4 pb-5 border-b border-[#EFECE7] dark:border-[#232220]"
                      >
                        <If when={m.isRepost}>
                          <Text class="text-[11.5px] text-[#8E8A84]">
                            {m.repostBy ? `↻ ${m.repostBy} 转发` : "↻ 转发动态"}
                          </Text>
                        </If>
                        <View class="flex-row items-center justify-between gap-3">
                          <View class="flex-row items-center gap-3 flex-1 min-w-0">
                            <SocialAvatar
                              avatar={m.avatar}
                              author={m.author}
                              platform={m.platform}
                              size={40}
                              ringBgClass="border-white dark:border-[#111110]"
                            />
                            <View class="flex-1 min-w-0 gap-0.5">
                              <View class="flex-row items-center gap-2">
                                <Text class="line-clamp-1 text-[15px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                                  {m.author}
                                </Text>
                                <View class={`rounded-md px-1.5 py-0.5 ${badge.pillClass}`}>
                                  <Text class={`text-[10.5px] font-medium ${badge.textClass}`}>
                                    {badge.label}
                                  </Text>
                                </View>
                              </View>
                              <View class="flex-row items-center gap-1.5">
                                <If when={Boolean(m.handle)}>
                                  <Text class="line-clamp-1 text-[12px] text-[#8E8A84]">
                                    {m.handle}
                                  </Text>
                                </If>
                                <If when={art().publishedTs > 0}>
                                  <Text class="text-[12px] text-[#9A968F]">
                                    {m.handle ? `· ${formatRelativeTime(art().publishedTs)}` : formatRelativeTime(art().publishedTs)}
                                  </Text>
                                </If>
                              </View>
                            </View>
                          </View>
                          <If when={Boolean(art().link)}>
                            <View
                              onPress={() => void openUrl(art().link)}
                              role="button"
                              style={{ cursor: "pointer", flexShrink: 0 }}
                              class="flex-row items-center gap-1 rounded-lg border border-[#E6E4DF] dark:border-[#302E2B] bg-white dark:bg-[#1E1D1B] hover:bg-[#F4F3EF] active:opacity-75 px-2.5 py-1.5"
                            >
                              <Ico icon={ExternalLink} size={11.5} class="text-[#6E6B65] dark:text-[#9E9A93]" />
                              <Text class="text-[11.5px] text-[#55524C] dark:text-[#C5C0B6]">查看原帖</Text>
                            </View>
                          </If>
                        </View>

                        <If when={Boolean(prep?.hasDistinctHeadline && prep.headline)}>
                          <Text
                            class="text-[22px] leading-[32px] font-semibold tracking-tight text-[#181715] dark:text-[#F5F4F0]"
                            style={{ fontFamily: activeFontFamily() }}
                          >
                            {prep!.headline}
                          </Text>
                        </If>
                      </View>
                    );
                  })()}
                </If>

                {/* Inline Podcast Audio Bar */}
                <If when={Boolean(art().audioUrl)}>
                  <View class="flex-row items-center justify-between rounded-xl border border-[#E5E2DA] dark:border-[#2A2825] bg-[#F7F6F3] dark:bg-[#1C1B18] px-4 py-3 gap-3">
                    <View class="flex-row items-center gap-3 flex-1">
                      <View
                        onPress={() => toggleInlineAudio(art().audioUrl!)}
                        role="button"
                        class="w-8 h-8 rounded-full bg-[#181715] dark:bg-[#F5F4F2] items-center justify-center"
                      >
                        <If
                          when={audioLoadingState()}
                          else={
                            <Ico
                              icon={audioActuallyPlaying() ? Pause : Play}
                              size={14}
                              class="text-[#FFFFFF] dark:text-[#1C1B18]"
                            />
                          }
                        >
                          <SipSpinner
                            size={14}
                            color="#FFFFFF"
                            trackColor="rgba(255,255,255,0.28)"
                          />
                        </If>
                      </View>
                      <View class="flex-1 gap-0.5">
                        <View class="flex-row items-center gap-1.5">
                          <Ico icon={Headphones} size={12} class="text-[#8A867E]" />
                          <Text class="text-[12px] font-medium text-[#1C1B18] dark:text-[#F0EDE6]">
                            {audioLoadingState() ? "正在缓冲音频…" : "收听本期音频"}
                          </Text>
                        </View>
                        <Text class="text-[11px] text-[#8A867E]">
                          {audioDur() > 0
                            ? `${formatDuration(audioTime())} / ${formatDuration(audioDur())}`
                            : "点击直接收听"}
                        </Text>
                      </View>
                    </View>
                    <View
                      onPress={() => void openInMediaBridge(art().link || art().audioUrl!)}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="flex-row items-center gap-1.5 rounded-lg border border-[#DCD8CE] dark:border-[#33312C] bg-white dark:bg-[#171614] hover:bg-[#F4F3EF] active:opacity-75 px-3 py-1.5"
                    >
                      <If
                        when={mediaBridgeBusy()}
                        else={<Ico icon={Subtitles} size={13} class={SIP_ACCENT.icon} />}
                      >
                        <SipSpinner size={12} color={SIP_ACCENT.mark} />
                      </If>
                      <Text class="text-[12px] font-medium text-[#1C1B18] dark:text-[#F0EDE6]">
                        {mediaBridgeBusy() ? "打开中…" : "在播客页听并转写"}
                      </Text>
                    </View>
                  </View>
                </If>

                {/* Xiaoyuzhou Episode Link Bridge when RSS entry links to xiaoyuzhoufm.com/episode/ without enclosure */}
                <If
                  when={
                    !art().audioUrl &&
                    art().link.toLowerCase().includes("xiaoyuzhoufm.com/episode/")
                  }
                >
                  <View class="flex-row items-center justify-between rounded-xl border border-[#E5E2DA] dark:border-[#2A2825] bg-[#F7F6F3] dark:bg-[#1C1B18] px-4 py-3 gap-3">
                    <View class="flex-1 gap-0.5">
                      <Text class="text-[13px] font-medium text-[#1C1B18] dark:text-[#F0EDE6]">
                        小宇宙播客单集
                      </Text>
                      <Text class="line-clamp-1 text-[12px] text-[#8A867E]">
                        点击可在 Sip 音视频工作台直接播放、转写字幕与精读
                      </Text>
                    </View>
                    <View
                      onPress={() => void openInMediaBridge(art().link)}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="flex-row items-center gap-1.5 rounded-lg bg-[#181715] dark:bg-[#F5F4F2] hover:opacity-90 active:opacity-75 px-3 py-1.5"
                    >
                      <If when={mediaBridgeBusy()}>
                        <SipSpinner size={12} color="#FFFFFF" />
                      </If>
                      <Text class="text-[12px] font-medium text-[#FFFFFF] dark:text-[#1C1B18]">
                        {mediaBridgeBusy() ? "解析中…" : "打开单集播放"}
                      </Text>
                    </View>
                  </View>
                </If>

                {/* Inline Video Bridge (Podcast/YouTube only; Social posts use inline SocialVideoPlayer) */}
                <If when={Boolean(art().videoUrl) && !isSocialArticle() && art().origin !== "x_bookmark"}>
                  <View class="flex-row items-center justify-between rounded-xl border border-[#E5E2DA] dark:border-[#2A2825] bg-[#F7F6F3] dark:bg-[#1C1B18] px-4 py-3 gap-3">
                    <View class="flex-1 gap-0.5">
                      <Text class="text-[13px] font-medium text-[#1C1B18] dark:text-[#F0EDE6]">
                        本期包含关联视频
                      </Text>
                      <Text class="line-clamp-1 text-[12px] text-[#8A867E]">
                        {art().videoUrl}
                      </Text>
                    </View>
                    <View
                      onPress={() => void openInMediaBridge(art().videoUrl!)}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="flex-row items-center gap-1.5 rounded-lg bg-[#181715] dark:bg-[#F5F4F2] hover:opacity-90 active:opacity-75 px-3 py-1.5"
                    >
                      <If
                        when={mediaBridgeBusy()}
                        else={<Ico icon={Subtitles} size={13} class="text-[#FFFFFF] dark:text-[#1C1B18]" />}
                      >
                        <SipSpinner size={12} color="#FFFFFF" />
                      </If>
                      <Text class="text-[12px] font-medium text-[#FFFFFF] dark:text-[#1C1B18]">
                        {mediaBridgeBusy() ? "解析中…" : "在视频页观看并转写"}
                      </Text>
                    </View>
                  </View>
                </If>

                {/* Native TextView / Bilingual Line-by-Line Body with persistent colored highlights */}
                <If
                  when={
                    articleLoading() &&
                    !art().rewriteBody &&
                    !art().translationMd &&
                    (!art().contentHtml || art().contentHtml!.length < 180)
                  }
                  else={
                    <If
                      when={
                        isForeignBody() &&
                        bilingualMode() !== "orig" &&
                        articleVersion() === "original" &&
                        art().origin !== "obsidian"
                      }
                      else={
                        <TextView
                          document={highlightedDoc()}
                          selectable
                          links="open"
                          contextMenu={articleContextMenu()}
                          onSelectionChange={handleSelectionChange}
                          onContextMenuSelect={handleTextContextMenu}
                          styles={editorialTextStyles()}
                          class="text-[#272522] dark:text-[#EAE6DD]"
                        />
                      }
                    >
                      <BilingualArticleBody
                        rawHtml={rawOriginalHtml}
                        translations={bilingualMap}
                        mode={bilingualMode}
                        order={() => sipSettings().bilingualOrder ?? "orig-first"}
                        style={() => sipSettings().bilingualStyle ?? "subtle"}
                        busy={bilingualBusy}
                        fontFamily={activeFontFamily}
                        fontSize={() => sipSettings().fontSize}
                        lineHeight={() => sipSettings().lineHeight}
                        highlights={articleHighlights}
                        textStyles={editorialTextStyles}
                        contextMenu={articleContextMenu}
                        onSelectionChange={handleSelectionChange}
                        onContextMenuSelect={handleTextContextMenu}
                      />
                    </If>
                  }
                >
                  <SipArticleSkeleton />
                </If>

                {/* Social Media Video, Gallery, Link Cards & Collapsible Quoted Post (Zero left vertical bars!) */}
                <If when={isSocialArticle() && Boolean(socialMeta())}>
                  {(() => {
                    const m = socialMeta()!;
                    const q = m.quoted;
                    const resolvedVideo =
                      m.video ??
                      (art().videoUrl
                        ? { url: art().videoUrl!, poster: m.images[0] || art().image || null }
                        : null);
                    const allLinks =
                      m.links && m.links.length > 0
                        ? m.links
                        : m.linkCard
                          ? [m.linkCard]
                          : [];
                    const qLong = Boolean(q && (q.text.length > 120 || q.images.length > 0 || Boolean(q.video)));
                    const qExpanded = expandedQuoteId() === art().id;
                    const qZh = q?.text ? quotedZhMap()[q.text.trim()] : undefined;
                    return (
                      <View class="gap-4">
                        {/* Native Inline Video / GIF Player */}
                        <If when={Boolean(resolvedVideo)}>
                          <SocialVideoPlayer video={resolvedVideo!} originUrl={art().link} />
                        </If>

                        {/* Image Gallery with Click-to-Zoom Lightbox */}
                        <If when={sipSettings().showImages && m.images.length > 0}>
                          <View class="flex-row flex-wrap gap-2.5">
                            <Each of={m.images.slice(0, 9)}>
                              {(imgUrl) => {
                                const single = () => m.images.length === 1;
                                const twoOrFour = () => m.images.length === 2 || m.images.length === 4;
                                return (
                                  <View
                                    testID="social-image-item"
                                    onPress={() => {
                                      const idx = Math.max(0, m.images.indexOf(imgUrl()));
                                      openLightbox(m.images, idx);
                                    }}
                                    role="button"
                                    style={{
                                      cursor: "pointer",
                                      width: single() ? "100%" : twoOrFour() ? "48.8%" : "31.8%",
                                      height: single() ? 360 : twoOrFour() ? 200 : 152,
                                    }}
                                    class="rounded-2xl overflow-hidden border border-black/[0.06] dark:border-white/[0.08] bg-[#F3F1ED] dark:bg-[#22211E]"
                                  >
                                    <Image
                                      src={imgUrl()}
                                      class="w-full h-full object-cover"
                                      style={{ width: "100%", height: "100%" }}
                                    />
                                  </View>
                                );
                              }}
                            </Each>
                          </View>
                        </If>

                        {/* External Link Cards with Inline Full-Text Reader */}
                        <Each of={allLinks}>
                          {(lc) => {
                            const isExpanded = () => expandedLinkUrl() === lc().url;
                            const isFetching = () => fetchingLinkUrl() === lc().url;
                            const toggleFulltext = async () => {
                              if (isExpanded()) {
                                expandedLinkUrl.set(null);
                                expandedLinkHtml.set("");
                                return;
                              }
                              if (isFetching()) return;
                              fetchingLinkUrl.set(lc().url);
                              try {
                                const res = await sipApi.fetchArticleFulltext(lc().url);
                                const html = res?.contentHtml?.trim() || "<p>未能提取外链正文，请点击「原链接」查看。</p>";
                                expandedLinkUrl.set(lc().url);
                                expandedLinkHtml.set(html);
                              } catch (err) {
                                notify(`抓取外链正文失败：${String(err)}`, "error");
                              } finally {
                                fetchingLinkUrl.set(null);
                              }
                            };
                            return (
                              <View class="rounded-2xl border border-[#E6E3DC] dark:border-[#2B2925] bg-[#F8F7F3] dark:bg-[#191816] p-3.5 gap-3">
                                <View class="flex-row items-center gap-3.5">
                                  <If when={Boolean(lc().thumb)}>
                                    <Image
                                      src={lc().thumb!}
                                      class="rounded-xl object-cover bg-[#ECEAE4]"
                                      style={{ width: 64, height: 64, flexShrink: 0 }}
                                    />
                                  </If>
                                  <View class="flex-1 min-w-0 gap-1">
                                    <View class="flex-row items-center gap-1.5">
                                      <Ico icon={Link2} size={11} class="text-[#8E8A84]" />
                                      <Text class="text-[11px] text-[#8E8A84]">{lc().domain || "外链"}</Text>
                                    </View>
                                    <Text class="line-clamp-2 text-[14px] font-medium text-[#181715] dark:text-[#F5F4F0]">
                                      {lc().title || lc().url}
                                    </Text>
                                    <If when={Boolean(lc().description)}>
                                      <Text class="line-clamp-2 text-[12px] text-[#6E6B65] dark:text-[#9E9A93]">
                                        {lc().description}
                                      </Text>
                                    </If>
                                  </View>
                                  <View class="flex-col items-end gap-1.5" style={{ flexShrink: 0 }}>
                                    <View
                                      testID="social-link-reader-btn"
                                      onPress={() => void toggleFulltext()}
                                      role="button"
                                      style={{ cursor: "pointer" }}
                                      class="flex-row items-center gap-1 rounded-lg border border-[#DCD8CE] dark:border-[#34312C] bg-white dark:bg-[#23221F] hover:bg-[#F3F1EB] active:opacity-75 px-2.5 py-1"
                                    >
                                      <If when={isFetching()} else={<Ico icon={Languages} size={11} class={SIP_ACCENT.icon} />}>
                                        <SipSpinner size={11} color={SIP_ACCENT.mark} />
                                      </If>
                                      <Text class="text-[11px] font-medium text-[#181715] dark:text-[#F5F4F0]">
                                        {isFetching() ? "抓取中…" : isExpanded() ? "收起全文" : "抓全文阅读"}
                                      </Text>
                                    </View>
                                    <View
                                      onPress={() => void openUrl(lc().url)}
                                      role="button"
                                      style={{ cursor: "pointer" }}
                                      class="flex-row items-center gap-1 rounded-lg px-2 py-0.5 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:opacity-75"
                                    >
                                      <Text class="text-[11px] text-[#7A7670] dark:text-[#9E9A93]">原链接</Text>
                                      <Ico icon={ExternalLink} size={10} class="text-[#7A7670] dark:text-[#9E9A93]" />
                                    </View>
                                  </View>
                                </View>
                                <If when={isExpanded() && expandedLinkHtml() !== ""}>
                                  <View
                                    testID="social-link-fulltext"
                                    class="pt-3 border-t border-[#E6E3DC] dark:border-[#2B2925]"
                                  >
                                    <TextView
                                      document={TextView.parseHtml(expandedLinkHtml())}
                                      selectable
                                      links="open"
                                      styles={editorialTextStyles()}
                                      class="text-[#272522] dark:text-[#EAE6DD]"
                                    />
                                  </View>
                                </If>
                              </View>
                            );
                          }}
                        </Each>

                        {/* Collapsible Quoted Post Attachment (Zero left vertical accent bar!) */}
                        <If when={Boolean(q)}>
                          <View
                            testID="social-quote-card"
                            class="rounded-2xl border border-[#E8E4DC] dark:border-[#2C2A26] bg-[#F6F4EE] dark:bg-[#1A1916] p-4 gap-2.5"
                          >
                            <View class="flex-row items-center justify-between gap-2">
                              <View class="flex-row items-center gap-1.5 flex-1 min-w-0 overflow-hidden">
                                <View class="rounded bg-[#EAE6DC] dark:bg-[#2B2924] px-1.5 py-0.5" style={{ flexShrink: 0 }}>
                                  <Text class="text-[10px] font-medium text-[#6B6760] dark:text-[#B5B0A6]">
                                    引用原帖
                                  </Text>
                                </View>
                                <Text class="line-clamp-1 text-[12.5px] font-semibold text-[#2E2C28] dark:text-[#EAE5DC]">
                                  {q!.author}
                                </Text>
                                <If when={Boolean(q!.handle)}>
                                  <Text class="line-clamp-1 text-[11.5px] text-[#8E8A84] flex-1 min-w-0">
                                    {q!.handle}
                                  </Text>
                                </If>
                              </View>
                              <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                                <If when={qLong}>
                                  <View
                                    testID="social-quote-toggle"
                                    onPress={() =>
                                      expandedQuoteId.set(qExpanded ? null : art().id)
                                    }
                                    role="button"
                                    style={{ cursor: "pointer" }}
                                    class="rounded-md bg-white/80 dark:bg-[#252420] border border-[#E2DDD3] dark:border-[#34312C] px-2 py-0.5 hover:opacity-85 active:opacity-75"
                                  >
                                    <Text class="text-[11px] font-medium text-[#AF490C] dark:text-[#FFA45C]">
                                      {qExpanded ? "收起引用" : `展开（${q!.text.length}字）`}
                                    </Text>
                                  </View>
                                </If>
                                <If when={Boolean(q!.url)}>
                                  <View
                                    onPress={() => void openUrl(q!.url!)}
                                    role="button"
                                    style={{ cursor: "pointer" }}
                                    class="flex-row items-center gap-0.5 rounded-md px-1.5 py-0.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                                  >
                                    <Text class="text-[11px] text-[#7A7670] dark:text-[#A39E95]">原帖</Text>
                                    <Ico icon={ExternalLink} size={10} class="text-[#7A7670] dark:text-[#A39E95]" />
                                  </View>
                                </If>
                              </View>
                            </View>

                            <If when={Boolean(q!.text)}>
                              <Text
                                class={
                                  qLong && !qExpanded
                                    ? "line-clamp-3 text-[13.5px] leading-[21px] text-[#57534D] dark:text-[#B5B0A6]"
                                    : "text-[13.5px] leading-[22px] text-[#45423D] dark:text-[#CEC9C0]"
                                }
                              >
                                {q!.text}
                              </Text>
                            </If>

                            <If when={Boolean(qZh) && bilingualMode() !== "orig"}>
                              <View class="rounded-xl bg-white/75 dark:bg-[#23221E] border border-[#E6E2D8] dark:border-[#32302B] px-3 py-2 gap-0.5">
                                <Text class="text-[10.5px] font-medium text-[#AF490C] dark:text-[#FFA45C]">
                                  引用译文
                                </Text>
                                <Text class="text-[13px] leading-[21px] text-[#3C3934] dark:text-[#D5D0C6]">
                                  {qZh}
                                </Text>
                              </View>
                            </If>

                            <If when={(!qLong || qExpanded) && Boolean(q!.video)}>
                              <SocialVideoPlayer video={q!.video!} compact originUrl={q!.url || art().link} />
                            </If>

                            <If when={(!qLong || qExpanded) && q!.images.length > 0}>
                              <View class="flex-row flex-wrap gap-2 pt-1">
                                <Each of={q!.images.slice(0, 4)}>
                                  {(qImg) => (
                                    <View
                                      onPress={() => {
                                        const idx = Math.max(0, q!.images.indexOf(qImg()));
                                        openLightbox(q!.images, idx);
                                      }}
                                      role="button"
                                      style={{ cursor: "pointer", width: q!.images.length === 1 ? 260 : 140, height: 140 }}
                                      class="rounded-xl overflow-hidden border border-black/[0.06] dark:border-white/[0.08]"
                                    >
                                      <Image src={qImg()} class="w-full h-full object-cover" style={{ width: "100%", height: "100%" }} />
                                    </View>
                                  )}
                                </Each>
                              </View>
                            </If>
                          </View>
                        </If>
                      </View>
                    );
                  })()}
                </If>

                {/* Readwise-Style End-of-Article Flow Bar */}
                <View class="mt-8 pt-6 border-t border-[#EFECE7] dark:border-[#232220] flex-row items-center justify-between gap-3 pb-10">
                  <View class="gap-0.5">
                    <Text class="text-[12.5px] font-medium text-[#4B4843] dark:text-[#B8B4AD]">
                      已读完
                    </Text>
                    <Text class="text-[11px] text-[#94908A]">
                      E 归档 · S 收藏 · R 朗读
                    </Text>
                  </View>
                  <View class="flex-row items-center gap-2">
                    <View
                      onPress={() => void toggleArticleBookmark(art())}
                      role="button"
                      class="flex-row items-center gap-1.5 rounded-xl border border-[#E6E4DF] dark:border-[#302E2B] bg-white dark:bg-[#1E1D1B] hover:bg-[#FAF9F7] px-3.5 py-2"
                    >
                      <Ico
                        icon={Bookmark}
                        size={13}
                        class={art().isBookmarked ? SIP_ACCENT.text : "text-[#6B6761]"}
                      />
                      <Text class="text-[12px] text-[#272522] dark:text-[#E5E0D8]">
                        {art().isBookmarked ? "已收藏" : "收藏"}
                      </Text>
                    </View>
                    <View
                      onPress={() => void archiveAndAdvance()}
                      role="button"
                      class="flex-row items-center gap-1.5 rounded-xl bg-[#181715] dark:bg-[#F5F4F0] hover:bg-[#2C2A27] px-4 py-2"
                    >
                      <Ico icon={Archive} size={13} class="text-white dark:text-[#181715]" />
                      <Text class="text-[12px] font-medium text-white dark:text-[#181715]">
                        归档并读下一篇
                      </Text>
                    </View>
                  </View>
                </View>
              </View>
            )}
          </If>
        </Scroll>

        <If when={selectedText().length > 0 && Boolean(activeArticle())}>
          <Overlay anchor={selectionAnchor()} placement="top" align="center" offset={8} margin={12}
            onPressOutside={dismissSelection} onCancel={dismissSelection}>
            <View onMouseEnter={()=>{pillHovered=true;cancelDismissTimer();}} onMouseLeave={()=>{pillHovered=false;}}>
              <SelectionBar prefix="article" passage={passage} close={dismissSelection} ask={askSelectedText}
                noteOpen={selectionNoteOpen} hold={v=>{savingSelection.set(v);if(!v)selectionNoteOpen.set(false);}}
                afterNote={()=>{inspectorVisible.set(true);inspectorTab.set("notes");}}
                canLookup={/[a-zA-Z]/.test(selectedText())}/>
            </View>
          </Overlay>
        </If>
      </View>

      {/* RIGHT COLUMN: Full-Height Independent 3-Tab Inspector (AI 对话 | 卡片 | 笔记) with its OWN Aa & Collapse */}
      <If when={inspectorVisible() && Boolean(activeArticle())}>
        <Splitter
          testID="splitter-inspector"
          value={() => Math.max(INSPECTOR_MIN_WIDTH, inspectorWidth())}
          min={INSPECTOR_MIN_WIDTH}
          max={520}
          defaultValue={INSPECTOR_DEFAULT_WIDTH}
          edge="left"
          onChange={(w) => inspectorWidth.set(Math.max(INSPECTOR_MIN_WIDTH, w))}
          onCommit={(w) => void updateSipTypography({ inspectorWidth: Math.max(INSPECTOR_MIN_WIDTH, w) })}
        />
        <View
          class="bg-[#F7F6F3] dark:bg-[#131210] flex-col relative overflow-hidden"
          style={{ width: Math.max(INSPECTOR_MIN_WIDTH, inspectorWidth()), flexShrink: 0 }}
        >
          <View
            desktop={{ windowDrag: true }}
            class="flex-row items-center justify-between gap-2 px-3 border-b border-black/[0.06] dark:border-white/[0.07]"
            style={{ height: SIP_LAYOUT.TOP_BAR_H }}
          >
            <View class="flex-row items-center gap-1 flex-1 min-w-0 overflow-hidden">
              <InspectorTabBtn id="ai" label="AI 对话" icon={Feather} />
              <InspectorTabBtn id="cards" label="卡片" icon={Layers} />
              <InspectorTabBtn id="notes" label="笔记" icon={Highlighter} />
            </View>
            <View class="flex-row items-center gap-0.5" style={{ flexShrink: 0 }}>
              <View ref={inspectorAaOpenAnchor.ref}
                onPress={() => inspectorAaOpen.update((v) => !v)}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  inspectorAaOpen()
                    ? "rounded-md bg-[#EAE7DF] dark:bg-[#262420] px-2 py-1"
                    : "rounded-md px-2 py-1 hover:bg-[#ECEAE5] dark:hover:bg-[#22201C] active:opacity-75"
                }
              >
                <Text class="text-[12px] font-semibold text-[#55524C] dark:text-[#C5C0B6]">Aa</Text>
              </View>
              <View
                onPress={() => {
                  inspectorAaOpen.set(false);
                  inspectorVisible.set(false);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="p-1.5 rounded-md hover:bg-[#ECEAE5] dark:hover:bg-[#22201C] active:opacity-75"
              >
                <Ico icon={PanelRightClose} size={15} class="text-[#75716B] dark:text-[#96928B]" />
              </View>
            </View>
          </View>

          {/* Independent Inspector Typography Popover (Native Popover Vibrancy) */}
          <If when={inspectorAaOpen()}>
            <Popup anchor={inspectorAaOpenAnchor} close={()=>inspectorAaOpen.set(false)}>
              <View
                class="rounded-xl border border-black/[0.08] dark:border-white/[0.10] bg-white dark:bg-[#1C1B18] p-3.5 gap-3 shadow-lg"
                style={{ width: 282 }}
              >
                <View class="flex-row items-center justify-between pb-1 border-b border-[#F0EEEA] dark:border-[#262420]">
                  <View class="flex-row items-center gap-1.5">
                    <Text class="text-[11.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                      AI 问答排版
                    </Text>
                    <Text class="text-[10px] text-[#8E8A84]">独立于正文</Text>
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
                  <Text class="text-[11px] font-medium text-[#8A867E]">字号</Text>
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
            </Popup>
          </If>

            {/* Tab 1: AI 对话 (SubCast-style empty intro + real-time streaming replies) */}
            <If when={inspectorTab() === "ai"}>
              <View class="flex-1 flex-col overflow-hidden">
                <Scroll class="flex-1" contentClass="p-3.5 gap-3">
                  <If
                    when={
                      articleChat().length > 0 ||
                      Boolean(
                        articleChatStream() &&
                          articleChatStream()?.articleId === activeArticle()?.id
                      )
                    }
                    else={
                      <If
                        when={hasAiReady()}
                        else={
                          <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#2A2825] bg-white dark:bg-[#1A1917] p-4 gap-3 items-start my-2">
                            <View class="gap-1">
                              <Text class="text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                                连接 AI 模型开始提问
                              </Text>
                              <Text class="text-[12px] text-[#75716B] dark:text-[#96928B] leading-[19px]">
                                配置 DeepSeek / OpenAI / Anthropic 或本机 Coding Agent 后，即可随时就文章内容流式对话。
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
                          kind="article"
                          onSelect={(prompt) => void submitAiQuestion(prompt)}
                        />
                      </If>
                    }
                  >
                    <Each of={articleChat()}>
                      {(turn) => (
                        <View
                          class={
                            turn().role === "user"
                              ? "rounded-2xl bg-[#181715] dark:bg-[#F5F4F2] px-3.5 py-2.5 self-end max-w-[88%]"
                              : "rounded-2xl border border-[#ECEAE5] dark:border-[#2A2825] bg-white dark:bg-[#1C1B18] px-3.5 py-3"
                          }
                        >
                          <If
                            when={turn().role === "user"}
                            else={
                              <View class="gap-1.5">
                                <TextView
                                  markdown={turn().content}
                                  selectable
                                  styles={{
                                    root: {
                                      fontSize: companionPrefs().chatFontSize,
                                      lineHeight: Math.round(
                                        companionPrefs().chatFontSize *
                                          companionPrefs().chatLineHeight
                                      ),
                                      fontFamily: resolveFontFamily(companionPrefs().chatFont),
                                      letterSpacing: companionPrefs().chatLetterSpacing,
                                    },
                                    paragraph: {
                                      marginBottom: Math.round(
                                        companionPrefs().chatFontSize *
                                          companionPrefs().chatParaSpacing
                                      ),
                                    },
                                  }}
                                  class="text-[#1C1B18] dark:text-[#F0EDE6]"
                                />
                                <If
                                  when={
                                    turn().content.includes("尚未就绪") ||
                                    turn().content.includes("抱歉，请求失败")
                                  }
                                >
                                  <View class="flex-row items-center gap-2 pt-1">
                                    <SipButton
                                      label="去配置 AI 模型"
                                      size="xs"
                                      variant="primary"
                                      onPress={() => openSettingsPage("ai")}
                                    />
                                  </View>
                                </If>
                                <View class="flex-row items-center justify-between pt-1.5 border-t border-[#F0EEEA] dark:border-[#262420]">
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
                                    class="flex-row items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[#F4F3F0] active:opacity-75"
                                  >
                                    <Ico icon={Copy} size={10} class="text-[#8A867E]" />
                                    <Text class="text-[10px] text-[#8A867E]">复制</Text>
                                  </View>
                                </View>
                              </View>
                            }
                          >
                            <Text class="text-[13px] leading-[20px] text-[#FFFFFF] dark:text-[#1C1B18]">
                              {turn().content}
                            </Text>
                          </If>
                        </View>
                      )}
                    </Each>
                  </If>

                  {/* Live Streaming Assistant Reply */}
                  <If when={articleChatBusy()}>
                    <If
                      when={Boolean(
                        articleChatStream() &&
                          articleChatStream()?.articleId === activeArticle()?.id &&
                          (articleChatStream()?.text ?? "").length > 0
                      )}
                      else={
                        <View class="flex-row items-center gap-2 rounded-2xl border border-[#ECEAE5] dark:border-[#2A2825] bg-white dark:bg-[#1C1B18] px-3.5 py-3">
                          <SipSpinner size={14} color={SIP_ACCENT.mark} trackColor="rgba(233,111,26,0.2)" />
                          <Text class="text-[12px] text-[#55524C] dark:text-[#C5C0B6]">
                            AI 正在结合全文思考…
                          </Text>
                        </View>
                      }
                    >
                      <View class="rounded-2xl border border-[#ECEAE5] dark:border-[#2A2825] bg-white dark:bg-[#1C1B18] px-3.5 py-3">
                        <TextView
                          markdown={articleChatStream()?.text ?? ""}
                          streamingCaret={<AiStreamCaret />}
                          selectable
                          styles={{
                            root: {
                              fontSize: companionPrefs().chatFontSize,
                              lineHeight: Math.round(
                                companionPrefs().chatFontSize * companionPrefs().chatLineHeight
                              ),
                              fontFamily: resolveFontFamily(companionPrefs().chatFont),
                              letterSpacing: companionPrefs().chatLetterSpacing,
                            },
                            paragraph: {
                              marginBottom: Math.round(
                                companionPrefs().chatFontSize * companionPrefs().chatParaSpacing
                              ),
                            },
                          }}
                          class="text-[#1C1B18] dark:text-[#F0EDE6]"
                        />
                      </View>
                    </If>
                  </If>
                </Scroll>

                {/* SubCast-Style Article AI Composer with Live Model Picker + Quiet Prompt Menu */}
                <View class="p-3 border-t border-[#E7E5DF] dark:border-[#262420] bg-[#FAF9F7] dark:bg-[#151412] gap-2">
                  <View class="rounded-xl border border-[#DCD8CE] dark:border-[#33312C] bg-white dark:bg-[#1C1B18] px-3 py-2">
                    <Input
                      value={aiQuestion()}
                      placeholder="就这篇文章提问…"
                      onChange={(e) => aiQuestion.set(e.value)}
                      onSubmit={() => void submitAiQuestion()}
                      class="text-[13px] text-[#1C1B18] dark:text-[#F0EDE6]"
                    />
                  </View>
                  <View class="flex-row items-center justify-between gap-2">
                    <View class="flex-row items-center gap-1 flex-1 min-w-0">
                      <ChatModelPicker />
                      <If when={articleChat().length > 0}>
                        <AiQuickPromptMenu
                          kind="article"
                          disabled={() => articleChatBusy()}
                          onSelect={(prompt) => void submitAiQuestion(prompt)}
                        />
                      </If>
                    </View>
                    <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                      <If when={articleChat().length > 0}>
                        <View
                          onPress={() => void clearActiveArticleChat()}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="rounded-md border border-[#E2DFD7] dark:border-[#2E2C28] bg-white dark:bg-[#1A1917] px-2 py-1 active:opacity-75"
                        >
                          <Text class="text-[10.5px] text-[#6E6B65]">清空</Text>
                        </View>
                      </If>
                      <View
                        onPress={() => void submitAiQuestion()}
                        role="button"
                        style={{ cursor: articleChatBusy() ? "default" : "pointer" }}
                        class={
                          articleChatBusy()
                            ? "rounded-lg bg-[#181715]/60 dark:bg-[#F5F4F2]/60 px-2.5 py-1.5"
                            : "rounded-lg bg-[#181715] dark:bg-[#F5F4F2] px-2.5 py-1.5 active:opacity-75"
                        }
                      >
                        <If
                          when={articleChatBusy()}
                          else={
                            <Ico icon={Send} size={13} class="text-[#FFFFFF] dark:text-[#1C1B18]" />
                          }
                        >
                          <SipSpinner
                            size={13}
                            color="#FFFFFF"
                            trackColor="rgba(255,255,255,0.28)"
                          />
                        </If>
                      </View>
                    </View>
                  </View>
                </View>
              </View>
            </If>

            {/* Tab 2: 文章金句图文卡片 (inline Joka Xiaohongshu PPT with article photos + Lightbox) */}
            <If when={inspectorTab() === "cards"}>
              <MediaCardDeckPanel
                articleId={() => activeArticle()?.id ?? ""}
                sourceKind="article"
              />
            </If>

            {/* Tab 3: 摘录笔记 (color-coded highlights synced live with article body) */}
            <If when={inspectorTab() === "notes"}>
              <Scroll class="flex-1" contentClass="p-3.5 gap-3">
                {/* Omnivore-Style Labels & Document-Level Reflection Note */}
                <If when={activeArticle()}>
                  {(art) => (
                    <View class="rounded-xl border border-[#ECEAE5] dark:border-[#2A2825] bg-[#FAF9F6] dark:bg-[#191816] p-3 gap-2.5">
                      <View class="flex-row items-center justify-between gap-2">
                        <View class="flex-row items-center gap-1.5">
                          <Ico icon={Tag} size={12} class="text-[#78746C]" />
                          <Text class="text-[11.5px] font-semibold text-[#3D3A35] dark:text-[#D5D1C8]">
                            标签与整篇笔记
                          </Text>
                        </View>
                        <If when={Boolean(art().localPath)}>
                          <View
                            onPress={() =>
                              void openUrl(
                                `obsidian://open?path=${encodeURIComponent(art().localPath!)}`
                              )
                            }
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="flex-row items-center gap-1 rounded-md bg-white dark:bg-[#232220] border border-[#E5E2DA] dark:border-[#32302C] hover:bg-[#F2EFE8] dark:hover:bg-[#2B2926] px-2 py-0.5 active:opacity-75"
                          >
                            <Ico icon={FolderSync} size={10.5} class={SIP_ACCENT.icon} />
                            <Text class="text-[10.5px] font-medium text-[#4A4741] dark:text-[#C5C0B6]">
                              Obsidian 打开
                            </Text>
                          </View>
                        </If>
                      </View>

                      {/* Labels Chips + Inline Adder */}
                      <View class="flex-row flex-wrap items-center gap-1.5">
                        <Each of={art().labels ?? []}>
                          {(lb) => (
                            <View class="flex-row items-center gap-1 rounded-md bg-white dark:bg-[#24231F] border border-[#E5E2DA] dark:border-[#32302C] px-2 py-0.5">
                              <Text class="text-[11px] text-[#4A4741] dark:text-[#CFCBC2]">
                                #{lb()}
                              </Text>
                              <View
                                onPress={() => {
                                  const next = (art().labels ?? []).filter((x) => x !== lb());
                                  void saveArticleMeta(art().id, { labels: next });
                                }}
                                role="button"
                                style={{ cursor: "pointer" }}
                              >
                                <Ico icon={X} size={10} class="text-[#9A968F]" />
                              </View>
                            </View>
                          )}
                        </Each>
                        <View class="rounded-md border border-[#E2DFD7] dark:border-[#302E2A] bg-white dark:bg-[#1D1C19] px-2 py-0.5" style={{ minWidth: 88 }}>
                          <Input
                            value={labelInput()}
                            placeholder="+ 标签，回车"
                            onChange={(e) => labelInput.set(e.value)}
                            onSubmit={async () => {
                              const clean = labelInput().trim().replace(/^#/, "");
                              if (!clean) return;
                              const next = Array.from(new Set([...(art().labels ?? []), clean]));
                              labelInput.set("");
                              await saveArticleMeta(art().id, { labels: next });
                            }}
                            class="text-[11px] text-[#181715] dark:text-[#F5F4F0]"
                          />
                        </View>
                      </View>

                      {/* Document-Level Reflection Note */}
                      <View class="rounded-lg border border-[#E5E2DA] dark:border-[#2E2C28] bg-white dark:bg-[#171614] px-2.5 py-2 gap-1.5">
                        <Input
                          value={docNoteDraft()}
                          multiline
                          placeholder="写下你的想法…"
                          onChange={(e) => docNoteDraft.set(e.value)}
                          style={{ minHeight: 54 }}
                          class="text-[12px] leading-[18px] text-[#181715] dark:text-[#F0EDE6]"
                        />
                        <View class="flex-row items-center justify-end">
                          <SipButton
                            label={() =>
                              "保存笔记"
                            }
                            loadingLabel="保存中…"
                            loading={() => savingDocNote()}
                            variant="secondary"
                            size="xs"
                            onPress={async () => {
                              savingDocNote.set(true);
                              try {
                                await saveArticleMeta(art().id, { docNote: docNoteDraft().trim() });
                                notify("笔记已保存");
                              } finally {
                                savingDocNote.set(false);
                              }
                            }}
                          />
                        </View>
                      </View>
                    </View>
                  )}
                </If>

                <If
                  when={articleHighlights().length > 0}
                  else={
                    <Text class="text-[12px] text-[#8A867E] leading-[19px]">
                      在左侧正文划选任意句子，点击色点即可原地高亮并自动同步到这里。
                    </Text>
                  }
                >
                  <Each of={articleHighlights()}>
                    {(h) => {
                      const col = () => parseHighlightColor(h().color, h().note || "");
                      const cleanNote = () => stripHighlightColorTag(h().note || "");
                      return (
                        <View class="rounded-xl border border-[#ECEAE5] dark:border-[#2A2825] bg-white dark:bg-[#1C1B18] p-3 gap-2">
                          <View class={`rounded-lg px-3 py-2 ${col().cardClass}`}>
                            <Text class="text-[12px] leading-[19px] text-[#181715] dark:text-[#F0EDE6]">
                              {h().quoteOrig}
                            </Text>
                          </View>
                          <If when={cleanNote() !== ""}>
                            <Text class="text-[11.5px] leading-[18px] text-[#55524C] dark:text-[#B5B0A6]">
                              {cleanNote()}
                            </Text>
                          </If>
                          <View class="flex-row items-center justify-between pt-0.5">
                            <View class="flex-row items-center gap-1.5">
                              <View
                                style={{
                                  width: 8,
                                  height: 8,
                                  borderRadius: 4,
                                  backgroundColor: col().dot,
                                }}
                              />
                              <Text class="text-[10.5px] text-[#8E8A84]">{col().label}</Text>
                            </View>
                            <View class="flex-row items-center gap-1.5">
                              <View
                                onPress={() =>
                                  openPosterForQuote({
                                    quoteOrig: h().quoteOrig,
                                    quoteZh: h().quoteZh,
                                    showTitle: h().sourceAuthor,
                                    episodeTitle: h().sourceTitle,
                                    timeLabel: h().timeLabel,
                                    shareUrl: h().sourceUrl,
                                  })
                                }
                                role="button"
                                style={{ cursor: "pointer" }}
                                class="flex-row items-center gap-1 rounded px-2 py-0.5 hover:bg-[#F5F4F0] active:opacity-75"
                              >
                                <Ico
                                  icon={ImageIcon}
                                  size={11}
                                  class={SIP_ACCENT.text}
                                />
                                <Text class="text-[11px] text-[#AF490C] dark:text-[#FFA45C]">
                                  做海报
                                </Text>
                              </View>
                              <View
                                onPress={() => void deleteHighlightById(h().id)}
                                role="button"
                                style={{ cursor: "pointer" }}
                                class="p-1 rounded hover:bg-[#FEE2E2] dark:hover:bg-[#3B1818] active:opacity-75"
                              >
                                <Ico icon={Trash2} size={11} class="text-[#9E9A93]" />
                              </View>
                            </View>
                          </View>
                        </View>
                      );
                    }}
                  </Each>
                </If>

                {/* Ambient Connections: Cross-Modal Historical Highlights Surfaced While Reading */}
                <If when={ambientConnections().length > 0}>
                  <View class="pt-2 border-t border-[#ECEAE5] dark:border-[#2A2825] gap-2">
                    <View class="flex-row items-center justify-between">
                      <Text class="text-[11.5px] font-semibold text-[#4A4741] dark:text-[#C5C0B6]">
                        相关笔记 ({ambientConnections().length})
                      </Text>
                      <Text class="text-[10px] text-[#8A867E]">来自你的笔记</Text>
                    </View>
                    <Each of={ambientConnections()}>
                      {(conn) => (
                        <View class="rounded-xl border border-[#EAE7DF] dark:border-[#2A2825] bg-[#FAF9F6] dark:bg-[#191816] p-3 gap-1.5">
                          <View class="flex-row items-center justify-between gap-2">
                            <Text class="text-[11px] font-medium text-[#615D56] dark:text-[#A8A39A] line-clamp-1 flex-1">
                              {conn().sourceTitle}
                            </Text>
                            <Text class="text-[10px] font-mono text-[#AF490C] dark:text-[#FFA45C]">
                              {Math.round(conn().score)}%
                            </Text>
                          </View>
                          <Text class="text-[12px] leading-[18.5px] text-[#181715] dark:text-[#ECEAE4] line-clamp-4">
                            {conn().quoteOrig || conn().quoteZh}
                          </Text>
                          <View class="flex-row items-center justify-between gap-1 pt-0.5">
                            <View class="flex-row flex-wrap gap-1 flex-1">
                              <Each of={conn().matchedTerms.slice(0, 3)}>
                                {(term) => (
                                  <View class="rounded bg-[#EFECE5] dark:bg-[#262420] px-1.5 py-0.5">
                                    <Text class="text-[9.5px] text-[#6E6B65] dark:text-[#9C978E]">
                                      {term()}
                                    </Text>
                                  </View>
                                )}
                              </Each>
                            </View>
                            <View
                              onPress={() => {
                                void Clipboard.write({
                                  text: `${conn().quoteOrig}\n—— ${conn().sourceTitle}`,
                                });
                                notify("已复制关联历史摘录");
                              }}
                              role="button"
                              style={{ cursor: "pointer" }}
                              class="p-1 rounded hover:bg-[#EFECE5] dark:hover:bg-[#262420]"
                            >
                              <Ico icon={Copy} size={11} class="text-[#78746C]" />
                            </View>
                          </View>
                        </View>
                      )}
                    </Each>
                  </View>
                </If>

                <If
                  when={noteComposerOpen()}
                  else={
                    <View
                      onPress={() => noteComposerOpen.set(true)}
                      role="button"
                      class="flex-row items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#D5D1C7] dark:border-[#33312C] py-2.5 active:bg-[#EFECE5] dark:active:bg-[#24231F]"
                    >
                      <Ico icon={Plus} size={13} class="text-[#6E6B65]" />
                      <Text class="text-[12px] text-[#5C5952] dark:text-[#A8A39A]">记录新摘录</Text>
                    </View>
                  }
                >
                  <View class="rounded-xl border border-[#E2DFD7] dark:border-[#2E2C28] bg-white dark:bg-[#1C1B18] p-3 gap-2">
                    <View class="rounded-lg border border-[#E5E2DA] dark:border-[#2E2C28] bg-[#FFFFFF] dark:bg-[#151412] px-2.5 py-1.5">
                      <Input
                        value={quoteInput()}
                        multiline
                        autoFocus
                        placeholder="粘贴你划选的金句或关键段落…"
                        onChange={(e) => quoteInput.set(e.value)}
                        style={{ height: 68 }}
                        class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]"
                      />
                    </View>
                    <View class="rounded-lg border border-[#E5E2DA] dark:border-[#2E2C28] bg-[#FFFFFF] dark:bg-[#151412] px-2.5 py-1.5">
                      <Input
                        value={noteInput()}
                        placeholder="写一句思考批注（可选）…"
                        onChange={(e) => noteInput.set(e.value)}
                        class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]"
                      />
                    </View>
                    <View class="flex-row justify-end gap-2">
                      <View
                        onPress={() => noteComposerOpen.set(false)}
                        role="button"
                        class="rounded-md px-2.5 py-1"
                      >
                        <Text class="text-[11px] text-[#8A867E]">取消</Text>
                      </View>
                      <View
                        onPress={() => void handleSaveArticleHighlight()}
                        role="button"
                        class="rounded-md bg-[#181715] dark:bg-[#F5F4F2] px-3 py-1"
                      >
                        <Text class="text-[11px] font-medium text-[#FFFFFF] dark:text-[#1C1B18]">
                          存入笔记库
                        </Text>
                      </View>
                    </View>
                  </View>
                </If>
              </Scroll>
            </If>
          </View>
        </If>

      {/* Fullscreen Image Lightbox */}
      <MediaLightbox
        open={() => lightboxImages().length > 0}
        images={() => lightboxImages()}
        index={() => lightboxIndex()}
        onIndexChange={(next) => lightboxIndex.set(next)}
        onClose={() => {
          lightboxImages.set([]);
          lightboxIndex.set(0);
          lightboxActive.set(false);
        }}
      />
    </View>
  );
}
