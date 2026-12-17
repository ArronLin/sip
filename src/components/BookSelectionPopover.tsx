/**
 * [INPUT]: depends on nsh primitives (Clipboard, computed, effect, Scroll, signal, Text, View), sipApi, appStore (notify, saveHighlight, vocabBook), selection (Passage, wordSource), WordCard (englishTerm, openWordCard), Icons, SipSpinner
 * [OUTPUT]: exports BookSelectionPopover (inline non-blocking lookup card with 1-click vocab save & deep WordCard expansion, plus inline contextual translation card that saves English words/short phrases to vocab and longer passages as bilingual highlights)
 * [POS]: Lightweight anchored popover inside BookReaderWorkspace preserving reading flow without full-screen modal interruption
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Clipboard, computed, effect, Scroll, signal, Text, View } from "nsh";
import { sipApi } from "../api/client";
import { notify, saveHighlight, vocabBook } from "../store/appStore";
import { wordSource, type Passage } from "../store/selection";
import type { BookLookupResponse } from "../types";
import { BookOpen, Check, Copy, Highlighter, Ico, Languages, Plus, RefreshCw, X } from "./Icons";
import { SipSpinner } from "./SipArt";
import { englishTerm, openWordCard } from "./WordCard";

export type BookPopoverMode = "lookup" | "translate";

interface BookSelectionPopoverProps {
  mode: () => BookPopoverMode;
  passage: () => Passage;
  onModeChange: (next: BookPopoverMode) => void;
  onClose: () => void;
}

export function BookSelectionPopover(props: BookSelectionPopoverProps) {
  const lookupData = signal<BookLookupResponse | null>(null);
  const lookupLoading = signal(false);
  const savingVocab = signal(false);

  const transText = signal("");
  const transLoading = signal(false);
  const transEngine = signal<"auto" | "ai">("auto");
  const savingHighlight = signal(false);

  let reqSeq = 0;

  const isWordLikeSelection = computed(() => {
    const raw = props.passage().quote.quoteOrig.trim().replace(/^["'“”‘’(\[\s]+|["'“”‘’)\]\s]+$/g, "");
    if (!raw || raw.length > 40 || /[\r\n.!?;:，。！？；：]/.test(raw)) return false;
    const words = raw.split(/\s+/).filter(Boolean);
    if (words.length < 1 || words.length > 3) return false;
    return words.every((w) => /^[A-Za-z]+(?:['’-][A-Za-z]+)*$/.test(w));
  });

  const term = computed(() => {
    const raw = props.passage().quote.quoteOrig.trim();
    return englishTerm(raw) || raw.slice(0, 40);
  });

  const alreadyInVocab = computed(() => {
    const w = term().toLowerCase();
    return (vocabBook()?.words ?? []).some((item) => item.word.trim().toLowerCase() === w);
  });

  async function runLookup() {
    const seq = ++reqSeq;
    const p = props.passage();
    lookupLoading.set(true);
    lookupData.set(null);
    try {
      const res = await sipApi.bookLookup({
        text: term(),
        sentence: p.sentence,
        passage: p.sentence,
        bookTitle: p.quote.sourceTitle,
        target: "zh-CN",
        engine: "auto",
        translateOnly: false,
      });
      if (seq === reqSeq) lookupData.set(res);
    } catch {
      // silent fallback
    } finally {
      if (seq === reqSeq) lookupLoading.set(false);
    }
  }

  async function runTranslate(engineOverride?: "auto" | "ai") {
    const eng = engineOverride ?? transEngine();
    const seq = ++reqSeq;
    const p = props.passage();
    transLoading.set(true);
    transText.set("");
    try {
      const res = await sipApi.bookLookup({
        text: p.quote.quoteOrig,
        sentence: p.sentence,
        passage: p.sentence,
        bookTitle: p.quote.sourceTitle,
        target: "zh-CN",
        engine: eng,
        translateOnly: true,
      });
      if (seq === reqSeq) {
        transText.set((res.translation || res.meaning || "").trim());
      }
    } catch {
      if (seq === reqSeq) transText.set("翻译暂不可用，请切换引擎或重试");
    } finally {
      if (seq === reqSeq) transLoading.set(false);
    }
  }

  effect(() => {
    const m = props.mode();
    const _text = props.passage().quote.quoteOrig;
    void _text;
    if (m === "lookup") {
      void runLookup();
    } else {
      void runTranslate();
    }
  });

  async function handleSaveVocab() {
    if (savingVocab() || alreadyInVocab()) return;
    const p = props.passage();
    const d = lookupData();
    const meaning = (d?.meaning || d?.translation || transText() || "").trim() || "待补充释义";
    const src = wordSource(p);
    savingVocab.set(true);
    try {
      const savedWord = (d?.term || d?.lemma || term()).trim();
      const nextBook = await sipApi.addVocabWord({
        word: savedWord,
        ipa: d?.phonetic || undefined,
        meaning,
        tag: d?.senses?.[0]?.pos || undefined,
        sentence: p.sentence,
        episodeId: src.episodeId,
        episodeTitle: src.episodeTitle,
        showTitle: src.showTitle,
      });
      vocabBook.set(nextBook);
      notify(`已收藏单词「${savedWord}」到生词本`);
    } catch (e) {
      notify(`收藏失败：${String(e)}`, "error");
    } finally {
      savingVocab.set(false);
    }
  }

  async function handleSaveBilingualHighlight() {
    if (savingHighlight()) return;
    const p = props.passage();
    const zh = transText().trim();
    savingHighlight.set(true);
    try {
      const item = await saveHighlight(
        {
          ...p.quote,
          quoteZh: zh || p.quote.quoteZh,
          color: "amber",
          tags: ["双语摘录"],
        },
        "已存为双语划线",
      );
      if (item) {
        p.onSaved?.();
        props.onClose();
      }
    } finally {
      savingHighlight.set(false);
    }
  }

  function handleOpenDeepWordCard() {
    const p = props.passage();
    props.onClose();
    openWordCard({ ...wordSource(p), choices: p.quote.quoteOrig }, term());
  }

  return (
    <View
      style={{ width: 348 }}
      class="rounded-2xl border border-border bg-card shadow-lg overflow-hidden"
    >
      {/* Compact Header */}
      <View class="flex-row items-center justify-between px-3.5 py-2.5 border-b border-border/70 bg-secondary/40">
        <View class="flex-row items-center gap-1.5">
          <View
            onPress={() => props.onModeChange("lookup")}
            role="button"
            style={{ cursor: "pointer" }}
            class={
              props.mode() === "lookup"
                ? "flex-row items-center gap-1 rounded-md bg-card border border-border/70 px-2 py-0.5"
                : "flex-row items-center gap-1 rounded-md px-2 py-0.5 hover:bg-secondary active:opacity-75"
            }
          >
            <Ico icon={BookOpen} size={11.5} class="text-foreground" />
            <Text class={props.mode() === "lookup" ? "text-[11.5px] font-medium text-foreground" : "text-[11.5px] text-muted-foreground"}>
              查词
            </Text>
          </View>
          <View
            onPress={() => props.onModeChange("translate")}
            role="button"
            style={{ cursor: "pointer" }}
            class={
              props.mode() === "translate"
                ? "flex-row items-center gap-1 rounded-md bg-card border border-border/70 px-2 py-0.5"
                : "flex-row items-center gap-1 rounded-md px-2 py-0.5 hover:bg-secondary active:opacity-75"
            }
          >
            <Ico icon={Languages} size={11.5} class="text-foreground" />
            <Text class={props.mode() === "translate" ? "text-[11.5px] font-medium text-foreground" : "text-[11.5px] text-muted-foreground"}>
              翻译
            </Text>
          </View>
        </View>

        <View
          onPress={props.onClose}
          role="button"
          accessibilityLabel="关闭浮卡"
          style={{ cursor: "pointer" }}
          class="rounded-md p-1 hover:bg-secondary active:opacity-75"
        >
          <Ico icon={X} size={13} class="text-muted-foreground" />
        </View>
      </View>

      {/* Body: Inline Lookup */}
      <If when={props.mode() === "lookup"}>
        <View class="p-3.5 gap-2.5">
          <View class="flex-row items-baseline justify-between gap-2">
            <View class="flex-row items-baseline gap-2 flex-1 min-w-0">
              <Text class="text-[16px] font-semibold text-foreground">{lookupData()?.term || lookupData()?.lemma || term()}</Text>
              <If when={Boolean(lookupData()?.phonetic)}>
                <Text class="text-[11.5px] font-mono text-muted-foreground">{lookupData()!.phonetic}</Text>
              </If>
            </View>
            <If when={Boolean(lookupData()?.senses?.[0]?.pos)}>
              <View class="rounded bg-secondary px-1.5 py-0.5">
                <Text class="text-[10px] text-muted-foreground">{lookupData()!.senses![0].pos}</Text>
              </View>
            </If>
          </View>

          <If
            when={!lookupLoading()}
            else={
              <View class="flex-row items-center gap-2 py-2">
                <SipSpinner size={12} />
                <Text class="text-[12px] text-muted-foreground">正在查询离线词典…</Text>
              </View>
            }
          >
            <Scroll style={{ maxHeight: 112 }}>
              <Text class="text-[12.5px] leading-[19.5px] text-foreground/90">
                {(lookupData()?.meaning || lookupData()?.translation || "未查到词条，可点下方「翻译」或「深度词卡」").trim()}
              </Text>
            </Scroll>
          </If>

          <View class="flex-row items-center justify-between pt-2 border-t border-border/65">
            <View
              onPress={handleOpenDeepWordCard}
              role="button"
              style={{ cursor: "pointer" }}
              class="rounded-lg px-2 py-1 hover:bg-secondary active:opacity-75"
            >
              <Text class="text-[11.5px] text-muted-foreground">深度词卡 · 发音/Anki</Text>
            </View>

            <View
              onPress={() => void handleSaveVocab()}
              role="button"
              style={{ cursor: alreadyInVocab() ? "default" : "pointer" }}
              class={
                alreadyInVocab()
                  ? "flex-row items-center gap-1 rounded-lg bg-emerald-600/12 px-2.5 py-1"
                  : "flex-row items-center gap-1 rounded-lg bg-primary px-2.5 py-1 hover:opacity-90 active:opacity-75"
              }
            >
              <If
                when={savingVocab()}
                else={
                  <Ico
                    icon={alreadyInVocab() ? Check : Plus}
                    size={12}
                    class={alreadyInVocab() ? "text-emerald-600 dark:text-emerald-400" : "text-primary-foreground"}
                  />
                }
              >
                <SipSpinner size={11} />
              </If>
              <Text
                class={
                  alreadyInVocab()
                    ? "text-[11.5px] font-medium text-emerald-600 dark:text-emerald-400"
                    : "text-[11.5px] font-medium text-primary-foreground"
                }
              >
                {alreadyInVocab() ? "已在生词本" : savingVocab() ? "收录中…" : "收藏单词"}
              </Text>
            </View>
          </View>
        </View>
      </If>

      {/* Body: Inline Translation */}
      <If when={props.mode() === "translate"}>
        <View class="p-3.5 gap-2.5">
          <View class="flex-row items-center justify-between">
            <View class="flex-row items-center gap-1 rounded-md bg-secondary p-0.5">
              {(
                [
                  ["auto", "极速"],
                  ["ai", "AI 语境"],
                ] as const
              ).map(([id, label]) => (
                <View
                  onPress={() => {
                    transEngine.set(id);
                    void runTranslate(id);
                  }}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class={
                    transEngine() === id
                      ? "rounded px-2 py-0.5 bg-card"
                      : "rounded px-2 py-0.5 hover:bg-muted/60 active:opacity-75"
                  }
                >
                  <Text
                    class={
                      transEngine() === id
                        ? "text-[10.5px] font-medium text-foreground"
                        : "text-[10.5px] text-muted-foreground"
                    }
                  >
                    {label}
                  </Text>
                </View>
              ))}
            </View>

            <View
              onPress={() => void runTranslate()}
              role="button"
              accessibilityLabel="重新翻译"
              style={{ cursor: "pointer" }}
              class="rounded-md p-1 hover:bg-secondary active:opacity-75"
            >
              <Ico icon={RefreshCw} size={11.5} class="text-muted-foreground" />
            </View>
          </View>

          <If
            when={!transLoading()}
            else={
              <View class="flex-row items-center gap-2 py-2">
                <SipSpinner size={12} />
                <Text class="text-[12px] text-muted-foreground">正在翻译选文…</Text>
              </View>
            }
          >
            <Scroll style={{ maxHeight: 150 }}>
              <Text class="text-[13px] leading-[21px] text-foreground">
                {transText() || "暂无译文"}
              </Text>
            </Scroll>
          </If>

          <View class="flex-row items-center justify-between pt-2 border-t border-border/65">
            <View
              onPress={() => {
                if (!transText().trim()) return;
                void Clipboard.write({ text: transText().trim() }).then(() => notify("已复制译文"));
              }}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center gap-1 rounded-lg px-2 py-1 hover:bg-secondary active:opacity-75"
            >
              <Ico icon={Copy} size={11.5} class="text-muted-foreground" />
              <Text class="text-[11.5px] text-muted-foreground">复制译文</Text>
            </View>

            <If
              when={isWordLikeSelection()}
              else={
                <View
                  onPress={() => void handleSaveBilingualHighlight()}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class="flex-row items-center gap-1 rounded-lg bg-primary px-2.5 py-1 hover:opacity-90 active:opacity-75"
                >
                  <If when={savingHighlight()} else={<Ico icon={Highlighter} size={11.5} class="text-primary-foreground" />}>
                    <SipSpinner size={11} />
                  </If>
                  <Text class="text-[11.5px] font-medium text-primary-foreground">
                    {savingHighlight() ? "保存中…" : "存为双语划线"}
                  </Text>
                </View>
              }
            >
              <View
                onPress={() => void handleSaveVocab()}
                role="button"
                style={{ cursor: alreadyInVocab() ? "default" : "pointer" }}
                class={
                  alreadyInVocab()
                    ? "flex-row items-center gap-1 rounded-lg bg-emerald-600/12 px-2.5 py-1"
                    : "flex-row items-center gap-1 rounded-lg bg-primary px-2.5 py-1 hover:opacity-90 active:opacity-75"
                }
              >
                <If
                  when={savingVocab()}
                  else={
                    <Ico
                      icon={alreadyInVocab() ? Check : Plus}
                      size={12}
                      class={alreadyInVocab() ? "text-emerald-600 dark:text-emerald-400" : "text-primary-foreground"}
                    />
                  }
                >
                  <SipSpinner size={11} />
                </If>
                <Text
                  class={
                    alreadyInVocab()
                      ? "text-[11.5px] font-medium text-emerald-600 dark:text-emerald-400"
                      : "text-[11.5px] font-medium text-primary-foreground"
                  }
                >
                  {alreadyInVocab() ? "已在生词本" : savingVocab() ? "收录中…" : "收藏生词"}
                </Text>
              </View>
            </If>
          </View>
        </View>
      </If>
    </View>
  );
}
