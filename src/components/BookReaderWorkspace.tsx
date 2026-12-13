/**
 * [INPUT]: Popup 承载阅读和朗读菜单。SelectionTools 控制查词、翻译、海报。SIP_ACCENT 提供品牌橙。depends on nsh primitives (AudioPlayer, Clipboard, WebView, WebViewRef, cleanup, computed, effect, signal, Text, View), Input from "nsh/base", sipApi, appStore, bookStore, BookReaderInspector, Splitter, SipButton, SipArt, textHighlights, Icons
 * [OUTPUT]: exports BookReaderWorkspace immersive native-shell ebook reader with embedded WKWebView book canvas (Foliate/PDF.js/TextBook), Quiet HUD, 12 themes + typography popover, anchored 4-color selection toolbar, WordCard and inline translation, viewport-decoupled Read-Aloud TTS pill with sentence-level CFI/PDF highlight sync, and 4-tab AI/TOC/Notes/Cards Inspector
 * [POS]: Dedicated reading workspace mounted inside SipShell when activeChannel().mode === "book-reader"
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Popup, popupAnchor } from "./Popup";
import { translateTool, posterTool } from "./SelectionTools";
import { wordCardsEnabled, openWordCard, englishTerm } from "./WordCard";
import {
  AudioPlayer,
  Clipboard,
  cleanup,
  computed,
  effect,
  Scroll,
  signal,
  Text,
  View,
  WebView,
  type WebViewRef,
} from "nsh";
import { SIP_ACCENT } from "../utils/tokens";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  escapeDismissTick,
  highlights,
  inspectorVisible,
  inspectorWidth,
  notify,
  openPosterForQuote,
  saveHighlight,
  sidebarVisible,
  unifiedSettings,
  updateSipTypography,
} from "../store/appStore";
import {
  activeBookDetail,
  activeBookLoading,
  BOOK_THEMES,
  bookAppearance,
  bookJumpRequest,
  bookServer,
  books,
  coverCacheBust,
  importCustomFontViaPicker,
  kindleModalBookId,
  metaScraperBookId,
  openBookshelf,
  updateBookAppearance,
  updateBookStatusOrMeta,
} from "../store/bookStore";
import { SIP_BACKDROP } from "../utils/tokens";
import type {
  BookAudioState,
  BookBookmark,
  BookChatSession,
  BookLookupResponse,
  BookTocItem,
  MacOsVoiceItem,
} from "../types";
import { FONT_OPTIONS } from "../utils/fonts";
import { HIGHLIGHT_PALETTE, parseHighlightColor } from "../utils/textHighlights";
import { BookReadAlongBar } from "./BookReadAlongBar";
import {
  BookReaderInspector,
  type BookAiContextState,
  type BookSearchHit,
} from "./BookReaderInspector";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Ellipsis,
  Feather,
  Headphones,
  Highlighter,
  Ico,
  ImageIcon,
  Languages,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  PenLine,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Square,
  Upload,
  Volume2,
  Wifi,
  X,
} from "./Icons";
import { SipSpinner } from "./SipArt";
import { SipButton } from "./SipButton";
import { Splitter } from "./Splitter";

interface SelectionPayload {
  text: string;
  sentence: string;
  cfi: string;
  page: number;
  rect: { x: number; y: number; width: number; height: number };
}

interface TtsSentenceItem {
  id: string;
  text: string;
  cfi: string;
  page: number;
}

function truncateTitle(title: string, max = 20): string {
  const chars = Array.from(title || "");
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : title;
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function BookReaderWorkspace() {
  let webViewRef: WebViewRef | null = null;
  let webViewReady = false;
  let openedBookId = "";
  let progressTimer: ReturnType<typeof setTimeout> | null = null;
  let sessionTickTimer: ReturnType<typeof setInterval> | null = null;
  let pendingChapterResolver: ((text: string) => void) | null = null;
  let ttsPlayer: AudioPlayer | null = null;
  let ttsGen = 0;

  // ── Core Reader State ──────────────────────────────────────────────────────
  const hudVisible = signal(true);
  const focusMode = signal(false);
  const inspectorTab = signal<"ai" | "toc" | "notes" | "cards">("ai");
  const isPdf = signal(false);
  const pdfZoom = signal(1.0);
  const toc = signal<BookTocItem[]>([]);
  const bookmarks = signal<BookBookmark[]>([]);
  const chats = signal<BookChatSession[]>([]);
  const currentCfi = signal("");
  const currentPage = signal(1);
  const totalPages = signal(0);
  const currentFraction = signal(0);
  const currentChapter = signal("");
  const returnPoint = signal<{ cfi?: string; page?: number; label: string } | null>(null);
  const sessionSeconds = signal(0);
  const timerPopoverOpenAnchor = popupAnchor();
  const timerPopoverOpen = signal(false);
  const aaPopoverOpenAnchor = popupAnchor();
  const aaPopoverOpen = signal(false);
  const overflowOpenAnchor = popupAnchor();
  const overflowOpen = signal(false);

  // ── Search & AI Context ────────────────────────────────────────────────────
  const searchHits = signal<BookSearchHit[]>([]);
  const searchBusy = signal(false);
  const aiContext = signal<BookAiContextState | null>(null);
  let activeSearchId = 0;

  // ── EPUB3 SMIL Media Overlays & Local Audiobook Read-Along ─────────────────
  const readAlongOpen = signal(false);
  const smilAvailable = signal(false);
  const smilPlaying = signal(false);
  const smilRate = signal(1.0);
  const smilError = signal<string | null>(null);
  const bookAudioState = signal<BookAudioState | null>(null);

  // ── Anchored Selection Toolbar & Lookup/Translate Card ─────────────────────
  const selection = signal<SelectionPayload | null>(null);
  const noteInputOpen = signal(false);
  const noteDraft = signal("");
  const noteColor = signal("amber");
  const lookupOpen = signal(false);
  const lookupLoading = signal(false);
  const lookupResult = signal<BookLookupResponse | null>(null);
  const lookupEngine = signal<"google" | "ai">("google");
  const lookupTarget = signal("zh-CN");
  let translationRequest = 0;

  // ── Read-Aloud TTS Transport State ─────────────────────────────────────────
  const ttsOpen = signal(false);
  const ttsState = signal<"idle" | "loading" | "playing" | "paused" | "error">("idle");
  const ttsError = signal<string | null>(null);
  const ttsItems = signal<TtsSentenceItem[]>([]);
  const ttsIndex = signal(0);
  const ttsHasNextSection = signal(false);
  const ttsFollow = signal(true);
  const ttsAwayFromReader = signal(false);
  const ttsRate = signal(1.0);
  const ttsEngine = signal("edge");
  const ttsVoice = signal("zh-CN-XiaoxiaoNeural");
  const ttsVoicePopoverOpenAnchor = popupAnchor();
  const ttsVoicePopoverOpen = signal(false);
  const ttsSpeedPopoverOpenAnchor = popupAnchor();
  const ttsSpeedPopoverOpen = signal(false);
  const macVoices = signal<MacOsVoiceItem[]>([]);
  const auditionBusy = signal<string | null>(null);
  let auditionPlayer: AudioPlayer | null = null;

  let lastEscTick = escapeDismissTick();

  const detail = computed(() => activeBookDetail());
  const book = computed(() => detail()?.book ?? null);

  function postToCanvas(payload: Record<string, unknown>) {
    if (!webViewRef || !webViewReady) return;
    try {
      webViewRef.postMessage(JSON.stringify(payload));
    } catch {
      // ignore disposed WebView
    }
  }

  function bookHighlightPayloads(bookId: string) {
    return highlights()
      .filter((h) => h.sourceKind === "book" && h.sourceId === bookId)
      .map((h) => {
        let locationCfi = "";
        let locationPage = 0;
        if (h.sourceUrl.startsWith("sip://book/")) {
          const qs = h.sourceUrl.split("?")[1] || "";
          const params = new URLSearchParams(qs);
          locationCfi = params.get("cfi") || "";
          locationPage = Number(params.get("page")) || 0;
        }
        return {
          id: h.id,
          quoteOrig: h.quoteOrig,
          colorId: parseHighlightColor(h.color, h.note).id,
          locationCfi,
          locationPage,
        };
      });
  }

  function openCurrentBookInCanvas() {
    const d = detail();
    if (!d || !webViewReady || !webViewRef) return;
    openedBookId = d.book.id;
    bookmarks.set(d.bookmarks);
    chats.set(d.chats);
    currentCfi.set(d.book.lastCfi || "");
    currentPage.set(d.book.lastPage || 1);
    totalPages.set(d.book.totalPages || 0);
    currentFraction.set(d.book.progressFraction || 0);
    currentChapter.set(d.book.currentChapter || "");
    lookupEngine.set(d.appearance.translateEngine || "google");
    lookupTarget.set(d.appearance.translateTo || "zh-CN");
    sessionSeconds.set(0);
    selection.set(null);
    lookupOpen.set(false);
    returnPoint.set(null);
    aiContext.set(null);

    const srv = bookServer();
    const app = bookAppearance();
    const customFont = app.customFonts.find((f) => f.name === app.fontFamily);
    postToCanvas({
      type: "openBook",
      bookId: d.book.id,
      url: d.bookUrl,
      format: d.book.format,
      fileName: d.book.fileName,
      initialCfi: d.book.lastCfi || undefined,
      initialPage: d.book.lastPage || 1,
      initialFraction: d.book.progressFraction || 0,
      pdfZoom: pdfZoom(),
      appearance: {
        ...app,
        customFontName: customFont?.name,
        customFontUrl: customFont && srv ? `${srv.baseUrl}/fonts/custom/${encodeURIComponent(customFont.id)}` : undefined,
      },
      highlights: bookHighlightPayloads(d.book.id),
    });
  }

  // Sync book change into WebView
  effect(() => {
    const d = detail();
    if (d && webViewReady && d.book.id !== openedBookId) {
      openCurrentBookInCanvas();
    }
  });

  // Sync appearance changes live into WebView
  effect(() => {
    const app = bookAppearance();
    const srv = bookServer();
    const customFont = app.customFonts.find((f) => f.name === app.fontFamily);
    if (webViewReady && openedBookId) {
      postToCanvas({
        type: "setAppearance",
        appearance: {
          ...app,
          customFontName: customFont?.name,
          customFontUrl:
            customFont && srv
              ? `${srv.baseUrl}/fonts/custom/${encodeURIComponent(customFont.id)}`
              : undefined,
        },
      });
    }
  });

  // Sync highlights changes live into WebView
  effect(() => {
    const b = book();
    const _all = highlights();
    void _all;
    if (b && webViewReady && openedBookId === b.id) {
      postToCanvas({
        type: "syncHighlights",
        items: bookHighlightPayloads(b.id),
      });
    }
  });

  // Handle external deep-link jumps (from HighlightsView / VocabView)
  effect(() => {
    const req = bookJumpRequest();
    if (req.seq > 0 && webViewReady && openedBookId) {
      if (req.cfi) postToCanvas({ type: "navigate", action: "gotoCfi", target: req.cfi });
      else if (req.page) postToCanvas({ type: "navigate", action: "gotoPage", target: req.page });
    }
  });

  // Dismiss popovers on Escape
  effect(() => {
    const t = escapeDismissTick();
    if (t !== lastEscTick) {
      lastEscTick = t;
      aaPopoverOpen.set(false);
      timerPopoverOpen.set(false);
      overflowOpen.set(false);
      ttsVoicePopoverOpen.set(false);
      ttsSpeedPopoverOpen.set(false);
      selection.set(null);
      lookupOpen.set(false);
      noteInputOpen.set(false);
      postToCanvas({ type: "clearSelection" });
    }
  });

  // Reading timer ticker (every 1s, persists every 30s)
  sessionTickTimer = setInterval(() => {
    if (!book()) return;
    sessionSeconds.update((s) => s + 1);
    if (sessionSeconds() % 30 === 0) {
      const b = book();
      if (b) {
        void sipApi.saveBookProgress({
          id: b.id,
          cfi: currentCfi(),
          fraction: currentFraction(),
          page: currentPage(),
          totalPages: totalPages(),
          chapter: currentChapter(),
          addSeconds: 30,
        });
      }
    }
  }, 1000);

  cleanup(() => {
    if (sessionTickTimer) clearInterval(sessionTickTimer);
    if (progressTimer) clearTimeout(progressTimer);
    stopTtsPlayback();
    stopAudition();
  });

  // ── Handle WebView Canvas Messages ─────────────────────────────────────────
  function handleWebViewMessage(e: { data: string }) {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(e.data) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = String(msg.type || "");
    if (type === "ready") {
      webViewReady = true;
      openCurrentBookInCanvas();
      return;
    }
    if (type === "mediaOverlayReady") {
      const avail = Boolean(msg.available);
      smilAvailable.set(avail);
      smilPlaying.set(false);
      smilError.set(null);
      if (avail) readAlongOpen.set(true);
      return;
    }
    if (type === "mediaOverlayState") {
      smilAvailable.set(Boolean(msg.available));
      smilPlaying.set(Boolean(msg.playing));
      if (typeof msg.rate === "number" && msg.rate > 0) smilRate.set(msg.rate);
      smilError.set(typeof msg.error === "string" && msg.error ? msg.error : null);
      return;
    }
    if (type === "bookLoaded") {
      bookAudioState.set(activeBookDetail()?.audioState ?? null);
      isPdf.set(Boolean(msg.isPdf));
      toc.set(Array.isArray(msg.toc) ? (msg.toc as BookTocItem[]) : []);
      const pc = Number(msg.pageCount || 0);
      if (pc > 0) totalPages.set(pc);
      const b = book();
      const meta = (msg.metadata || {}) as { title?: string; author?: string; language?: string };
      if (b) {
        if ((!b.author && meta.author) || (b.title === b.fileName && meta.title)) {
          void updateBookStatusOrMeta(b.id, {
            title: b.title === b.fileName && meta.title ? meta.title : undefined,
            author: !b.author && meta.author ? meta.author : undefined,
          });
        }
        const coverUrl = typeof msg.coverDataUrl === "string" ? msg.coverDataUrl : "";
        if (!b.coverPath && coverUrl.startsWith("data:image/")) {
          void sipApi.saveBookCover(b.id, coverUrl).then(() => {
            coverCacheBust.update((n) => n + 1);
          });
        }
      }
      // Prepare default AI context automatically (full PDF or current page)
      postToCanvas({ type: "extractAiContext", mode: msg.isPdf ? "pdfFull" : "page" });
      return;
    }
    if (type === "relocate") {
      const cfi = String(msg.cfi || "");
      const frac = Number(msg.fraction || 0);
      const pg = Number(msg.page || 1);
      const tp = Number(msg.totalPages || 0);
      const ch = String(msg.chapterTitle || "");
      currentCfi.set(cfi);
      currentFraction.set(frac);
      currentPage.set(pg);
      if (tp > 0) totalPages.set(tp);
      if (ch) currentChapter.set(ch);

      // If TTS is playing and user manually browsed elsewhere, decouple viewport follow
      const reason = String(msg.reason || "");
      if (ttsOpen() && ttsState() === "playing" && reason !== "tts-follow") {
        const activeItem = ttsItems()[ttsIndex()];
        if (activeItem && activeItem.page !== pg) {
          ttsFollow.set(false);
          ttsAwayFromReader.set(true);
        }
      }

      // Refresh page AI context if no active selection override
      if (!isPdf() && aiContext()?.kind !== "selection") {
        postToCanvas({ type: "extractAiContext", mode: "page" });
      }

      const b = book();
      if (b) {
        books.update((list) =>
          list.map((x) =>
            x.id === b.id
              ? {
                  ...x,
                  lastCfi: cfi,
                  progressFraction: frac,
                  lastPage: pg,
                  totalPages: tp > 0 ? tp : x.totalPages,
                  currentChapter: ch || x.currentChapter,
                  status: frac >= 0.985 ? "finished" : "reading",
                  lastReadAt: Date.now(),
                }
              : x
          )
        );
        if (progressTimer) clearTimeout(progressTimer);
        progressTimer = setTimeout(() => {
          void sipApi.saveBookProgress({
            id: b.id,
            cfi,
            fraction: frac,
            page: pg,
            totalPages: tp,
            chapter: ch,
            addSeconds: 0,
          });
        }, 700);
      }
      return;
    }
    if (type === "selection") {
      const sel: SelectionPayload = {
        text: String(msg.text || ""),
        sentence: String(msg.sentence || msg.text || ""),
        cfi: String(msg.cfi || currentCfi()),
        page: Number(msg.page || currentPage()),
        rect: (msg.rect as SelectionPayload["rect"]) || { x: 240, y: 180, width: 120, height: 24 },
      };
      if (!sel.text) return;
      selection.set(sel);
      noteInputOpen.set(false);
      lookupOpen.set(false);
      lookupResult.set(null);
      translationRequest++;

      // If AI sidebar is already open, silently replace pending context (never auto-send!)
      if (inspectorVisible() && inspectorTab() === "ai") {
        aiContext.set({
          kind: "selection",
          label: `选文 · 第 ${sel.page} 页`,
          text: sel.text,
          sourceChars: sel.text.length,
          cfi: sel.cfi,
          page: sel.page,
        });
      }
      return;
    }
    if (type === "selectionCleared") {
      if (!noteInputOpen() && !lookupOpen()) {
        selection.set(null);
      }
      return;
    }
    if (type === "highlightClick") {
      inspectorTab.set("notes");
      inspectorVisible.set(true);
      return;
    }
    if (type === "searchResults") {
      if (Number(msg.requestId) === activeSearchId) {
        searchHits.set(Array.isArray(msg.hits) ? (msg.hits as BookSearchHit[]) : []);
        searchBusy.set(false);
      }
      return;
    }
    if (type === "aiContextReady") {
      const text = String(msg.text || "");
      if (pendingChapterResolver) {
        const res = pendingChapterResolver;
        pendingChapterResolver = null;
        res(text);
      }
      if (aiContext()?.kind !== "selection" && text.trim()) {
        aiContext.set({
          kind: (msg.kind as BookAiContextState["kind"]) || "page",
          label: String(msg.label || "当前页"),
          text,
          sourceChars: Number(msg.sourceChars || text.length),
          cfi: String(msg.cfi || currentCfi()),
          page: Number(msg.page || currentPage()),
        });
      }
      return;
    }
    if (type === "ttsItemsReady") {
      const items = (Array.isArray(msg.items) ? msg.items : []) as TtsSentenceItem[];
      ttsHasNextSection.set(Boolean(msg.hasNext));
      if (!items.length) {
        ttsState.set("idle");
        notify("当前页没有可朗读的文字内容");
        return;
      }
      ttsItems.set(items);
      ttsIndex.set(0);
      ttsFollow.set(true);
      ttsAwayFromReader.set(false);
      void playTtsAtIndex(0);
      return;
    }
    if (type === "tapZone") {
      if (focusMode()) hudVisible.update((v) => !v);
      return;
    }
    if (type === "pdfZoomChanged") {
      pdfZoom.set(Number(msg.zoom || 1.0));
      return;
    }
    if (type === "error") {
      notify(String(msg.message || "书籍渲染出错"), "error");
    }
  }

  // ── Navigation Helpers ─────────────────────────────────────────────────────
  function jumpTo(opts: { cfi?: string; href?: string; page?: number; saveReturnPoint?: boolean }) {
    if (opts.saveReturnPoint && !returnPoint()) {
      returnPoint.set({
        cfi: currentCfi() || undefined,
        page: currentPage(),
        label: currentChapter() || `第 ${currentPage()} 页`,
      });
    }
    if (opts.href) postToCanvas({ type: "navigate", action: "gotoHref", target: opts.href });
    else if (opts.cfi) postToCanvas({ type: "navigate", action: "gotoCfi", target: opts.cfi });
    else if (opts.page) postToCanvas({ type: "navigate", action: "gotoPage", target: opts.page });
  }

  function returnToOrigin() {
    const rp = returnPoint();
    returnPoint.set(null);
    if (!rp) return;
    if (rp.cfi) postToCanvas({ type: "navigate", action: "gotoCfi", target: rp.cfi });
    else if (rp.page) postToCanvas({ type: "navigate", action: "gotoPage", target: rp.page });
  }

  // ── Selection Actions: Highlight / Note / Lookup / AI / Poster / ReadAloud ─
  async function saveSelectionHighlight(colorId: string, customNote = "") {
    const sel = selection();
    const b = book();
    if (!sel || !b) return;
    const deepLink = `sip://book/${encodeURIComponent(b.id)}?cfi=${encodeURIComponent(sel.cfi)}&page=${sel.page}`;
    const colDef = HIGHLIGHT_PALETTE.find((p) => p.id === colorId) ?? HIGHLIGHT_PALETTE[0];
    const created = await saveHighlight({
      sourceKind: "book",
      sourceId: b.id,
      sourceTitle: b.title,
      sourceAuthor: b.author || "电子书",
      sourceUrl: deepLink,
      quoteOrig: sel.text,
      quoteZh: "",
      note: customNote.trim(),
      color: colDef.id,
      timeLabel: currentChapter() ? `${currentChapter()} · 第 ${sel.page} 页` : `第 ${sel.page} 页`,
    });
    if (created) {
      books.update((list) =>
        list.map((x) => (x.id === b.id ? { ...x, highlightCount: x.highlightCount + 1 } : x))
      );
      noteInputOpen.set(false);
      noteDraft.set("");
      selection.set(null);
      postToCanvas({ type: "clearSelection" });
    }
  }

  async function runLookup(overrideEngine?: "google" | "ai", overrideTarget?: string) {
    const sel = selection();
    if (!sel || !translateTool.enabled()) return;
    const ticket = ++translationRequest;
    const eng = overrideEngine ?? lookupEngine();
    const tgt = overrideTarget ?? lookupTarget();
    lookupEngine.set(eng);
    lookupTarget.set(tgt);
    lookupOpen.set(true);
    noteInputOpen.set(false);
    lookupLoading.set(true);
    lookupResult.set(null);
    try {
      const res = await sipApi.bookLookup({
        text: sel.text,
        translateOnly: true,
        target: tgt,
        engine: eng,
      });
      if(ticket === translationRequest) lookupResult.set(res);
    } catch (e) {
      if(ticket === translationRequest) notify("暂时无法翻译，请重试", "error");
    } finally {
      if(ticket === translationRequest) lookupLoading.set(false);
    }
  }

  // ── Read-Aloud TTS Transport Controller ────────────────────────────────────
  function stopTtsPlayback() {
    ttsGen++;
    if (ttsPlayer) {
      try { ttsPlayer.pause(); ttsPlayer.dispose(); } catch {}
      ttsPlayer = null;
    }
    postToCanvas({ type: "ttsClear" });
    ttsState.set("idle");
  }

  function stopAudition() {
    if (auditionPlayer) {
      try { auditionPlayer.pause(); auditionPlayer.dispose(); } catch {}
      auditionPlayer = null;
    }
    auditionBusy.set(null);
  }

  async function playTtsAtIndex(idx: number) {
    const items = ttsItems();
    const item = items[idx];
    if (!item) {
      if (ttsHasNextSection() && ttsFollow()) {
        ttsState.set("loading");
        postToCanvas({ type: "ttsExtract", scope: "nextSection" });
      } else {
        postToCanvas({ type: "ttsClear" });
        ttsState.set("idle");
      }
      return;
    }
    const myGen = ++ttsGen;
    if (ttsPlayer) {
      try { ttsPlayer.pause(); ttsPlayer.dispose(); } catch {}
      ttsPlayer = null;
    }
    ttsIndex.set(idx);
    ttsError.set(null);
    ttsState.set("loading");
    try {
      const preset = unifiedSettings()?.ttsPresets?.find((p) => p.id === ttsEngine());
      const res = await sipApi.synthesizeBookTts({
        text: item.text,
        engine: ttsEngine(),
        voice: ttsVoice(),
        rate: ttsRate(),
        protocol: preset?.protocol,
        model: preset?.model,
        baseUrl: preset?.baseUrl,
        resource: preset?.resource ?? undefined,
      });
      if (myGen !== ttsGen) return;
      const audioPath = res.filePath || res.path;
      if (!audioPath) throw new Error("未返回音频文件");
      const player = new AudioPlayer(`file://${audioPath}`, { rate: ttsRate() });
      ttsPlayer = player;
      player.on("end", () => {
        if (myGen !== ttsGen) return;
        void playTtsAtIndex(idx + 1);
      });
      player.on("error", (err) => {
        if (myGen !== ttsGen) return;
        ttsState.set("error");
        ttsError.set(err.message || "播放失败");
      });
      postToCanvas({
        type: "ttsHighlight",
        cfi: item.cfi,
        page: item.page,
        text: item.text,
        follow: ttsFollow(),
      });
      await player.play();
      if (myGen !== ttsGen) return;
      ttsState.set("playing");
    } catch (e) {
      if (myGen !== ttsGen) return;
      ttsState.set("error");
      ttsError.set(String(e));
    }
  }

  function startReadAloud(scope: "currentPage" | "selection" = "currentPage") {
    ttsOpen.set(true);
    ttsError.set(null);
    ttsState.set("loading");
    postToCanvas({ type: "ttsExtract", scope });
  }

  function toggleTtsPlayPause() {
    if (ttsState() === "playing") {
      ttsPlayer?.pause();
      ttsState.set("paused");
    } else if (ttsState() === "paused" && ttsPlayer) {
      void ttsPlayer.play();
      ttsState.set("playing");
    } else if (ttsItems().length > 0) {
      void playTtsAtIndex(ttsIndex());
    } else {
      startReadAloud("currentPage");
    }
  }

  async function auditionVoice(engine: string, voice: string) {
    stopAudition();
    const key = `${engine}:${voice}`;
    auditionBusy.set(key);
    try {
      const preset = unifiedSettings()?.ttsPresets?.find((p) => p.id === engine);
      const res = await sipApi.synthesizeBookTts({
        text: "细品慢读，不离开书页，留下一条真正有用的笔记。",
        engine,
        voice,
        rate: 1.0,
        protocol: preset?.protocol,
        model: preset?.model,
        baseUrl: preset?.baseUrl,
        resource: preset?.resource ?? undefined,
      });
      const p = res.filePath || res.path;
      if (p) {
        const pl = new AudioPlayer(`file://${p}`);
        auditionPlayer = pl;
        pl.on("end", () => auditionBusy.set(null));
        await pl.play();
      }
    } catch (e) {
      notify(`试听失败：${String(e)}`, "error");
      auditionBusy.set(null);
    }
  }

  const activeTheme = computed(
    () => BOOK_THEMES.find((t) => t.id === bookAppearance().theme) ?? BOOK_THEMES[2]
  );

  return (
    <View class="flex-1 flex-row overflow-hidden" style={{ backgroundColor: activeTheme().bg }}>
      {/* Main Book Reading Column */}
      <View class="flex-1 min-w-0 flex-col overflow-hidden relative">
        {/* Top Quiet HUD */}
        <If when={hudVisible()}>
          <View
            desktop={{ windowDrag: true }}
            class="flex-row items-center justify-between px-4 border-b"
            style={{
              height: 48,
              paddingLeft: sidebarVisible() ? 14 : 80,
              backgroundColor: activeTheme().dark ? "rgba(24,26,27,0.96)" : "rgba(255,255,255,0.94)",
              borderColor: activeTheme().border,
            }}
          >
            {/* Left: Back + Sidebar + Short Title */}
            <View class="flex-row items-center gap-2 min-w-0">
              <View
                onPress={() => {
                  stopTtsPlayback();
                  openBookshelf("all");
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="flex-row items-center gap-1 rounded-lg px-2 py-1.5 hover:bg-black/5 dark:hover:bg-white/10 active:opacity-75"
              >
                <Ico icon={ArrowLeft} size={14} class="text-[#55524C] dark:text-[#C5C0B6]" />
                <Text class="text-[12.5px] font-medium text-[#55524C] dark:text-[#C5C0B6]">电子书架</Text>
              </View>
              <View
                onPress={() => sidebarVisible.update((v) => !v)}
                role="button"
                style={{ cursor: "pointer" }}
                class="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 active:opacity-75"
              >
                <Ico
                  icon={sidebarVisible() ? PanelLeftClose : PanelLeftOpen}
                  size={14}
                  class="text-[#75716B] dark:text-[#96928B]"
                />
              </View>
              <Text
                class="text-[13.5px] font-semibold"
                style={{ color: activeTheme().text }}
              >
                {truncateTitle(book()?.title ?? "正在加载…", 18)}
              </Text>
              <If when={Boolean(book()?.format)}>
                <View class="rounded bg-black/5 dark:bg-white/10 px-1.5 py-0.5">
                  <Text class="text-[10px] font-semibold uppercase text-[#75716B]">
                    {book()?.format}
                  </Text>
                </View>
              </If>
            </View>

            {/* Right: PDF Zoom, Timer, Search, TTS, Aa, Inspector, Overflow */}
            <View class="flex-row items-center gap-1.5">
              {/* PDF Independent Zoom Controls (50% - 300%) */}
              <If when={isPdf()}>
                <View class="flex-row items-center rounded-lg border border-[#E4E0D8] dark:border-[#32302B] bg-black/[0.03] dark:bg-white/[0.05] px-1 h-7">
                  <View
                    onPress={() => {
                      const next = Math.max(0.5, Number((pdfZoom() - 0.25).toFixed(2)));
                      pdfZoom.set(next);
                      postToCanvas({ type: "setPdfZoom", zoom: next });
                    }}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="px-1.5 py-0.5 hover:bg-black/5 rounded"
                  >
                    <Text class="text-[13px] font-semibold text-[#55524C] dark:text-[#C5C0B6]">−</Text>
                  </View>
                  <View
                    onPress={() => {
                      pdfZoom.set(1.0);
                      postToCanvas({ type: "setPdfZoom", zoom: 1.0 });
                    }}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="px-1.5 py-0.5"
                  >
                    <Text class="text-[11px] font-medium text-[#55524C] dark:text-[#C5C0B6]">
                      {Math.round(pdfZoom() * 100)}%
                    </Text>
                  </View>
                  <View
                    onPress={() => {
                      const next = Math.min(3.0, Number((pdfZoom() + 0.25).toFixed(2)));
                      pdfZoom.set(next);
                      postToCanvas({ type: "setPdfZoom", zoom: next });
                    }}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="px-1.5 py-0.5 hover:bg-black/5 rounded"
                  >
                    <Text class="text-[13px] font-semibold text-[#55524C] dark:text-[#C5C0B6]">+</Text>
                  </View>
                </View>
              </If>

              {/* Reading Timer Pill */}
              <View ref={timerPopoverOpenAnchor.ref}
                onPress={() => {
                  timerPopoverOpen.update((v) => !v);
                  aaPopoverOpen.set(false);
                  overflowOpen.set(false);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="flex-row items-center gap-1 rounded-lg px-2 h-7 hover:bg-black/5 dark:hover:bg-white/10 active:opacity-75"
              >
                <Ico icon={Clock} size={12.5} class="text-[#75716B]" />
                <Text class="text-[11.5px] font-medium text-[#66625B] dark:text-[#B5B1AA]">
                  {formatTimer(sessionSeconds())}
                </Text>
              </View>

              {/* Book Search */}
              <View
                onPress={() => {
                  inspectorTab.set("toc");
                  inspectorVisible.set(true);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="h-7 w-7 rounded-lg items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 active:opacity-75"
              >
                <Ico icon={Search} size={14} class="text-[#55524C] dark:text-[#C5C0B6]" />
              </View>

              {/* EPUB3 SMIL / Local Audiobook Read-Along */}
              <View
                onPress={() => {
                  const next = !readAlongOpen();
                  readAlongOpen.set(next);
                  if (next) {
                    ttsOpen.set(false);
                    stopTtsPlayback();
                    if (!bookAudioState() && activeBookDetail()?.audioState) {
                      bookAudioState.set(activeBookDetail()!.audioState!);
                    }
                  } else if (smilPlaying()) {
                    postToCanvas({ type: "mediaOverlayPause" });
                  }
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  readAlongOpen() || smilAvailable() || bookAudioState()?.attached
                    ? "h-7 px-2 rounded-lg bg-[#E96F1A]/10 flex-row items-center gap-1 hover:bg-[#E96F1A]/16 active:opacity-75"
                    : "h-7 w-7 rounded-lg items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 active:opacity-75"
                }
              >
                <Ico
                  icon={Headphones}
                  size={13.5}
                  class={
                    readAlongOpen() || smilPlaying() || bookAudioState()?.attached
                      ? SIP_ACCENT.text
                      : "text-[#55524C] dark:text-[#C5C0B6]"
                  }
                />
                <If when={smilAvailable() || bookAudioState()?.attached}>
                  <Text class="text-[11px] font-semibold text-[#AF490C] dark:text-[#FFA45C]">
                    {smilAvailable() ? "SMIL" : "有声"}
                  </Text>
                </If>
              </View>

              {/* Read-Aloud TTS */}
              <View
                onPress={() => {
                  if (ttsOpen()) {
                    stopTtsPlayback();
                    ttsOpen.set(false);
                  } else {
                    startReadAloud("currentPage");
                  }
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  ttsOpen()
                    ? "h-7 px-2 rounded-lg bg-[#E96F1A]/12 flex-row items-center gap-1"
                    : "h-7 w-7 rounded-lg items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 active:opacity-75"
                }
              >
                <Ico
                  icon={Volume2}
                  size={14}
                  class={ttsOpen() ? SIP_ACCENT.text : "text-[#55524C] dark:text-[#C5C0B6]"}
                />
                <If when={ttsOpen()}>
                  <Text class="text-[11px] font-semibold text-[#AF490C] dark:text-[#FFA45C]">朗读中</Text>
                </If>
              </View>

              {/* Aa Appearance & Typography */}
              <View ref={aaPopoverOpenAnchor.ref}
                onPress={() => {
                  aaPopoverOpen.update((v) => !v);
                  timerPopoverOpen.set(false);
                  overflowOpen.set(false);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  aaPopoverOpen()
                    ? "h-7 px-2 rounded-lg bg-[#181715] dark:bg-[#F5F4F0] items-center justify-center"
                    : "h-7 px-2 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 items-center justify-center active:opacity-75"
                }
              >
                <Text
                  class={
                    aaPopoverOpen()
                      ? "text-[12.5px] font-semibold text-white dark:text-[#181715]"
                      : "text-[12.5px] font-semibold text-[#55524C] dark:text-[#C5C0B6]"
                  }
                >
                  Aa
                </Text>
              </View>

              {/* Toggle Right 4-Tab Inspector */}
              <View
                onPress={() => inspectorVisible.update((v) => !v)}
                role="button"
                style={{ cursor: "pointer" }}
                class="h-7 w-7 rounded-lg items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 active:opacity-75"
              >
                <Ico
                  icon={inspectorVisible() ? PanelRightClose : PanelRightOpen}
                  size={14}
                  class="text-[#55524C] dark:text-[#C5C0B6]"
                />
              </View>

              {/* Reader Overflow */}
              <View ref={overflowOpenAnchor.ref}
                onPress={() => {
                  overflowOpen.update((v) => !v);
                  aaPopoverOpen.set(false);
                  timerPopoverOpen.set(false);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="h-7 w-7 rounded-lg items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 active:opacity-75"
              >
                <Ico icon={Ellipsis} size={14} class="text-[#55524C] dark:text-[#C5C0B6]" />
              </View>
            </View>
          </View>
        </If>

        {/* EPUB3 SMIL & Local Audiobook Read-Along Bar */}
        <BookReadAlongBar
          bookId={() => book()?.id ?? ""}
          bookTitle={() => book()?.title ?? ""}
          open={readAlongOpen}
          onClose={() => readAlongOpen.set(false)}
          smilAvailable={smilAvailable}
          smilPlaying={smilPlaying}
          smilRate={smilRate}
          smilError={smilError}
          onSmilCommand={(cmd) => postToCanvas(cmd)}
          audioState={bookAudioState}
          onAudioStateChange={(next) => bookAudioState.set(next)}
          currentFraction={currentFraction}
          onSyncBookToFraction={(frac) =>
            postToCanvas({ type: "navigate", action: "gotoFraction", target: frac })
          }
        />

        {/* Floating Read-Aloud Transport Pill with Native macOS HUD Vibrancy */}
        <If when={ttsOpen()}>
          <View
            macos={SIP_BACKDROP.hud}
            class="px-4 py-2 border-b border-black/[0.06] dark:border-white/[0.08] bg-[#FAF9F6]/88 dark:bg-[#181716]/88 flex-row items-center justify-between gap-3"
          >
            <View class="flex-row items-center gap-2">
              <View ref={ttsVoicePopoverOpenAnchor.ref}
                onPress={() => {
                  ttsVoicePopoverOpen.update((v) => !v);
                  ttsSpeedPopoverOpen.set(false);
                  if (macVoices().length === 0) {
                    void sipApi.listMacOsVoices().then((r) => macVoices.set(r.voices));
                  }
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="flex-row items-center gap-1.5 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#22201D] px-2.5 h-8 hover:bg-[#F3F1EC]"
              >
                <Ico icon={Headphones} size={12.5} class={SIP_ACCENT.icon} />
                <Text class="text-[12px] font-medium text-[#181715] dark:text-[#F5F4F0]">
                  {ttsEngine() === "edge"
                    ? "Edge · 晓晓"
                    : ttsEngine() === "macos"
                    ? `Mac · ${ttsVoice() || "系统"}`
                    : `${ttsEngine()} · ${ttsVoice().slice(0, 12)}`}
                </Text>
              </View>

              <View
                onPress={() => void playTtsAtIndex(Math.max(0, ttsIndex() - 1))}
                role="button"
                style={{ cursor: "pointer" }}
                class="h-8 w-8 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#22201D] items-center justify-center hover:bg-[#F3F1EC]"
              >
                <Ico icon={ChevronLeft} size={14} class="text-[#35332E] dark:text-[#D4D0C8]" />
              </View>

              <View
                onPress={toggleTtsPlayPause}
                role="button"
                style={{ cursor: "pointer" }}
                class="h-8 px-3 rounded-lg bg-[#181715] dark:bg-[#F5F4F0] flex-row items-center gap-1.5 active:opacity-80"
              >
                <If
                  when={ttsState() === "loading"}
                  else={
                    <Ico
                      icon={ttsState() === "playing" ? Pause : Play}
                      size={13}
                      class="text-white dark:text-[#181715]"
                    />
                  }
                >
                  <SipSpinner size={12} color="#FAF5EC" />
                </If>
                <Text class="text-[12px] font-medium text-white dark:text-[#181715]">
                  {ttsState() === "playing" ? "暂停" : ttsState() === "loading" ? "合成中" : "继续"}
                </Text>
              </View>

              <View
                onPress={() => void playTtsAtIndex(ttsIndex() + 1)}
                role="button"
                style={{ cursor: "pointer" }}
                class="h-8 w-8 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#22201D] items-center justify-center hover:bg-[#F3F1EC]"
              >
                <Ico icon={ChevronRight} size={14} class="text-[#35332E] dark:text-[#D4D0C8]" />
              </View>

              <View ref={ttsSpeedPopoverOpenAnchor.ref}
                onPress={() => {
                  ttsSpeedPopoverOpen.update((v) => !v);
                  ttsVoicePopoverOpen.set(false);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="h-8 px-2.5 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#22201D] items-center justify-center"
              >
                <Text class="text-[12px] font-medium text-[#35332E] dark:text-[#D4D0C8]">
                  {ttsRate().toFixed(2).replace(/\.00$/, "")}x
                </Text>
              </View>
            </View>

            {/* Current Sentence Preview & Viewport Decoupled Recovery */}
            <View class="flex-1 min-w-0 flex-row items-center justify-end gap-2">
              <If when={Boolean(ttsError())}>
                <Text class="line-clamp-1 text-[11.5px] text-[#B91C1C]">{ttsError()}</Text>
              </If>
              <If when={!ttsError() && ttsItems()[ttsIndex()]}>
                <Text class="line-clamp-1 text-[11.5px] text-[#75716B] flex-1 min-w-0">
                  {ttsItems()[ttsIndex()]?.text}
                </Text>
              </If>
              <If when={ttsAwayFromReader()}>
                <SipButton
                  label="回到朗读处"
                  variant="secondary"
                  onPress={() => {
                    const it = ttsItems()[ttsIndex()];
                    ttsFollow.set(true);
                    ttsAwayFromReader.set(false);
                    if (it?.cfi) postToCanvas({ type: "navigate", action: "gotoCfi", target: it.cfi });
                    else if (it?.page) postToCanvas({ type: "navigate", action: "gotoPage", target: it.page });
                  }}
                />
                <SipButton
                  label="从当前页读"
                  variant="secondary"
                  onPress={() => startReadAloud("currentPage")}
                />
              </If>
              <View
                onPress={() => {
                  stopTtsPlayback();
                  ttsOpen.set(false);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="h-8 w-8 rounded-lg items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
              >
                <Ico icon={X} size={14} class="text-[#75716B]" />
              </View>
            </View>
          </View>
        </If>

        {/* Native WKWebView Book Rendering Canvas */}
        <View class="flex-1 relative overflow-hidden">
          <If
            when={Boolean(detail()?.engineUrl) && !activeBookLoading()}
            else={
              <View class="flex-1 items-center justify-center gap-3">
                <SipSpinner size={24} />
                <Text class="text-[13px] text-[#8E8A84]">正在准备书页引擎…</Text>
              </View>
            }
          >
            <WebView
              ref={(r) => {
                webViewRef = r;
              }}
              src={detail()!.engineUrl}
              onMessage={handleWebViewMessage}
              class="flex-1 w-full h-full"
            />
          </If>

          {/* Anchored Selection Toolbar & In-Place Lookup/Translate Card */}
          <If when={selection()}>
            {(sel) => {
              const top = () => Math.max(12, Math.min(440, sel().rect.y > 140 ? sel().rect.y - 54 : sel().rect.y + sel().rect.height + 12));
              const left = () => Math.max(16, Math.min(460, sel().rect.x));
              return (
                <View
                  class="absolute rounded-xl border border-black/[0.09] dark:border-white/[0.11] bg-white/92 dark:bg-[#1B1A18]/92 shadow-2xl"
                  style={{
                    top: top(),
                    left: left(),
                    maxWidth: lookupOpen() ? 420 : 460,
                    minWidth: lookupOpen() ? 340 : 280,
                    zIndex: 30,
                  }}
                >
                  {/* Default Selection Toolbar */}
                  <If when={!lookupOpen()}>
                    <View class="p-2 gap-2">
                      <View class="flex-row items-center gap-1.5 flex-wrap">
                        {HIGHLIGHT_PALETTE.map((c) => (
                          <View
                            onPress={() => void saveSelectionHighlight(c.id)}
                            role="button"
                            style={{
                              cursor: "pointer",
                              width: 22,
                              height: 22,
                              borderRadius: 99,
                              backgroundColor: c.dot,
                            }}
                            class="hover:opacity-85 active:opacity-65"
                          />
                        ))}
                        <View class="w-[1px] h-4 bg-[#E6E2D9] dark:bg-[#32302B] mx-0.5" />
                        <View
                          onPress={() => noteInputOpen.update((v) => !v)}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="flex-row items-center gap-1 rounded-lg px-2 py-1 hover:bg-[#F3F1EC] dark:hover:bg-[#262522]"
                        >
                          <Ico icon={PenLine} size={12} class="text-[#35332E] dark:text-[#D4D0C8]" />
                          <Text class="text-[11.5px] text-[#35332E] dark:text-[#D4D0C8]">批注</Text>
                        </View>
                        <If when={wordCardsEnabled() && !!englishTerm(sel().text)}>
                          <View role="button" testID="book-word" style={{cursor:"pointer"}}
                            class="rounded-lg px-2 py-1 hover:bg-[#F3F1EC] dark:hover:bg-[#262522]"
                            onPress={()=>{
                              const item = sel(), b = book();
                              if(!b)return;
                              openWordCard({episodeId:"",episodeTitle:`《${b.title}》`,local:true,
                                showTitle:`sip://book/${encodeURIComponent(b.id)}?cfi=${encodeURIComponent(item.cfi)}&page=${item.page}`,
                                sentence:item.sentence||item.text,start:0,end:0},item.text);
                              selection.set(null);
                              postToCanvas({type:"clearSelection"});
                            }}>
                            <Text class="text-[11.5px] text-[#AF490C] dark:text-[#FFA45C]">查词</Text>
                          </View>
                        </If>
                        <If when={translateTool.enabled()}>
                        <View testID="book-translate"
                          onPress={() => void runLookup()}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="flex-row items-center gap-1 rounded-lg px-2 py-1 hover:bg-[#F3F1EC] dark:hover:bg-[#262522]"
                        >
                          <Ico icon={Languages} size={12} class="text-[#35332E] dark:text-[#D4D0C8]" />
                          <Text class="text-[11.5px] text-[#35332E] dark:text-[#D4D0C8]">翻译</Text>
                        </View>
                        </If>
                        <View
                          onPress={() => {
                            aiContext.set({
                              kind: "selection",
                              label: `选文 · 第 ${sel().page} 页`,
                              text: sel().text,
                              sourceChars: sel().text.length,
                              cfi: sel().cfi,
                              page: sel().page,
                            });
                            inspectorTab.set("ai");
                            inspectorVisible.set(true);
                            selection.set(null);
                          }}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="flex-row items-center gap-1 rounded-lg px-2 py-1 hover:bg-[#F3F1EC] dark:hover:bg-[#262522]"
                        >
                          <Ico icon={Feather} size={12} class={SIP_ACCENT.icon} />
                          <Text class="text-[11.5px] font-medium text-[#AF490C] dark:text-[#FFA45C]">问 AI</Text>
                        </View>
                        <If when={posterTool.enabled()}>
                        <View testID="book-poster"
                          onPress={() => {
                            openPosterForQuote({
                              quoteOrig: sel().text,
                              quoteZh: "",
                              showTitle: book()?.author || "Sip · 细品",
                              episodeTitle: `《${book()?.title || ""}》`,
                              timeLabel: currentChapter() || `第 ${sel().page} 页`,
                              shareUrl: "",
                            });
                            selection.set(null);
                          }}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="flex-row items-center gap-1 rounded-lg px-2 py-1 hover:bg-[#F3F1EC] dark:hover:bg-[#262522]"
                        >
                          <Ico icon={ImageIcon} size={12} class="text-[#35332E] dark:text-[#D4D0C8]" />
                          <Text class="text-[11.5px] text-[#35332E] dark:text-[#D4D0C8]">海报</Text>
                        </View>
                        </If>
                        <View
                          onPress={() => {
                            startReadAloud("selection");
                            selection.set(null);
                          }}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="p-1.5 rounded-lg hover:bg-[#F3F1EC] dark:hover:bg-[#262522]"
                        >
                          <Ico icon={Volume2} size={12} class="text-[#35332E] dark:text-[#D4D0C8]" />
                        </View>
                        <View
                          onPress={() => {
                            void Clipboard.write({ text: sel().text });
                            notify("已复制选文");
                            selection.set(null);
                          }}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="p-1.5 rounded-lg hover:bg-[#F3F1EC] dark:hover:bg-[#262522]"
                        >
                          <Ico icon={Copy} size={12} class="text-[#35332E] dark:text-[#D4D0C8]" />
                        </View>
                      </View>

                      <If when={noteInputOpen()}>
                        <View class="flex-row items-center gap-2 pt-1.5 border-t border-[#EFECE7] dark:border-[#2A2825]">
                          <View class="flex-1">
                            <Input
                              value={noteDraft()}
                              onChange={(e) => { const v = e.value; noteDraft.set(v) }}
                              onSubmit={() => void saveSelectionHighlight(noteColor(), noteDraft())}
                              placeholder="写下你的批注想法，回车保存…"
                              class="h-8 rounded-lg border border-[#E4E0D8] dark:border-[#32302B] bg-[#FAF9F7] dark:bg-[#131211] px-2.5 text-[12px] text-[#181715] dark:text-[#F5F4F0]"
                            />
                          </View>
                          <SipButton
                            label="保存"
                            variant="primary"
                            onPress={() => void saveSelectionHighlight(noteColor(), noteDraft())}
                          />
                        </View>
                      </If>
                    </View>
                  </If>

                  {/* In-Place Vercel-Neutral Lookup & Translation Card */}
                  <If when={lookupOpen()}>
                    <View class="p-4 gap-3">
                      <View class="flex-row items-center justify-between gap-2">
                        <View class="flex-row items-baseline gap-2 flex-1 min-w-0">
                          <Text class="line-clamp-1 text-[15px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                            {sel().text.slice(0, 28)}
                          </Text>
                        </View>
                        <View class="flex-row items-center gap-1.5">
                          <View
                            onPress={() =>
                              void runLookup(
                                lookupEngine(),
                                lookupTarget() === "zh-CN" ? "en" : "zh-CN"
                              )
                            }
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="rounded-md border border-[#E4E0D8] dark:border-[#32302B] px-2 py-0.5 hover:bg-[#F3F1EC]"
                          >
                            <Text class="text-[11px] text-[#55524C] dark:text-[#B5B1AA]">
                              → {lookupTarget() === "zh-CN" ? "中文" : "EN"}
                            </Text>
                          </View>
                          <View
                            onPress={() => {
                              lookupOpen.set(false);
                              selection.set(null);
                            }}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="p-1"
                          >
                            <Ico icon={X} size={13} class="text-[#8E8A84]" />
                          </View>
                        </View>
                      </View>

                      <If when={lookupLoading()}>
                        <View class="py-4 flex-row items-center gap-2">
                          <SipSpinner size={14} />
                          <Text class="text-[12px] text-[#8E8A84]">正在翻译…</Text>
                        </View>
                      </If>

                      <If when={!lookupLoading() ? lookupResult() : null}>
                        {(res) => (
                          <View class="gap-2">
                            <If when={res().mode === "translate"}>
                              <Text class="text-[13px] leading-[21px] text-[#181715] dark:text-[#F5F4F0]">
                                {res().translation}
                              </Text>
                            </If>

                            {/* Footer */}
                            <View class="flex-row items-center justify-between pt-2.5 border-t border-[#EFECE7] dark:border-[#2A2825] gap-2">
                              <View class="flex-row items-center gap-2">
                                <Text class="text-[11px] text-[#8E8A84]">{res().engineLabel}</Text>
                                <View
                                  onPress={() =>
                                    void runLookup(lookupEngine() === "google" ? "ai" : "google")
                                  }
                                  role="button"
                                  style={{ cursor: "pointer" }}
                                >
                                  <Text class="text-[11px] font-medium text-[#55524C] dark:text-[#B5B1AA]">
                                    换{lookupEngine() === "google" ? " AI" : " Google"}
                                  </Text>
                                </View>
                              </View>
                              <View class="flex-row items-center gap-1.5">
                                <If when={res().mode === "translate"}>
                                  <SipButton
                                    label="存笔记"
                                    variant="primary"
                                    onPress={() =>
                                      void saveSelectionHighlight("sage", res().translation || "")
                                    }
                                  />
                                </If>
                                <SipButton
                                  label="复制"
                                  variant="secondary"
                                  onPress={() => {
                                    void Clipboard.write({
                                      text: res().translation || res().meaning || "",
                                    });
                                    notify("已复制译文");
                                  }}
                                />
                              </View>
                            </View>
                          </View>
                        )}
                      </If>
                    </View>
                  </If>
                </View>
              );
            }}
          </If>

          {/* Popover: Aa Appearance & 12 Reading Themes (Native Popover Vibrancy) */}
          <If when={aaPopoverOpen()}>
            <Popup anchor={aaPopoverOpenAnchor} close={()=>aaPopoverOpen.set(false)}>
            <View
              class="w-[320px] max-h-[82%] rounded-2xl border border-black/[0.09] dark:border-white/[0.11] bg-white dark:bg-[#191817] shadow-2xl overflow-hidden"
            >
              <Scroll contentStyle={{ padding: 16, gap: 14 }}>
                <View class="flex-row items-center justify-between">
                  <Text class="text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                    阅读排版与主题
                  </Text>
                  <View onPress={() => aaPopoverOpen.set(false)} role="button" style={{ cursor: "pointer" }}>
                    <Ico icon={X} size={14} class="text-[#8E8A84]" />
                  </View>
                </View>

                {/* 12 Themes Swatch Grid */}
                <View class="gap-1.5">
                  <Text class="text-[11.5px] font-medium text-[#75716B]">12 套阅读纸张主题</Text>
                  <View class="flex-row flex-wrap gap-1.5">
                    {BOOK_THEMES.map((t) => (
                      <View
                        onPress={() => void updateBookAppearance({ theme: t.id, eink: false })}
                        role="button"
                        style={{
                          cursor: "pointer",
                          backgroundColor: t.bg,
                          borderColor: bookAppearance().theme === t.id ? SIP_ACCENT.mark : t.border,
                          borderWidth: bookAppearance().theme === t.id ? 2 : 1,
                        }}
                        class="rounded-lg px-2.5 py-1.5"
                      >
                        <Text class="text-[11px] font-medium" style={{ color: t.text }}>
                          {t.label}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>

                {/* Bundled + Imported Fonts */}
                <View class="gap-1.5">
                  <View class="flex-row items-center justify-between">
                    <Text class="text-[11.5px] font-medium text-[#75716B]">阅读字体</Text>
                    <View
                      onPress={() => void importCustomFontViaPicker()}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="flex-row items-center gap-1"
                    >
                      <Ico icon={Upload} size={11} class={SIP_ACCENT.icon} />
                      <Text class="text-[11px] font-medium text-[#AF490C] dark:text-[#FFA45C]">导入字体文件</Text>
                    </View>
                  </View>
                  <View class="flex-row flex-wrap gap-1.5">
                    {FONT_OPTIONS.map((f) => (
                      <View
                        onPress={() => void updateBookAppearance({ fontFamily: f.id })}
                        role="button"
                        style={{ cursor: "pointer" }}
                        class={
                          bookAppearance().fontFamily === f.id
                            ? "rounded-lg bg-[#181715] dark:bg-[#F5F4F0] px-2.5 py-1.5"
                            : "rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] px-2.5 py-1.5 hover:bg-[#F3F1EC]"
                        }
                      >
                        <Text
                          class={
                            bookAppearance().fontFamily === f.id
                              ? "text-[11.5px] font-medium text-white dark:text-[#181715]"
                              : "text-[11.5px] text-[#35332E] dark:text-[#D4D0C8]"
                          }
                        >
                          {f.label}
                        </Text>
                      </View>
                    ))}
                    <Each of={bookAppearance().customFonts || []}>
                      {(cf) => (
                        <View
                          onPress={() => void updateBookAppearance({ fontFamily: cf().name })}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            bookAppearance().fontFamily === cf().name
                              ? "rounded-lg bg-[#181715] px-2.5 py-1.5"
                              : "rounded-lg border border-[#E4E0D8] px-2.5 py-1.5"
                          }
                        >
                          <Text
                            class={
                              bookAppearance().fontFamily === cf().name
                                ? "text-[11.5px] font-medium text-white"
                                : "text-[11.5px] text-[#35332E]"
                            }
                          >
                            {cf().name}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>

                {/* Font Size & Line Height */}
                <View class="flex-row items-center justify-between">
                  <Text class="text-[12px] text-[#55524C] dark:text-[#B5B1AA]">字号 ({bookAppearance().fontSize}px)</Text>
                  <View class="flex-row items-center gap-1.5">
                    <SipButton
                      label="A−"
                      variant="secondary"
                      onPress={() =>
                        void updateBookAppearance({ fontSize: Math.max(12, bookAppearance().fontSize - 1) })
                      }
                    />
                    <SipButton
                      label="A+"
                      variant="secondary"
                      onPress={() =>
                        void updateBookAppearance({ fontSize: Math.min(36, bookAppearance().fontSize + 1) })
                      }
                    />
                  </View>
                </View>

                <View class="flex-row items-center justify-between">
                  <Text class="text-[12px] text-[#55524C] dark:text-[#B5B1AA]">行距 ({bookAppearance().lineHeight.toFixed(2)})</Text>
                  <View class="flex-row items-center gap-1.5">
                    <SipButton
                      label="紧"
                      variant="secondary"
                      onPress={() =>
                        void updateBookAppearance({
                          lineHeight: Math.max(1.3, Number((bookAppearance().lineHeight - 0.1).toFixed(2))),
                        })
                      }
                    />
                    <SipButton
                      label="松"
                      variant="secondary"
                      onPress={() =>
                        void updateBookAppearance({
                          lineHeight: Math.min(2.4, Number((bookAppearance().lineHeight + 0.1).toFixed(2))),
                        })
                      }
                    />
                  </View>
                </View>

                {/* Read Mode & Columns */}
                <View class="flex-row items-center justify-between">
                  <Text class="text-[12px] text-[#55524C] dark:text-[#B5B1AA]">翻页与分栏</Text>
                  <View class="flex-row gap-1.5">
                    <SipButton
                      label={bookAppearance().readMode === "paginated" ? "翻页 ✓" : "翻页"}
                      variant={bookAppearance().readMode === "paginated" ? "primary" : "secondary"}
                      onPress={() => void updateBookAppearance({ readMode: "paginated" })}
                    />
                    <SipButton
                      label={bookAppearance().readMode === "scroll" ? "滚动 ✓" : "滚动"}
                      variant={bookAppearance().readMode === "scroll" ? "primary" : "secondary"}
                      onPress={() => void updateBookAppearance({ readMode: "scroll" })}
                    />
                    <SipButton
                      label={bookAppearance().columns === "2" ? "双页 ✓" : "双页"}
                      variant={bookAppearance().columns === "2" ? "primary" : "secondary"}
                      onPress={() =>
                        void updateBookAppearance({
                          columns: bookAppearance().columns === "2" ? "1" : "2",
                        })
                      }
                    />
                  </View>
                </View>

                {/* Extra toggles: Calibre blank paragraph compression & E-ink */}
                <View class="flex-row flex-wrap gap-2 pt-2 border-t border-[#EFECE7] dark:border-[#2A2825]">
                  <SipButton
                    label={bookAppearance().compactEpubSpacers ? "压缩 Calibre 空行 ✓" : "压缩 Calibre 空行"}
                    variant="secondary"
                    onPress={() =>
                      void updateBookAppearance({
                        compactEpubSpacers: !bookAppearance().compactEpubSpacers,
                      })
                    }
                  />
                  <SipButton
                    label={bookAppearance().eink ? "电子墨水屏 ✓" : "电子墨水屏"}
                    variant="secondary"
                    onPress={() => void updateBookAppearance({ eink: !bookAppearance().eink })}
                  />
                </View>
              </Scroll>
            </View>
            </Popup>
          </If>

          {/* Popover: Reading Timer */}
          <If when={timerPopoverOpen()}>
            <Popup anchor={timerPopoverOpenAnchor} close={()=>timerPopoverOpen.set(false)}>
            <View
              class="w-[220px] rounded-xl border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#191817] p-3.5 gap-2 shadow-xl"
            >
              <Text class="text-[12px] font-semibold text-[#181715] dark:text-[#F5F4F0]">阅读计时器</Text>
              <Text class="text-[12px] text-[#75716B]">本次已读：{formatTimer(sessionSeconds())}</Text>
              <Text class="text-[12px] text-[#75716B]">
                本书累计：{Math.round(((book()?.readingSeconds ?? 0) + sessionSeconds()) / 60)} 分钟
              </Text>
              <SipButton
                label="重置本书计时"
                icon={RotateCcw}
                variant="secondary"
                onPress={async () => {
                  const b = book();
                  if (b) await sipApi.resetBookTimer(b.id);
                  sessionSeconds.set(0);
                  timerPopoverOpen.set(false);
                  notify("已重置本书阅读计时");
                }}
              />
            </View>
            </Popup>
          </If>

          {/* Popover: Overflow Menu */}
          <If when={overflowOpen()}>
            <Popup anchor={overflowOpenAnchor} close={()=>overflowOpen.set(false)}>
            <View
              class="w-[210px] rounded-xl border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#191817] p-1.5 gap-0.5 shadow-xl"
            >
              <View
                onPress={() => {
                  overflowOpen.set(false);
                  focusMode.update((v) => !v);
                  if (focusMode()) hudVisible.set(false);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg px-3 py-2 hover:bg-[#F3F1EC] dark:hover:bg-[#252421]"
              >
                <Text class="text-[12.5px] text-[#181715] dark:text-[#F5F4F0]">
                  {focusMode() ? "退出专注隐匿 HUD" : "专注阅读模式（点中央唤出 HUD）"}
                </Text>
              </View>
              <View
                onPress={async () => {
                  overflowOpen.set(false);
                  const b = book();
                  if (!b) return;
                  const res = await sipApi.exportBookReadingNote(b.id);
                  await Clipboard.write({ text: res.markdown });
                  notify(`已复制《${b.title}》Markdown 笔记`);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg px-3 py-2 hover:bg-[#F3F1EC] dark:hover:bg-[#252421]"
              >
                <Text class="text-[12.5px] text-[#181715] dark:text-[#F5F4F0]">导出本书 Markdown 笔记</Text>
              </View>
              <View
                onPress={() => {
                  overflowOpen.set(false);
                  const b = book();
                  if (b) metaScraperBookId.set(b.id);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg px-3 py-2 hover:bg-[#F3F1EC] dark:hover:bg-[#252421]"
              >
                <Text class="text-[12.5px] text-[#181715] dark:text-[#F5F4F0]">
                  查找封面和作者…
                </Text>
              </View>
              <View
                onPress={() => {
                  overflowOpen.set(false);
                  readAlongOpen.set(true);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg px-3 py-2 hover:bg-[#F3F1EC] dark:hover:bg-[#252421]"
              >
                <Text class="text-[12.5px] text-[#181715] dark:text-[#F5F4F0]">
                  视听同步 / 关联本地有声书…
                </Text>
              </View>
              <View
                onPress={() => {
                  overflowOpen.set(false);
                  const b = book();
                  if (b) kindleModalBookId.set(b.id);
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg px-3 py-2 hover:bg-[#F3F1EC] dark:hover:bg-[#252421]"
              >
                <Text class="text-[12.5px] text-[#181715] dark:text-[#F5F4F0]">
                  Kindle / KOReader 传书与同步…
                </Text>
              </View>
              <View
                onPress={() => {
                  overflowOpen.set(false);
                  const b = book();
                  if (b) void updateBookStatusOrMeta(b.id, { status: "finished" });
                  notify("已标记本书为「已读」");
                }}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg px-3 py-2 hover:bg-[#F3F1EC] dark:hover:bg-[#252421]"
              >
                <Text class="text-[12.5px] text-[#181715] dark:text-[#F5F4F0]">标记为已读</Text>
              </View>
            </View>
            </Popup>
          </If>

          {/* Popover: TTS Voice Picker with Independent Audition */}
          <If when={ttsVoicePopoverOpen()}>
            <Popup anchor={ttsVoicePopoverOpenAnchor} close={()=>ttsVoicePopoverOpen.set(false)}>
            <View
              class="w-[320px] max-h-[75%] rounded-2xl border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#191817] shadow-2xl overflow-hidden"
            >
              <Scroll contentStyle={{ padding: 14, gap: 10 }}>
                <View class="flex-row items-center justify-between">
                  <Text class="text-[13px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                    朗读音色（试听不改变当前选择）
                  </Text>
                  <View onPress={() => ttsVoicePopoverOpen.set(false)} role="button" style={{ cursor: "pointer" }}>
                    <Ico icon={X} size={13} class="text-[#8E8A84]" />
                  </View>
                </View>
                {(
                  [
                    { engine: "edge", voice: "zh-CN-XiaoxiaoNeural", label: "Edge · 晓晓（女声 · 默认免 Key）" },
                    { engine: "edge", voice: "zh-CN-YunxiNeural", label: "Edge · 云希（男声 · 免 Key）" },
                    { engine: "edge", voice: "zh-CN-YunjianNeural", label: "Edge · 云健（播音男声）" },
                    { engine: "edge", voice: "en-US-AriaNeural", label: "Edge · Aria（英文女声）" },
                    { engine: "doubao", voice: "zh_female_vv_uranus_bigtts", label: "豆包 Seed-TTS · Vivi 2.0" },
                    { engine: "openai", voice: "coral", label: "OpenAI · Coral" },
                    { engine: "qwen", voice: "Cherry", label: "通义千问 · Cherry" },
                  ] as const
                ).map((item) => {
                  const active = () => ttsEngine() === item.engine && ttsVoice() === item.voice;
                  const key = `${item.engine}:${item.voice}`;
                  return (
                    <View class="flex-row items-center justify-between gap-2 rounded-lg border border-[#EFECE7] dark:border-[#282623] px-2.5 py-2">
                      <View
                        onPress={() => {
                          ttsEngine.set(item.engine);
                          ttsVoice.set(item.voice);
                          ttsVoicePopoverOpen.set(false);
                        }}
                        role="button"
                        style={{ cursor: "pointer" }}
                        class="flex-1 min-w-0"
                      >
                        <Text
                          class={
                            active()
                              ? "text-[12px] font-semibold text-[#AF490C] dark:text-[#FFA45C]"
                              : "text-[12px] text-[#35332E] dark:text-[#D4D0C8]"
                          }
                        >
                          {active() ? "✓ " : ""}
                          {item.label}
                        </Text>
                      </View>
                      <SipButton
                        label={auditionBusy() === key ? "试听中" : "试听"}
                        loading={() => auditionBusy() === key}
                        variant="secondary"
                        onPress={() => void auditionVoice(item.engine, item.voice)}
                      />
                    </View>
                  );
                })}
                <If when={macVoices().length > 0}>
                  <Text class="text-[11px] font-semibold text-[#8E8A84] mt-1">
                    Mac 离线朗读
                  </Text>
                  <Each of={macVoices().filter((v) => v.lang.startsWith("zh") || v.lang.startsWith("en")).slice(0, 12)}>
                    {(mv) => {
                      const active = () => ttsEngine() === "macos" && ttsVoice() === mv().name;
                      const key = `macos:${mv().name}`;
                      return (
                        <View class="flex-row items-center justify-between gap-2 rounded-lg border border-[#EFECE7] dark:border-[#282623] px-2.5 py-1.5">
                          <View
                            onPress={() => {
                              ttsEngine.set("macos");
                              ttsVoice.set(mv().name);
                              ttsVoicePopoverOpen.set(false);
                            }}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="flex-1 min-w-0"
                          >
                            <Text class={active() ? "text-[12px] font-semibold text-[#AF490C] dark:text-[#FFA45C]" : "text-[12px] text-[#35332E] dark:text-[#D4D0C8]"}>
                              {active() ? "✓ " : ""}
                              {mv().name} ({mv().lang})
                            </Text>
                          </View>
                          <SipButton
                            label="试听"
                            loading={() => auditionBusy() === key}
                            variant="secondary"
                            onPress={() => void auditionVoice("macos", mv().name)}
                          />
                        </View>
                      );
                    }}
                  </Each>
                </If>
              </Scroll>
            </View>
            </Popup>
          </If>

          {/* Popover: TTS Speed */}
          <If when={ttsSpeedPopoverOpen()}>
            <Popup anchor={ttsSpeedPopoverOpenAnchor} close={()=>ttsSpeedPopoverOpen.set(false)}>
            <View
              class="rounded-xl border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#191817] p-2 flex-row gap-1 shadow-xl"
            >
              {[0.75, 1.0, 1.25, 1.5, 1.75, 2.0].map((r) => (
                <View
                  onPress={() => {
                    ttsRate.set(r);
                    if (ttsPlayer) ttsPlayer.rate = r;
                    ttsSpeedPopoverOpen.set(false);
                  }}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class={
                    ttsRate() === r
                      ? "rounded-lg bg-[#181715] px-2.5 py-1"
                      : "rounded-lg hover:bg-[#F3F1EC] px-2.5 py-1"
                  }
                >
                  <Text class={ttsRate() === r ? "text-[11.5px] font-medium text-white" : "text-[11.5px] text-[#35332E]"}>
                    {r}x
                  </Text>
                </View>
              ))}
            </View>
            </Popup>
          </If>
        </View>

        {/* Bottom Quiet Navigation Bar */}
        <If when={hudVisible()}>
          <View
            class="flex-row items-center justify-between px-5 border-t"
            style={{
              height: 44,
              backgroundColor: activeTheme().dark ? "rgba(24,26,27,0.96)" : "rgba(255,255,255,0.94)",
              borderColor: activeTheme().border,
            }}
          >
            <View
              onPress={() => postToCanvas({ type: "navigate", action: "prev" })}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center gap-1 rounded-lg px-2.5 py-1 hover:bg-black/5 dark:hover:bg-white/10 active:opacity-75"
            >
              <Ico icon={ChevronLeft} size={14} class="text-[#55524C] dark:text-[#C5C0B6]" />
              <Text class="text-[12px] text-[#55524C] dark:text-[#C5C0B6]">上一页</Text>
            </View>

            <View class="flex-row items-center gap-3">
              <If when={Boolean(returnPoint())}>
                <View
                  onPress={returnToOrigin}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class="rounded-md bg-[#E96F1A]/10 px-2 py-0.5 hover:bg-[#E96F1A]/20"
                >
                  <Text class="text-[11.5px] font-medium text-[#AF490C] dark:text-[#FFA45C]">
                    ↩ 返回原阅读点（{returnPoint()?.label}）
                  </Text>
                </View>
              </If>
              <Text class="text-[12px] text-[#75716B] dark:text-[#96928B]">
                {currentChapter() ? `${currentChapter().slice(0, 24)} · ` : ""}
                {totalPages() > 0 ? `第 ${currentPage()} / ${totalPages()} 页 · ` : ""}
                {(currentFraction() * 100).toFixed(1)}%
              </Text>
            </View>

            <View
              onPress={() => postToCanvas({ type: "navigate", action: "next" })}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center gap-1 rounded-lg px-2.5 py-1 hover:bg-black/5 dark:hover:bg-white/10 active:opacity-75"
            >
              <Text class="text-[12px] text-[#55524C] dark:text-[#C5C0B6]">下一页</Text>
              <Ico icon={ChevronRight} size={14} class="text-[#55524C] dark:text-[#C5C0B6]" />
            </View>
          </View>
        </If>
      </View>

      {/* Right Resizable 4-Tab Reading Companion Inspector */}
      <If when={inspectorVisible() && Boolean(book())}>
        <Splitter
          testID="splitter-book-inspector"
          value={inspectorWidth}
          min={290}
          max={540}
          defaultValue={360}
          edge="left"
          onChange={(w) => inspectorWidth.set(w)}
          onCommit={(w) => void updateSipTypography({ inspectorWidth: w })}
        />
        <BookReaderInspector
          book={() => book()!}
          tab={inspectorTab}
          onTabChange={(t) => inspectorTab.set(t)}
          width={inspectorWidth}
          toc={toc}
          bookmarks={bookmarks}
          chats={chats}
          initialDraft={() => detail()?.draft ?? ""}
          currentCfi={currentCfi}
          currentPage={currentPage}
          currentFraction={currentFraction}
          currentChapter={currentChapter}
          aiContext={aiContext}
          onDetachAiContext={() => aiContext.set(null)}
          searchHits={searchHits}
          searchBusy={searchBusy}
          onRunSearch={(q) => {
            if (!q.trim()) {
              searchHits.set([]);
              postToCanvas({ type: "searchClear" });
              return;
            }
            activeSearchId++;
            searchBusy.set(true);
            postToCanvas({ type: "search", query: q, requestId: activeSearchId });
          }}
          onJumpTo={jumpTo}
          onBookmarksChanged={(list) => bookmarks.set(list)}
          onChatsChanged={(list) => chats.set(list)}
          onRequestChapterText={() =>
            new Promise<string>((resolve) => {
              pendingChapterResolver = resolve;
              postToCanvas({ type: "extractAiContext", mode: "page" });
              setTimeout(() => {
                if (pendingChapterResolver === resolve) {
                  pendingChapterResolver = null;
                  resolve(aiContext()?.text || "");
                }
              }, 2500);
            })
          }
        />
      </If>
    </View>
  );
}
