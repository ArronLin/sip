/**
 * [INPUT]: SIP_ACCENT 提供品牌橙。depends on nsh primitives, Input/TextView from "nsh/base", sipApi, appStore, bookStore.bookNotes, fonts, ChatModelPicker, AiChatEmptyIntro, textHighlights, Icons, SipButton
 * [OUTPUT]: exports BookReaderInspector 4-tab right reading companion (AI 伴读 with full Markdown TextView rendering + 20 custom prompts + slash menu + drafts + save-as-note | 目录与书签与书内搜索 | 本书笔记 | 知识卡片)
 * [POS]: Right resizable inspector column paired with BookReaderWorkspace
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { colorScheme } from "nsh";
import { SIP_ACCENT } from "../utils/tokens";
import { Clipboard, computed, effect, Scroll, signal, Text, View } from "nsh";
import { Input, TextView } from "nsh/base";
import { sipApi } from "../api/client";
import {
  activeChatModel,
  activeChatProviderId,
  companionPrefs,
  deleteHighlightById,
  highlights,
  notify,
  openPosterForQuote,
  saveHighlight,
  sipSettings,
} from "../store/appStore";
import { resolveFontFamily } from "../utils/fonts";
import {
  bookNotes, weReadStatus, bookQuickPrompts,
  saveQuickPromptsList,
} from "../store/bookStore";
import type {
  BookBookmark,
  BookChatSession,
  BookItem,
  BookQuickPrompt,
  BookTocItem,
  HighlightItem,
} from "../types";
import { HIGHLIGHT_PALETTE, parseHighlightColor, stripHighlightColorTag } from "../utils/textHighlights";
import { AiStreamCaret } from "./AiChatEmptyIntro";
import { ChatModelPicker } from "./ChatModelPicker";
import {
  Bookmark,
  BookOpen,
  Check,
  Copy,
  Feather,
  Highlighter,
  Ico,
  ImageIcon,
  Layers,
  PenLine,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Trash2,
  X,
} from "./Icons";
import { SipButton } from "./SipButton";

export interface BookAiContextState {
  kind: "selection" | "page" | "pdfFull" | "pdfFullTrimmed";
  label: string;
  text: string;
  sourceChars: number;
  cfi?: string;
  page?: number;
}

export interface BookSearchHit {
  cfi: string;
  page: number;
  chapter: string;
  excerpt: string;
}

export interface BookReaderInspectorProps {
  book: () => BookItem;
  tab: () => "ai" | "toc" | "notes" | "cards";
  onTabChange: (t: "ai" | "toc" | "notes" | "cards") => void;
  width: () => number;
  toc: () => BookTocItem[];
  bookmarks: () => BookBookmark[];
  chats: () => BookChatSession[];
  initialDraft: () => string;
  currentCfi: () => string;
  currentPage: () => number;
  currentFraction: () => number;
  currentChapter: () => string;
  aiContext: () => BookAiContextState | null;
  onDetachAiContext: () => void;
  searchHits: () => BookSearchHit[];
  searchBusy: () => boolean;
  onRunSearch: (q: string) => void;
  onJumpTo: (opts: { cfi?: string; href?: string; page?: number; saveReturnPoint?: boolean }) => void;
  onBookmarksChanged: (list: BookBookmark[]) => void;
  onChatsChanged: (list: BookChatSession[]) => void;
  onRequestChapterText: () => Promise<string>;
}

export function BookReaderInspector(props: BookReaderInspectorProps) {
  // ── AI Companion State ─────────────────────────────────────────────────────
  const activeSessionId = signal<string>("");
  const draft = signal("");
  const sending = signal(false);
  const streamText = signal("");
  const contextExpanded = signal(false);
  const promptManagerOpen = signal(false);
  const morePromptsOpen = signal(false);
  const editPrompts = signal<BookQuickPrompt[]>([]);
  const savingNoteKey = signal<string | null>(null);
  const savingNoteTitle = signal("");
  const savingNoteBody = signal("");
  const savingNoteQuote = signal("");
  const savingNoteCfi = signal("");
  const savingNotePage = signal(1);
  const savedKeys = signal<Record<string, boolean>>({});
  const confirmDeleteChatId = signal<string | null>(null);

  // ── TOC / Bookmarks / Search Sub-tabs ──────────────────────────────────────
  const navSubTab = signal<"toc" | "bookmarks" | "search">("toc");
  const bookmarkInput = signal("");
  const searchQuery = signal("");

  // ── Notes Sub-state ────────────────────────────────────────────────────────
  const colorFilter = signal<string>("all");
  const editingNoteId = signal<string | null>(null);
  const editingNoteVal = signal("");

  // ── Book Knowledge Cards Sub-state ─────────────────────────────────────────
  const cardsLoading = signal(false);
  const cardsSlides = signal<
    { kind: string; kicker: string; title: string; subtitle: string; body: string; bullets: string[]; quote: string }[]
  >([]);
  const cardsSource = signal("");
  const cardIndex = signal(0);

  let lastBookId = "";
  let draftSaveTimer: ReturnType<typeof setTimeout> | null = null;
  const autoCardsBooks = new Set<string>();

  effect(() => {
    const b = props.book();
    if (b.id !== lastBookId) {
      lastBookId = b.id;
      draft.set(props.initialDraft() || "");
      const firstChat = props.chats()[0];
      activeSessionId.set(firstChat?.id ?? "");
      cardsSlides.set([]);
      cardIndex.set(0);
    }
  });

  effect(() => {
    const bId = props.book().id;
    if (
      props.tab() === "cards" &&
      sipSettings().autoGenerateCards === true &&
      cardsSlides().length === 0 &&
      !cardsLoading() &&
      !autoCardsBooks.has(bId)
    ) {
      autoCardsBooks.add(bId);
      void handleGenerateBookCards(false);
    }
  });

  const activeSession = computed<BookChatSession | null>(() => {
    const id = activeSessionId();
    const list = props.chats();
    return list.find((s) => s.id === id) ?? list[0] ?? null;
  });

  const allNotes=signal<HighlightItem[]>([]);
  let loadId=0;
  effect(()=>{
    const id=props.book().id;
    const local=highlights().filter(h=>h.sourceKind==="book" && h.sourceId===id);
    weReadStatus();
    const ticket=++loadId;
    allNotes.set(local);
    void bookNotes(id).then(items=>{if(ticket===loadId)allNotes.set(items);}).catch(()=>{});
  });
  const bookHighlights = computed<HighlightItem[]>(() => {
    const cf = colorFilter();
    return allNotes().filter((h) => {
      if (cf !== "all" && parseHighlightColor(h.color, h.note).id !== cf) return false;
      return true;
    });
  });

  const slashFilter = computed(() => {
    const d = draft();
    if (!d.startsWith("/")) return null;
    const needle = d.slice(1).trim().toLowerCase();
    return bookQuickPrompts().filter(
      (p) => !needle || p.name.toLowerCase().includes(needle) || p.prompt.toLowerCase().includes(needle)
    );
  });

  const chatMarkdownStyles = () => {
    const cp = companionPrefs();
    const fs = Math.max(12.5, Math.min(18, cp.chatFontSize || 13.5));
    const lh = Math.round(fs * (cp.chatLineHeight || 1.65));
    const ff = resolveFontFamily(cp.chatFont);
    return {
      root: {
        fontSize: fs,
        lineHeight: lh,
        fontFamily: ff,
        letterSpacing: cp.chatLetterSpacing ?? 0.2,
      },
      paragraph: {
        marginBottom: Math.round(fs * (cp.chatParaSpacing || 0.55)),
      },
      heading: {
        fontFamily: ff,
        marginTop: 10,
        marginBottom: 4,
      },
      heading1: { fontSize: Math.round(fs * 1.24), lineHeight: Math.round(fs * 1.6) },
      heading2: { fontSize: Math.round(fs * 1.15), lineHeight: Math.round(fs * 1.5) },
      heading3: { fontSize: Math.round(fs * 1.07), lineHeight: Math.round(fs * 1.45) },
      blockquote: {
        borderLeftWidth: 0,
        backgroundColor: "#FAF9F6",
        borderWidth: 1,
        borderColor: "#EFECE7",
        borderRadius: 10,
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 8,
        paddingBottom: 8,
        marginTop: 6,
        marginBottom: 8,
      },
      link: { color: SIP_ACCENT.link(colorScheme()) },
      code: {
        backgroundColor: "#F4F3F0",
        paddingHorizontal: 4,
        paddingVertical: 1,
        borderRadius: 4,
      },
      codeBlock: {
        backgroundColor: "#FAF9F7",
        borderWidth: 1,
        borderColor: "#ECEAE5",
        borderRadius: 8,
        padding: 10,
        marginTop: 6,
        marginBottom: 8,
      },
      rule: {
        borderTopColor: "#ECEAE5",
        marginTop: 12,
        marginBottom: 12,
      },
    };
  };

  function onDraftChange(next: string) {
    draft.set(next);
    if (draftSaveTimer) clearTimeout(draftSaveTimer);
    const bid = props.book().id;
    draftSaveTimer = setTimeout(() => {
      void sipApi.saveBookDraft(bid, next);
    }, 500);
  }

  async function sendQuestion(explicitPrompt?: string) {
    const q = (explicitPrompt ?? draft()).trim();
    if (!q || sending()) return;
    if (!explicitPrompt) {
      draft.set("");
      void sipApi.saveBookDraft(props.book().id, "");
    }
    morePromptsOpen.set(false);
    sending.set(true);
    streamText.set("");

    const streamKey = `book:${props.book().id}:${Date.now()}`;
    const poll = setInterval(() => {
      void sipApi
        .readAiStream(streamKey)
        .then((r) => {
          if (r.text) streamText.set(r.text);
        })
        .catch(() => {});
    }, 120);

    try {
      const ctx = props.aiContext();
      const res = await sipApi.askBook({
        bookId: props.book().id,
        sessionId: activeSessionId() || undefined,
        question: q,
        contextText: ctx?.text ?? "",
        sourceQuote: ctx?.kind === "selection" ? ctx.text : undefined,
        sourceLabel: ctx?.label,
        sourceCfi: ctx?.cfi ?? props.currentCfi(),
        sourcePage: ctx?.page ?? props.currentPage(),
        providerId: activeChatProviderId() || undefined,
        model: activeChatModel() || undefined,
        streamKey,
      });
      props.onChatsChanged(res.sessions);
      activeSessionId.set(res.session.id);
    } catch (e) {
      notify(`AI 伴读失败：${String(e)}`, "error");
    } finally {
      clearInterval(poll);
      sending.set(false);
      streamText.set("");
    }
  }

  async function handleAddBookmark() {
    const label = bookmarkInput().trim() || props.currentChapter() || `第 ${props.currentPage()} 页`;
    try {
      const res = await sipApi.addBookBookmark({
        bookId: props.book().id,
        label,
        cfi: props.currentCfi(),
        page: props.currentPage(),
        fraction: props.currentFraction(),
        chapter: props.currentChapter(),
      });
      props.onBookmarksChanged(res.bookmarks);
      bookmarkInput.set("");
      notify(`已添加书签「${label}」`);
    } catch (e) {
      notify(`添加书签失败：${String(e)}`, "error");
    }
  }

  async function handleDeleteBookmark(id: string) {
    try {
      await sipApi.deleteBookBookmark(id);
      props.onBookmarksChanged(props.bookmarks().filter((b) => b.id !== id));
    } catch (e) {
      notify(`删除书签失败：${String(e)}`, "error");
    }
  }

  async function handleExportBookNote() {
    try {
      const res = await sipApi.exportBookReadingNote(props.book().id);
      await Clipboard.write({ text: res.markdown });
      notify(`已复制《${props.book().title}》Markdown 阅读笔记`);
    } catch (e) {
      notify(`导出失败：${String(e)}`, "error");
    }
  }

  function startSaveAiReply(turnIdx: number, answer: string, prevUserQuote?: string | null, cfi?: string | null, page?: number | null) {
    const firstLine = answer
      .split("\n")
      .map((l) => l.replace(/^[#*\->\s]+/, "").trim())
      .find((l) => l.length >= 4 && !["总结", "摘要", "要点", "回答"].includes(l));
    savingNoteKey.set(`${activeSessionId()}:${turnIdx}`);
    savingNoteTitle.set((firstLine || `《${props.book().title}》AI 伴读笔记`).slice(0, 40));
    savingNoteBody.set(answer);
    savingNoteQuote.set(prevUserQuote || "");
    savingNoteCfi.set(cfi || props.currentCfi());
    savingNotePage.set(page || props.currentPage());
  }

  async function commitSaveAiReply() {
    const key = savingNoteKey();
    if (!key) return;
    const b = props.book();
    const title = savingNoteTitle().trim() || `《${b.title}》AI 伴读笔记`;
    const cfi = savingNoteCfi();
    const page = savingNotePage();
    const deepLink = `sip://book/${encodeURIComponent(b.id)}?cfi=${encodeURIComponent(cfi)}&page=${page}`;
    await saveHighlight({
      sourceKind: "book",
      sourceId: b.id,
      sourceTitle: b.title,
      sourceAuthor: b.author || "电子书",
      sourceUrl: deepLink,
      quoteOrig: savingNoteQuote() || title,
      quoteZh: "",
      note: `${title}\n\n${savingNoteBody()}`,
      color: "sky",
      timeLabel: `${props.currentChapter() || `第 ${page} 页`} · AI 伴读`,
    });
    savedKeys.update((m) => ({ ...m, [key]: true }));
    savingNoteKey.set(null);
  }

  async function handleGenerateBookCards(regenerate = false) {
    if (cardsLoading()) return;
    cardsLoading.set(true);
    try {
      const chText = await props.onRequestChapterText();
      const res = await sipApi.generateBookXhsSlides({
        id: props.book().id,
        chapterText: chText,
        regenerate,
        providerId: activeChatProviderId() || undefined,
        model: activeChatModel() || undefined,
      });
      cardsSlides.set(res.slides);
      cardsSource.set(res.source);
      cardIndex.set(0);
    } catch (e) {
      notify(`生成读书卡片失败：${String(e)}`, "error");
    } finally {
      cardsLoading.set(false);
    }
  }

  function renderTocList(items: BookTocItem[], depth = 0) {
    return (
      <Each of={items}>
        {(item) => (
          <View>
            <View
              onPress={() => props.onJumpTo({ href: item().href, saveReturnPoint: true })}
              role="button"
              style={{ paddingLeft: 10 + depth * 14, cursor: "pointer" }}
              class="py-2 pr-2.5 rounded-lg hover:bg-[#F3F1EC] dark:hover:bg-[#1E1D1B] active:opacity-75"
            >
              <Text class="line-clamp-1 text-[12.5px] text-[#35332E] dark:text-[#D4D0C8]">
                {item().label}
              </Text>
            </View>
            <If when={item().subitems.length > 0}>{renderTocList(item().subitems, depth + 1)}</If>
          </View>
        )}
      </Each>
    );
  }

  return (
    <View
      class="border-l border-[#EFECE7] dark:border-[#232220] bg-[#FAF9F7] dark:bg-[#141413] flex-col overflow-hidden"
      style={{ width: props.width(), flexShrink: 0 }}
    >
      {/* 4 Clean Underline Tabs */}
      <View class="flex-row items-center border-b border-[#EFECE7] dark:border-[#232220] px-2 bg-white dark:bg-[#161514]" style={{ height: 44 }}>
        {(
          [
            ["ai", "AI 伴读", Feather],
            ["toc", "目录", BookOpen],
            ["notes", "笔记", Highlighter],
            ["cards", "卡片", Layers],
          ] as const
        ).map(([key, label, icon]) => (
          <View
            onPress={() => props.onTabChange(key)}
            role="button"
            style={{ cursor: "pointer", height: 44 }}
            class={
              props.tab() === key
                ? "flex-1 flex-row items-center justify-center gap-1 border-b-2 border-[#E96F1A] dark:border-[#FFA45C]"
                : "flex-1 flex-row items-center justify-center gap-1 border-b-2 border-transparent hover:bg-[#F6F5F2] dark:hover:bg-[#1E1D1B]"
            }
          >
            <Ico
              icon={icon}
              size={12.5}
              class={props.tab() === key ? SIP_ACCENT.text : "text-[#8E8A84]"}
            />
            <Text
              class={
                props.tab() === key
                  ? "text-[12px] font-semibold text-[#181715] dark:text-[#F5F4F0]"
                  : "text-[12px] text-[#75716B] dark:text-[#96928B]"
              }
            >
              {label}
              {key === "notes" && bookHighlights().length > 0 ? ` ${bookHighlights().length}` : ""}
            </Text>
          </View>
        ))}
      </View>

      {/* ── TAB 1: AI 伴读 ───────────────────────────────────────────────────── */}
      <If when={props.tab() === "ai"}>
        <View class="flex-1 flex-col overflow-hidden">
          {/* Session Bar */}
          <View class="px-3 py-2 border-b border-[#EFECE7] dark:border-[#232220] flex-row items-center justify-between gap-2 bg-white/70 dark:bg-[#161514]">
            <Scroll horizontal class="flex-1" contentStyle={{ gap: 6, flexDirection: "row", alignItems: "center" }}>
              <View
                onPress={() => activeSessionId.set("")}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  !activeSessionId()
                    ? "rounded-md bg-[#181715] dark:bg-[#F5F4F0] px-2 py-1"
                    : "rounded-md border border-[#E4E0D8] dark:border-[#2E2C28] px-2 py-1 hover:bg-[#EFECE7]"
                }
              >
                <Text
                  class={
                    !activeSessionId()
                      ? "text-[11px] font-medium text-white dark:text-[#181715]"
                      : "text-[11px] text-[#66625B] dark:text-[#A5A097]"
                  }
                >
                  + 新对话
                </Text>
              </View>
              <Each of={props.chats()}>
                {(s) => (
                  <View
                    onPress={() => activeSessionId.set(s().id)}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      activeSession()?.id === s().id
                        ? "rounded-md bg-white dark:bg-[#232220] border border-[#D8D3C8] dark:border-[#3A3834] px-2 py-1 flex-row items-center gap-1"
                        : "rounded-md border border-transparent hover:bg-[#EFECE7] dark:hover:bg-[#1E1D1B] px-2 py-1 flex-row items-center gap-1"
                    }
                  >
                    <Text class="line-clamp-1 text-[11px] text-[#35332E] dark:text-[#D4D0C8]" style={{ maxWidth: 100 }}>
                      {s().title}
                    </Text>
                    <View
                      onPress={() => {
                        confirmDeleteChatId.set(s().id);
                      }}
                      role="button"
                      class="opacity-50 hover:opacity-100"
                    >
                      <Ico icon={X} size={10} class="text-[#8E8A84]" />
                    </View>
                  </View>
                )}
              </Each>
            </Scroll>
          </View>

          {/* Chat Feed */}
          <Scroll class="flex-1" contentStyle={{ padding: 12, gap: 12 }}>
            <If when={!activeSession() || activeSession()!.turns.length === 0}>
              <View class="rounded-xl border border-[#ECE8E0] dark:border-[#262420] bg-white dark:bg-[#181716] p-4 gap-2">
                <Text class="text-[13px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                  《{props.book().title}》AI 伴读
                </Text>
                <Text class="text-[12px] leading-[19px] text-[#75716B] dark:text-[#96928B]">
                  自动附带当前页或文本 PDF 全文；在书中划选文字会自动替换待提问上下文，选中本身不会自动发送。
                </Text>
              </View>
            </If>

            <Each of={activeSession()?.turns ?? []}>
              {(turn, idx) => {
                const isUser = () => turn().role === "user";
                const prevUser = () => {
                  const list = activeSession()?.turns ?? [];
                  return idx() > 0 && list[idx() - 1]?.role === "user" ? list[idx() - 1] : null;
                };
                const saveKey = () => `${activeSession()?.id}:${idx()}`;
                return (
                  <View
                    class={
                      isUser()
                        ? "rounded-xl bg-[#F2EFE8] dark:bg-[#22201D] border border-[#E6E1D7] dark:border-[#32302B] p-3 gap-1.5"
                        : "rounded-xl bg-white dark:bg-[#181716] border border-[#ECE8E0] dark:border-[#272522] p-3.5 gap-2"
                    }
                  >
                    <If when={Boolean(turn().sourceQuote)}>
                      <View class="rounded-lg bg-white/80 dark:bg-[#181716] border border-[#E5E0D6] dark:border-[#302E2A] px-2.5 py-2 gap-1">
                        <Text class="line-clamp-2 text-[11.5px] leading-[17px] text-[#55524C] dark:text-[#B5B1AA]">
                          “{turn().sourceQuote}”
                        </Text>
                        <If when={Boolean(turn().sourceCfi || turn().sourcePage)}>
                          <View
                            onPress={() =>
                              props.onJumpTo({
                                cfi: turn().sourceCfi ?? undefined,
                                page: turn().sourcePage ?? undefined,
                                saveReturnPoint: true,
                              })
                            }
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="self-start"
                          >
                            <Text class="text-[11px] font-medium text-[#AF490C] dark:text-[#FFA45C]">
                              ↩ 查看原文
                            </Text>
                          </View>
                        </If>
                      </View>
                    </If>

                    <If
                      when={isUser()}
                      else={
                        <TextView
                          markdown={turn().content}
                          selectable
                          styles={chatMarkdownStyles()}
                          class="text-[#1C1B18] dark:text-[#EAE7DF]"
                        />
                      }
                    >
                      <Text class="text-[13px] leading-[21px] text-[#1C1B18] dark:text-[#EAE7DF]">
                        {turn().content}
                      </Text>
                    </If>

                    <If when={!isUser()}>
                      <View class="flex-row items-center justify-between pt-1.5 border-t border-[#F2EFEA] dark:border-[#23221F]">
                        <Text class="text-[10.5px] text-[#94908A]">
                          {turn().interrupted ? "已中断 · " : ""}
                          {turn().model || "AI"}
                        </Text>
                        <View class="flex-row items-center gap-2">
                          <View
                            onPress={() => {
                              void Clipboard.write({ text: turn().content });
                              notify("已复制回答");
                            }}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="flex-row items-center gap-1 rounded px-2 py-1 hover:bg-[#F3F1EC] dark:hover:bg-[#232220]"
                          >
                            <Ico icon={Copy} size={11} class="text-[#75716B]" />
                            <Text class="text-[11px] text-[#66625B] dark:text-[#A8A39A]">复制</Text>
                          </View>
                          <View
                            onPress={() =>
                              startSaveAiReply(
                                idx(),
                                turn().content,
                                prevUser()?.sourceQuote,
                                prevUser()?.sourceCfi,
                                prevUser()?.sourcePage
                              )
                            }
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="flex-row items-center gap-1 rounded px-2 py-1 hover:bg-[#F3F1EC] dark:hover:bg-[#232220]"
                          >
                            <Ico icon={savedKeys()[saveKey()] ? Check : Bookmark} size={11} class={SIP_ACCENT.icon} />
                            <Text class="text-[11px] text-[#66625B] dark:text-[#A8A39A]">
                              {savedKeys()[saveKey()] ? "已存笔记" : "存为笔记"}
                            </Text>
                          </View>
                        </View>
                      </View>
                    </If>
                  </View>
                );
              }}
            </Each>

            <If when={sending()}>
              <View class="rounded-xl bg-white dark:bg-[#181716] border border-[#ECE8E0] dark:border-[#272522] p-3.5 gap-1.5">
                <TextView
                  markdown={streamText() || "正在思考书中语境…"}
                  streamingCaret={<AiStreamCaret />}
                  styles={chatMarkdownStyles()}
                  class="text-[#1C1B18] dark:text-[#EAE7DF]"
                />
              </View>
            </If>
          </Scroll>

          {/* Attached Source Context Card */}
          <If when={props.aiContext()}>
            {(ctx) => (
              <View class="mx-3 mb-2 rounded-xl border border-[#E4E0D8] dark:border-[#2E2C28] bg-white dark:bg-[#1A1917] p-2.5 gap-1">
                <View class="flex-row items-center justify-between">
                  <Text class="text-[11px] font-semibold text-[#55524C] dark:text-[#B5B1AA]">
                    {ctx().label} · {ctx().sourceChars} 字
                  </Text>
                  <View class="flex-row items-center gap-2">
                    <If when={ctx().kind === "selection" && ctx().text.length > 120}>
                      <View
                        onPress={() => contextExpanded.update((v) => !v)}
                        role="button"
                        style={{ cursor: "pointer" }}
                      >
                        <Text class="text-[10.5px] text-[#8E8A84]">
                          {contextExpanded() ? "收起" : "展开"}
                        </Text>
                      </View>
                    </If>
                    <View onPress={props.onDetachAiContext} role="button" style={{ cursor: "pointer" }}>
                      <Ico icon={X} size={12} class="text-[#8E8A84]" />
                    </View>
                  </View>
                </View>
                <If when={ctx().kind === "selection" || ctx().kind === "page"}>
                  <Text
                    class={
                      contextExpanded()
                        ? "text-[11.5px] leading-[17px] text-[#66625B] dark:text-[#A5A097]"
                        : "line-clamp-3 text-[11.5px] leading-[17px] text-[#66625B] dark:text-[#A5A097]"
                    }
                  >
                    {ctx().text.slice(0, contextExpanded() ? 1200 : 260)}
                  </Text>
                </If>
              </View>
            )}
          </If>

          {/* Custom Quick Prompts Strip (Top 3 + More + Manage) */}
          <View class="px-3 pb-1.5 flex-row flex-wrap items-center gap-1.5">
            <Each of={bookQuickPrompts().slice(0, 3)}>
              {(qp) => (
                <View
                  onPress={() => void sendQuestion(qp().prompt)}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class="rounded-lg border border-[#E4E0D8] dark:border-[#2E2C28] bg-white dark:bg-[#1B1A18] hover:bg-[#F3F1EC] dark:hover:bg-[#252421] px-2.5 py-1 active:opacity-75"
                >
                  <Text class="text-[11.5px] text-[#35332E] dark:text-[#D4D0C8]">{qp().name}</Text>
                </View>
              )}
            </Each>
            <If when={bookQuickPrompts().length > 3}>
              <View
                onPress={() => morePromptsOpen.update((v) => !v)}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg border border-[#E4E0D8] dark:border-[#2E2C28] bg-white dark:bg-[#1B1A18] hover:bg-[#F3F1EC] px-2 py-1"
              >
                <Text class="text-[11.5px] text-[#75716B]">更多 ({bookQuickPrompts().length - 3})</Text>
              </View>
            </If>
            <View
              onPress={() => {
                editPrompts.set(bookQuickPrompts().map((p) => ({ ...p })));
                promptManagerOpen.set(true);
              }}
              role="button"
              style={{ cursor: "pointer" }}
              class="rounded-lg px-2 py-1 hover:bg-[#EFECE7] dark:hover:bg-[#232220]"
            >
              <Text class="text-[11.5px] text-[#8E8A84]">管理</Text>
            </View>
          </View>

          {/* More Prompts Popover or Slash-Command Menu */}
          <If when={morePromptsOpen() || (slashFilter() !== null && slashFilter()!.length > 0)}>
            <View class="mx-3 mb-2 rounded-xl border border-[#E4E0D8] dark:border-[#2E2C28] bg-white dark:bg-[#1A1917] p-1.5 gap-0.5 shadow-lg">
              <Each of={slashFilter() ?? bookQuickPrompts().slice(3)}>
                {(qp) => (
                  <View
                    onPress={() => {
                      draft.set("");
                      void sendQuestion(qp().prompt);
                    }}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded-lg px-2.5 py-1.5 hover:bg-[#F3F1EC] dark:hover:bg-[#252421]"
                  >
                    <Text class="text-[12px] font-medium text-[#181715] dark:text-[#F5F4F0]">{qp().name}</Text>
                    <Text class="line-clamp-1 text-[11px] text-[#8E8A84]">{qp().prompt}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>

          {/* Composer Footer */}
          <View class="p-3 pt-1.5 border-t border-[#EFECE7] dark:border-[#232220] bg-white dark:bg-[#161514] gap-2">
            <View class="flex-row items-center justify-between">
              <ChatModelPicker />
            </View>
            <View class="flex-row items-end gap-2">
              <View class="flex-1">
                <Input
                  value={draft()}
                  onChange={(e) => onDraftChange(e.value)}
                  onSubmit={() => void sendQuestion()}
                  placeholder="围绕本书提问，或输入 / 呼出快捷提示词…"
                  class="min-h-[36px] rounded-xl border border-[#E4E0D8] dark:border-[#302E2A] bg-[#FAF9F7] dark:bg-[#131211] px-3 py-2 text-[12.5px] text-[#181715] dark:text-[#F5F4F0]"
                />
              </View>
              <SipButton
                label="发送"
                loadingLabel="…"
                loading={() => sending()}
                icon={Send}
                variant="primary"
                onPress={() => void sendQuestion()}
              />
            </View>
          </View>
        </View>
      </If>

      {/* ── TAB 2: 目录 / 书签 / 书内搜索 ────────────────────────────────────── */}
      <If when={props.tab() === "toc"}>
        <View class="flex-1 flex-col overflow-hidden">
          <View class="p-2.5 border-b border-[#EFECE7] dark:border-[#232220] flex-row gap-1 bg-white/70 dark:bg-[#161514]">
            {(
              [
                ["toc", "目录"],
                ["bookmarks", `书签 (${props.bookmarks().length})`],
                ["search", "全书搜索"],
              ] as const
            ).map(([k, lbl]) => (
              <View
                onPress={() => navSubTab.set(k)}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  navSubTab() === k
                    ? "flex-1 items-center rounded-lg bg-[#181715] dark:bg-[#F5F4F0] py-1.5"
                    : "flex-1 items-center rounded-lg hover:bg-[#EFECE7] dark:hover:bg-[#232220] py-1.5"
                }
              >
                <Text
                  class={
                    navSubTab() === k
                      ? "text-[11.5px] font-medium text-white dark:text-[#181715]"
                      : "text-[11.5px] text-[#66625B] dark:text-[#A5A097]"
                  }
                >
                  {lbl}
                </Text>
              </View>
            ))}
          </View>

          <If when={navSubTab() === "toc"}>
            <Scroll class="flex-1" contentStyle={{ padding: 8, gap: 2 }}>
              <If when={props.toc().length === 0}>
                <Text class="p-4 text-[12px] text-[#8E8A84]">本书暂无目录结构</Text>
              </If>
              {renderTocList(props.toc())}
            </Scroll>
          </If>

          <If when={navSubTab() === "bookmarks"}>
            <View class="p-3 border-b border-[#EFECE7] dark:border-[#232220] flex-row gap-2">
              <View class="flex-1">
                <Input
                  value={bookmarkInput()}
                  onChange={(e) => { const v = e.value; bookmarkInput.set(v) }}
                  onSubmit={() => void handleAddBookmark()}
                  placeholder="命名当前位置书签…"
                  class="h-8 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#1A1917] px-2.5 text-[12px] text-[#181715] dark:text-[#F5F4F0]"
                />
              </View>
              <SipButton label="添加" icon={Plus} variant="primary" onPress={() => void handleAddBookmark()} />
            </View>
            <Scroll class="flex-1" contentStyle={{ padding: 10, gap: 8 }}>
              <If when={props.bookmarks().length === 0}>
                <Text class="p-3 text-[12px] text-[#8E8A84]">暂无位置书签，可随时记录重要章节位置。</Text>
              </If>
              <Each of={props.bookmarks()}>
                {(bm) => (
                  <View
                    onPress={() =>
                      props.onJumpTo({ cfi: bm().cfi || undefined, page: bm().page, saveReturnPoint: true })
                    }
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded-xl border border-[#ECE8E0] dark:border-[#272522] bg-white dark:bg-[#191817] p-3 flex-row items-center justify-between gap-2 hover:border-[#D6CFC3]"
                  >
                    <View class="flex-1 min-w-0 gap-0.5">
                      <Text class="line-clamp-1 text-[12.5px] font-medium text-[#181715] dark:text-[#F5F4F0]">
                        {bm().label}
                      </Text>
                      <Text class="text-[11px] text-[#8E8A84]">
                        {bm().chapter || `第 ${bm().page} 页`} · {Math.round(bm().fraction * 100)}%
                      </Text>
                    </View>
                    <View
                      onPress={() => {
                        void handleDeleteBookmark(bm().id);
                      }}
                      role="button"
                      class="p-1.5 rounded hover:bg-[#F3F1EC]"
                    >
                      <Ico icon={Trash2} size={12} class="text-[#8E8A84]" />
                    </View>
                  </View>
                )}
              </Each>
            </Scroll>
          </If>

          <If when={navSubTab() === "search"}>
            <View class="p-3 border-b border-[#EFECE7] dark:border-[#232220] flex-row gap-2">
              <View class="flex-1">
                <Input
                  value={searchQuery()}
                  onChange={(e) => { const v = e.value; searchQuery.set(v) }}
                  onSubmit={() => props.onRunSearch(searchQuery())}
                  placeholder="搜索全书内容（支持中文单字）…"
                  class="h-8 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#1A1917] px-2.5 text-[12px] text-[#181715] dark:text-[#F5F4F0]"
                />
              </View>
              <SipButton
                label="搜"
                loading={() => props.searchBusy()}
                icon={Search}
                variant="primary"
                onPress={() => props.onRunSearch(searchQuery())}
              />
            </View>
            <Scroll class="flex-1" contentStyle={{ padding: 10, gap: 8 }}>
              <If when={props.searchHits().length === 0 && !props.searchBusy()}>
                <Text class="p-3 text-[12px] text-[#8E8A84]">输入关键词回车检索全书，跳转后底部将保留「返回原阅读点」。</Text>
              </If>
              <Each of={props.searchHits()}>
                {(hit) => (
                  <View
                    onPress={() =>
                      props.onJumpTo({
                        cfi: hit().cfi || undefined,
                        page: hit().page || undefined,
                        saveReturnPoint: true,
                      })
                    }
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded-xl border border-[#ECE8E0] dark:border-[#272522] bg-white dark:bg-[#191817] p-3 gap-1 hover:border-[#D6CFC3]"
                  >
                    <Text class="text-[11px] font-medium text-[#AF490C] dark:text-[#FFA45C]">
                      {hit().chapter || (hit().page ? `第 ${hit().page} 页` : "匹配位置")}
                    </Text>
                    <Text class="line-clamp-3 text-[12px] leading-[18px] text-[#35332E] dark:text-[#D4D0C8]">
                      {hit().excerpt}
                    </Text>
                  </View>
                )}
              </Each>
            </Scroll>
          </If>
        </View>
      </If>

      {/* ── TAB 3: 本书笔记（划线、批注、AI 笔记、Obsidian Markdown 导出） ─── */}
      <If when={props.tab() === "notes"}>
        <View class="flex-1 flex-col overflow-hidden">
          <View class="px-3 py-2 border-b border-[#EFECE7] dark:border-[#232220] flex-row items-center justify-between bg-white/70 dark:bg-[#161514]">
            <View class="flex-row items-center gap-1.5">
              <View
                onPress={() => colorFilter.set("all")}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  colorFilter() === "all"
                    ? "rounded-md bg-[#181715] dark:bg-[#F5F4F0] px-2 py-0.5"
                    : "rounded-md px-2 py-0.5 hover:bg-[#EFECE7]"
                }
              >
                <Text class={colorFilter() === "all" ? "text-[11px] text-white dark:text-[#181715]" : "text-[11px] text-[#75716B]"}>
                  全部
                </Text>
              </View>
              {HIGHLIGHT_PALETTE.map((c) => (
                <View
                  onPress={() => colorFilter.set(c.id)}
                  role="button"
                  style={{
                    cursor: "pointer",
                    width: 16,
                    height: 16,
                    borderRadius: 99,
                    backgroundColor: c.dot,
                    borderWidth: colorFilter() === c.id ? 2 : 0,
                    borderColor: "#181715",
                  }}
                />
              ))}
            </View>
            <SipButton label="导出 MD" icon={Copy} variant="secondary" onPress={() => void handleExportBookNote()} />
          </View>

          <Scroll class="flex-1" contentStyle={{ padding: 12, gap: 10 }}>
            <If when={bookHighlights().length === 0}>
              <View class="rounded-xl border border-[#ECE8E0] dark:border-[#272522] bg-white dark:bg-[#181716] p-4 gap-1.5">
                <Text class="text-[12.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                  还没有本书划线或笔记
                </Text>
                <Text class="text-[12px] text-[#8E8A84]">
                  在左侧书页划选任意文字，即可五色高亮、写批注、翻译收录或保存 AI 回答。
                </Text>
              </View>
            </If>
            <Each of={bookHighlights()}>
              {(hl) => {
                const cleanNote = () => stripHighlightColorTag(hl().note);
                const pal = () => parseHighlightColor(hl().color, hl().note);
                return (
                  <View class="rounded-xl border border-[#ECE8E0] dark:border-[#272522] bg-white dark:bg-[#181716] p-3.5 gap-2">
                    <View class="flex-row items-center justify-between">
                      <View class="flex-row items-center gap-1.5">
                        <View class="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: pal().dot }} />
                        <Text class="text-[11px] text-[#8E8A84]">{hl().timeLabel || "书内摘录"}</Text>
                      </View>
                      <View class="flex-row items-center gap-1.5">
                        <If when={hl().sourceKind==="book"}>
                        <View
                          onPress={() => {
                            const url = hl().sourceUrl;
                            if (url.startsWith("sip://book/")) {
                              const qs = url.split("?")[1] || "";
                              const params = new URLSearchParams(qs);
                              props.onJumpTo({
                                cfi: params.get("cfi") || undefined,
                                page: Number(params.get("page")) || undefined,
                                saveReturnPoint: true,
                              });
                            }
                          }}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="rounded px-1.5 py-0.5 hover:bg-[#F3F1EC] dark:hover:bg-[#232220]"
                        >
                          <Text class="text-[11px] font-medium text-[#AF490C] dark:text-[#FFA45C]">↩ 原文</Text>
                        </View>
                        </If>
                        <View
                          onPress={() =>
                            openPosterForQuote({
                              quoteOrig: hl().quoteOrig,
                              quoteZh: hl().quoteZh || cleanNote(),
                              showTitle: props.book().author || "Sip · 细品",
                              episodeTitle: `《${props.book().title}》`,
                              timeLabel: hl().timeLabel,
                              shareUrl: "",
                            })
                          }
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="p-1 rounded hover:bg-[#F3F1EC]"
                        >
                          <Ico icon={ImageIcon} size={11.5} class="text-[#75716B]" />
                        </View>
                        <If when={hl().sourceKind==="book"}><View
                          onPress={() => void deleteHighlightById(hl().id)}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="p-1 rounded hover:bg-[#F3F1EC]"
                        >
                          <Ico icon={Trash2} size={11.5} class="text-[#8E8A84]" />
                        </View></If>
                      </View>
                    </View>

                    {/* Soft rounded quote block without left vertical accent bar */}
                    <View class={`rounded-lg px-3 py-2 ${pal().cardClass}`}>
                      <Text class="text-[12.5px] leading-[19px] text-[#24231F] dark:text-[#F0EDE6]">
                        {hl().quoteOrig}
                      </Text>
                    </View>

                    <If when={editingNoteId() === hl().id}>
                      <View class="gap-1.5">
                        <Input
                          value={editingNoteVal()}
                          onChange={(e) => { const v = e.value; editingNoteVal.set(v) }}
                          class="h-8 rounded-lg border border-[#E4E0D8] px-2.5 text-[12px]"
                        />
                        <View class="flex-row justify-end gap-1.5">
                          <SipButton label="取消" variant="secondary" onPress={() => editingNoteId.set(null)} />
                          <SipButton
                            label="保存批注"
                            variant="primary"
                            onPress={async () => {
                              const nextNote = editingNoteVal().trim();
                              await sipApi.updateHighlightNote(hl().id, nextNote);
                              highlights.update((list) =>
                                list.map((x) => (x.id === hl().id ? { ...x, note: nextNote } : x))
                              );
                              editingNoteId.set(null);
                            }}
                          />
                        </View>
                      </View>
                    </If>

                    <If when={hl().sourceKind==="weread" && !!cleanNote()}>
                      <Text class="text-[12px] text-[#78726A]">{cleanNote()}</Text>
                    </If>
                    <If when={hl().sourceKind==="book" && editingNoteId() !== hl().id}>
                      <View
                        onPress={() => {
                          editingNoteId.set(hl().id);
                          editingNoteVal.set(cleanNote());
                        }}
                        role="button"
                        style={{ cursor: "pointer" }}
                      >
                        <If
                          when={Boolean(cleanNote())}
                          else={
                            <Text class="text-[12px] leading-[18px] text-[#8E8A84]">
                              点击添加批注…
                            </Text>
                          }
                        >
                          <TextView
                            markdown={cleanNote()}
                            styles={{
                              ...chatMarkdownStyles(),
                              root: {
                                ...chatMarkdownStyles().root,
                                fontSize: 12.5,
                                lineHeight: 20,
                              },
                            }}
                            class="text-[#4A4741] dark:text-[#C5C0B6]"
                          />
                        </If>
                      </View>
                    </If>
                  </View>
                );
              }}
            </Each>
          </Scroll>
        </View>
      </If>

      {/* ── TAB 4: 知识卡片（读书卡片组） ──────────────────────────────────── */}
      <If when={props.tab() === "cards"}>
        <View class="flex-1 flex-col overflow-hidden p-3.5 gap-3">
          <View class="flex-row items-center justify-between">
            <Text class="text-[12.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
              读书知识卡片 {cardsSlides().length > 0 ? `(${cardIndex() + 1}/${cardsSlides().length})` : ""}
            </Text>
            <SipButton
              label={cardsSlides().length > 0 ? "重新生成" : "生成卡片"}
              loadingLabel="提炼中…"
              loading={() => cardsLoading()}
              icon={RefreshCw}
              variant="primary"
              onPress={() => void handleGenerateBookCards(cardsSlides().length > 0)}
            />
          </View>
          <If when={cardsSlides().length === 0 && !cardsLoading()}>
            <View class="rounded-xl border border-[#ECE8E0] dark:border-[#272522] bg-white dark:bg-[#181716] p-4 gap-2">
              <Text class="text-[12.5px] font-medium text-[#181715] dark:text-[#F5F4F0]">
                把本书划线与当前章节一键提炼为读书卡片
              </Text>
              <Text class="text-[12px] leading-[18px] text-[#8E8A84]">
                自动汇聚你在本书留下的金句批注与当前阅读章节，生成结构化精读卡片，并支持一键转成 1080p 海报分享。
              </Text>
            </View>
          </If>
          <If when={cardsSlides().length > 0}>
            {() => {
              const slide = () => cardsSlides()[cardIndex()] ?? cardsSlides()[0];
              return (
                <View class="flex-1 flex-col gap-3">
                  <Scroll class="flex-1 rounded-2xl border border-[#E6E1D7] dark:border-[#2E2C28] bg-[#FAF8F2] dark:bg-[#1A1917]" contentStyle={{ padding: 18, gap: 10 }}>
                    <Text class="text-[10.5px] font-semibold text-[#AF490C] dark:text-[#FFA45C] uppercase">
                      {slide().kicker || `《${props.book().title}》`}
                    </Text>
                    <Text class="text-[17px] font-bold leading-[24px] text-[#181715] dark:text-[#F5F4F0]">
                      {slide().title}
                    </Text>
                    <If when={Boolean(slide().subtitle)}>
                      <Text class="text-[12.5px] text-[#75716B]">{slide().subtitle}</Text>
                    </If>
                    <If when={Boolean(slide().body)}>
                      <Text class="text-[13px] leading-[21px] text-[#35332E] dark:text-[#D4D0C8]">
                        {slide().body}
                      </Text>
                    </If>
                    <Each of={slide().bullets || []}>
                      {(b) => (
                        <View class="flex-row gap-2">
                          <Text class="text-[12px] text-[#AF490C] dark:text-[#FFA45C]">•</Text>
                          <Text class="flex-1 text-[12.5px] leading-[19px] text-[#35332E] dark:text-[#D4D0C8]">
                            {b()}
                          </Text>
                        </View>
                      )}
                    </Each>
                    <If when={Boolean(slide().quote)}>
                      <View class="rounded-xl bg-[#F0ECE2] dark:bg-[#23221F] p-3">
                        <Text class="text-[12.5px] leading-[19px] text-[#2B2822] dark:text-[#E5E0D6]">
                          “{slide().quote}”
                        </Text>
                      </View>
                    </If>
                  </Scroll>
                  <View class="flex-row items-center justify-between">
                    <SipButton
                      label="上一张"
                      variant="secondary"
                      disabled={() => cardIndex() <= 0}
                      onPress={() => cardIndex.update((i) => Math.max(0, i - 1))}
                    />
                    <SipButton
                      label="生成海报"
                      icon={ImageIcon}
                      variant="secondary"
                      onPress={() =>
                        openPosterForQuote({
                          quoteOrig: slide().quote || slide().title,
                          quoteZh: slide().body || slide().bullets.join("；"),
                          showTitle: props.book().author || "读书笔记",
                          episodeTitle: `《${props.book().title}》`,
                          timeLabel: cardsSource(),
                          shareUrl: "",
                        })
                      }
                    />
                    <SipButton
                      label="下一张"
                      variant="secondary"
                      disabled={() => cardIndex() >= cardsSlides().length - 1}
                      onPress={() => cardIndex.update((i) => Math.min(cardsSlides().length - 1, i + 1))}
                    />
                  </View>
                </View>
              );
            }}
          </If>
        </View>
      </If>

      {/* Custom Modal: Save AI Reply As Note */}
      <If when={Boolean(savingNoteKey())}>
        <View class="absolute inset-0 bg-black/35 items-center justify-center p-4">
          <View class="w-full rounded-2xl border border-[#E6E4DF] dark:border-[#2E2C28] bg-white dark:bg-[#191817] p-4 gap-3 shadow-xl">
            <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
              保存 AI 回答到本书笔记
            </Text>
            <Input
              value={savingNoteTitle()}
              onChange={(e) => { const v = e.value; savingNoteTitle.set(v) }}
              placeholder="笔记标题（已本地自动提取，可修改）"
              class="h-8 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-[#FAF9F7] dark:bg-[#131211] px-2.5 text-[12.5px] text-[#181715] dark:text-[#F5F4F0]"
            />
            <View class="flex-row justify-end gap-2">
              <SipButton label="取消" variant="secondary" onPress={() => savingNoteKey.set(null)} />
              <SipButton label="保存" variant="primary" onPress={() => void commitSaveAiReply()} />
            </View>
          </View>
        </View>
      </If>

      {/* Custom Modal: Confirm Delete Chat */}
      <If when={Boolean(confirmDeleteChatId())}>
        <View class="absolute inset-0 bg-black/35 items-center justify-center p-4">
          <View class="w-full rounded-2xl border border-[#E6E4DF] dark:border-[#2E2C28] bg-white dark:bg-[#191817] p-4 gap-3 shadow-xl">
            <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
              删除这条阅读对话？
            </Text>
            <Text class="text-[12px] text-[#8E8A84]">删除后无法恢复。</Text>
            <View class="flex-row justify-end gap-2">
              <SipButton label="取消" variant="secondary" onPress={() => confirmDeleteChatId.set(null)} />
              <SipButton
                label="确认删除"
                variant="accent"
                onPress={async () => {
                  const id = confirmDeleteChatId();
                  confirmDeleteChatId.set(null);
                  if (!id) return;
                  await sipApi.deleteBookChat(id);
                  const remaining = props.chats().filter((c) => c.id !== id);
                  props.onChatsChanged(remaining);
                  if (activeSessionId() === id) activeSessionId.set(remaining[0]?.id ?? "");
                }}
              />
            </View>
          </View>
        </View>
      </If>

      {/* Custom Modal: Manage Up to 20 Custom Quick Prompts */}
      <If when={promptManagerOpen()}>
        <View class="absolute inset-0 bg-black/40 items-center justify-center p-3">
          <View class="w-full max-h-[85%] rounded-2xl border border-[#E6E4DF] dark:border-[#2E2C28] bg-white dark:bg-[#191817] p-4 gap-3 shadow-2xl flex-col">
            <View class="flex-row items-center justify-between">
              <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                自定义伴读提示词 ({editPrompts().length}/20)
              </Text>
              <View onPress={() => promptManagerOpen.set(false)} role="button" style={{ cursor: "pointer" }}>
                <Ico icon={X} size={14} class="text-[#8E8A84]" />
              </View>
            </View>
            <Scroll class="flex-1" contentStyle={{ gap: 8 }}>
              <Each of={editPrompts()}>
                {(item, idx) => (
                  <View class="rounded-xl border border-[#ECE8E0] dark:border-[#2A2825] p-2.5 gap-1.5">
                    <View class="flex-row items-center gap-2">
                      <View class="flex-1">
                        <Input
                          value={item().name}
                          onChange={(e) => {
                            const v = e.value;
                            editPrompts.update((arr) =>
                              arr.map((p, i) => (i === idx() ? { ...p, name: v } : p))
                            );
                          }}
                          placeholder="按钮名称"
                          class="h-7 rounded border border-[#E4E0D8] px-2 text-[12px]"
                        />
                      </View>
                      <View
                        onPress={() =>
                          editPrompts.update((arr) => arr.filter((_, i) => i !== idx()))
                        }
                        role="button"
                        style={{ cursor: "pointer" }}
                        class="p-1"
                      >
                        <Ico icon={Trash2} size={12} class="text-[#B91C1C]" />
                      </View>
                    </View>
                    <Input
                      value={item().prompt}
                      onChange={(e) => {
                        const v = e.value;
                        editPrompts.update((arr) =>
                          arr.map((p, i) => (i === idx() ? { ...p, prompt: v } : p))
                        );
                      }}
                      placeholder="实际发送给 AI 的完整 Prompt"
                      class="min-h-[44px] rounded border border-[#E4E0D8] px-2 py-1 text-[11.5px]"
                    />
                  </View>
                )}
              </Each>
            </Scroll>
            <View class="flex-row items-center justify-between pt-2 border-t border-[#EFECE7] dark:border-[#232220]">
              <View class="flex-row gap-1.5">
                <SipButton
                  label="新增"
                  icon={Plus}
                  variant="secondary"
                  disabled={() => editPrompts().length >= 20}
                  onPress={() =>
                    editPrompts.update((arr) => [
                      ...arr,
                      { id: `custom-${Date.now()}`, name: "", prompt: "" },
                    ])
                  }
                />
                <SipButton
                  label="恢复默认"
                  icon={RotateCcw}
                  variant="secondary"
                  onPress={async () => {
                    await saveQuickPromptsList(null, true);
                    promptManagerOpen.set(false);
                  }}
                />
              </View>
              <SipButton
                label="保存"
                variant="primary"
                onPress={async () => {
                  await saveQuickPromptsList(editPrompts(), false);
                  promptManagerOpen.set(false);
                }}
              />
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
