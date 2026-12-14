/**
 * [INPUT]: WordCard 提供发音、原声与收藏出处。SIP_ACCENT 提供品牌橙。depends on nsh primitives (Clipboard), Input from "nsh/base", sipApi, appStore, Icons, SipEmptyState、createReviewBlink
 * [OUTPUT]: exports VocabView integrated with subcast-core::vocab (offline dict + AI lookup, SM-2/FSRS flashcard review, Anki .apkg & CSV export)
 * [POS]: Dedicated Knowledge Studio view rendered when activeChannel.mode === "vocab"
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { PronounceButton, vocabSource } from "./WordCard";
import { SIP_ACCENT } from "../utils/tokens";
import { Clipboard, computed, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  loadVocabBook,
  notify,
  sidebarVisible,
  vocabBook,
  vocabLoading,
} from "../store/appStore";
import type { VocabLookupResult } from "../types";
import {
  Copy,
  Download,
  GraduationCap,
  Ico,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Trash2,
} from "./Icons";
import { createReviewBlink } from "./SipPixelFriend";
import { SipEmptyState } from "./SipEmptyState";

export function VocabView() {
  const mode = signal<"review" | "all">("review");
  const lookupQuery = signal("");
  const lookupResult = signal<VocabLookupResult | null>(null);
  const lookingUp = signal(false);
  const manualMeaning = signal("");
  const manualSentence = signal("");

  const blink = createReviewBlink();
  const revealed = signal(false);
  const ratingBusy = signal(false);
  const ankiSyncBusy = signal(false);

  const dueList = computed(() => vocabBook()?.due ?? []);
  const allWords = computed(() => vocabBook()?.words ?? []);
  const stats = computed(
    () =>
      vocabBook()?.stats ?? {
        total: 0,
        dueCount: 0,
        masteredCount: 0,
        todayReviewed: 0,
      }
  );
  const currentCard = computed(() => dueList()[0] ?? null);

  async function handleLookup() {
    const w = lookupQuery().trim();
    if (!w || lookingUp()) return;
    lookingUp.set(true);
    try {
      const res = await sipApi.lookupVocab(w);
      lookupResult.set(res);
      manualMeaning.set(res.source==="manual"?"":res.meaning);
    } catch (e) {
      notify(`查词失败：${String(e)}`, "error");
    } finally {
      lookingUp.set(false);
    }
  }

  async function handleAddWord() {
    const res = lookupResult();
    const word = (res?.word ?? lookupQuery()).trim();
    const meaning = manualMeaning().trim();
    if (!word) return;
    try {
      const updated = await sipApi.addVocabWord({
        word,
        ipa: res?.ipa ?? "",
        meaning: meaning || "待补充释义",
        tag: res?.tag ?? "",
        sentence: manualSentence().trim(),
      });
      vocabBook.set(updated);
      lookupQuery.set("");
      lookupResult.set(null);
      manualMeaning.set("");
      manualSentence.set("");
      notify(`已将「${word}」加入生词本`);
    } catch (e) {
      notify(`添加失败：${String(e)}`, "error");
    }
  }

  async function handleRate(grade: 1 | 2 | 3 | 4) {
    const card = currentCard();
    if (!card || ratingBusy()) return;
    ratingBusy.set(true);
    try {
      const res = await sipApi.rateVocabWord(card.id, grade);
      vocabBook.set(res.book);
      if (mode() === "review" && res.book.due.length === 0 && res.book.stats.dueCount === 0) {
        blink.play();
      }
      revealed.set(false);
    } catch (e) {
      notify(`复习记录失败：${String(e)}`, "error");
    } finally {
      ratingBusy.set(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      const updated = await sipApi.deleteVocabWord(id);
      vocabBook.set(updated);
      notify("已从生词本移除");
    } catch (e) {
      notify(`移除失败：${String(e)}`, "error");
    }
  }

  async function handleExportAnki() {
    try {
      const res = await sipApi.exportVocabAnki();
      notify(`已导出 ${res.count} 张 Anki 卡片至：${res.path}`);
    } catch (e) {
      notify(`Anki 导出失败：${String(e)}`, "error");
    }
  }

  async function handleSyncAnkiConnect() {
    if (ankiSyncBusy()) return;
    ankiSyncBusy.set(true);
    try {
      const res = await sipApi.ankiSync({});
      notify(`已同步至 AnkiConnect（${res.deck}）：新增 ${res.added ?? 0} 词，跳过 ${res.skipped ?? 0} 词`);
    } catch (e) {
      notify(String(e), "error");
    } finally {
      ankiSyncBusy.set(false);
    }
  }

  async function handleCopyCsv() {
    try {
      const res = await sipApi.exportVocabCsv();
      await Clipboard.write({ text: res.csv });
      notify(`已复制 ${res.count} 条生词 CSV 到剪贴板`);
    } catch (e) {
      notify(`复制 CSV 失败：${String(e)}`, "error");
    }
  }

  return (
    <View class="flex-1 bg-background flex-col">
      {/* Header */}
      <View
        desktop={{ windowDrag: true }}
        class="flex-row items-center justify-between px-5 border-b border-border"
        style={{ height: 46 }}
      >
        <View class="flex-row items-center gap-2.5">
          <View
            onPress={() => sidebarVisible.update((v) => !v)}
            role="button"
            class="p-1.5 rounded-md active:bg-muted"
          >
            <Ico
              icon={sidebarVisible() ? PanelLeftClose : PanelLeftOpen}
              size={15}
              class="text-muted-foreground"
            />
          </View>
          <Ico icon={GraduationCap} size={16} class={SIP_ACCENT.icon} />
          <Text class="text-[15px] font-semibold text-foreground">
            生词与闪卡 · 间隔复习
          </Text>
        </View>

        <View class="flex-row items-center gap-2">
          <View
            onPress={() => void handleSyncAnkiConnect()}
            role="button"
            style={{ cursor: "pointer" }}
            class="flex-row items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 hover:bg-accent"
          >
            <Text class="text-[12px] text-foreground">
              {ankiSyncBusy() ? "同步中…" : "同步 AnkiConnect"}
            </Text>
          </View>
          <View
            onPress={() => void handleCopyCsv()}
            role="button"
            class="flex-row items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5"
          >
            <Ico icon={Copy} size={12} class="text-muted-foreground" />
            <Text class="text-[12px] text-foreground">复制 CSV</Text>
          </View>
          <View
            onPress={() => void handleExportAnki()}
            role="button"
            class="flex-row items-center gap-1 rounded-lg bg-primary px-3 py-1.5"
          >
            <Ico icon={Download} size={12} class="text-primary-foreground" />
            <Text class="text-[12px] font-medium text-primary-foreground">
              导出 Anki (.apkg)
            </Text>
          </View>
        </View>
      </View>

      {/* Stats + Mode Switch + Quick Lookup Bar */}
      <View class="px-6 py-3.5 border-b border-border bg-muted gap-3">
        <View class="flex-row items-center justify-between gap-3">
          <View class="flex-row items-center gap-1.5">
            <View
              onPress={() => mode.set("review")}
              role="button"
              class={
                mode() === "review"
                  ? "rounded-md bg-primary px-3 py-1"
                  : "rounded-md px-3 py-1"
              }
            >
              <Text
                class={
                  mode() === "review"
                    ? "text-[12px] font-medium text-primary-foreground"
                    : "text-[12px] text-muted-foreground"
                }
              >
                闪卡复习 ({stats().dueCount})
              </Text>
            </View>
            <View
              onPress={() => mode.set("all")}
              role="button"
              class={
                mode() === "all"
                  ? "rounded-md bg-primary px-3 py-1"
                  : "rounded-md px-3 py-1"
              }
            >
              <Text
                class={
                  mode() === "all"
                    ? "text-[12px] font-medium text-primary-foreground"
                    : "text-[12px] text-muted-foreground"
                }
              >
                全部生词 ({stats().total})
              </Text>
            </View>
          </View>

          <View class="flex-row items-center gap-4">
            <Text class="text-[12px] text-muted-foreground">今日已复习：{stats().todayReviewed}</Text>
            <Text class="text-[12px] text-muted-foreground">已掌握：{stats().masteredCount}</Text>
          </View>
        </View>

        {/* Quick Lookup & Add Word */}
        <View class="flex-row items-center gap-2">
          <View class="flex-1 flex-row items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5">
            <Ico icon={Search} size={13} class="text-muted-foreground" />
            <Input
              value={lookupQuery()}
              placeholder="输入英文单词或短语…"
              onChange={(e) => lookupQuery.set(e.value)}
              onSubmit={() => void handleLookup()}
              class="flex-1 text-[13px] text-foreground"
            />
          </View>
          <View
            onPress={() => void handleLookup()}
            role="button"
            class="rounded-lg bg-[#B74C09] px-4 py-1.5"
          >
            <Text class="text-[12px] font-medium text-white">
              {lookingUp() ? "查询中…" : "查词"}
            </Text>
          </View>
        </View>

        <If when={lookupResult()}>
          {(res) => (
            <View class="rounded-xl border border-border bg-card p-3.5 gap-2.5">
              <View class="flex-row items-center justify-between">
                <View class="flex-row items-center gap-2">
                  <Text class="text-[16px] font-bold text-foreground">
                    {res().word}
                  </Text>
                  <If when={res().ipa !== ""}>
                    <Text class="text-[12px] font-mono text-muted-foreground">/{res().ipa}/</Text>
                  </If>
                  <PronounceButton word={res().word}/>
                  <If when={res().tag !== ""}>
                    <View class="rounded bg-muted px-1.5 py-0.5">
                      <Text class="text-[10px] text-sip-accent">
                        {res().tag}
                      </Text>
                    </View>
                  </If>
                </View>
                <View
                  onPress={() => void handleAddWord()}
                  role="button"
                  class="flex-row items-center gap-1 rounded-lg bg-primary px-3 py-1"
                >
                  <Ico icon={Plus} size={12} class="text-primary-foreground" />
                  <Text class="text-[12px] font-medium text-primary-foreground">
                    收入生词本
                  </Text>
                </View>
              </View>
              <View class="rounded-lg border border-border bg-background px-2.5 py-1.5">
                <Input
                  value={manualMeaning()}
                  placeholder="中文释义…"
                  onChange={(e) => manualMeaning.set(e.value)}
                  class="text-[12px] text-foreground"
                />
              </View>
              <View class="rounded-lg border border-border bg-background px-2.5 py-1.5">
                <Input
                  value={manualSentence()}
                  placeholder="附带原句语境（可选）…"
                  onChange={(e) => manualSentence.set(e.value)}
                  class="text-[12px] text-foreground"
                />
              </View>
            </View>
          )}
        </If>
      </View>

      {/* Main Content: Review Flashcard vs All Words */}
      <Scroll class="flex-1" contentClass="px-8 py-8 items-center">
        <If
          when={mode() === "review"}
          else={
            <View class="w-full gap-2.5" style={{ maxWidth: 800 }}>
              <If
                when={allWords().length > 0}
                else={
                  <SipEmptyState
                    kind="vocab"
                    title={vocabLoading() ? "正在加载…" : "生词本为空"}
                    hint="在文章中选中英文或点击字幕，查词后即可收藏。"
                  />
                }
              >
                <Each of={allWords()}>
                  {(w) => (
                    <View class="flex-row items-start justify-between rounded-xl border border-border bg-card px-4 py-3 gap-3">
                      <View class="flex-1 gap-1">
                        <View class="flex-row items-center gap-2">
                          <Text class="text-[15px] font-semibold text-foreground">
                            {w().word}
                          </Text>
                          <If when={w().ipa !== ""}>
                            <Text class="text-[12px] font-mono text-muted-foreground">/{w().ipa}/</Text>
                          </If>
                          <PronounceButton word={w().word}/>
                          <PronounceButton word={w().word} clip={w()}/>
                          <If when={w().tag !== ""}>
                            <Text class="text-[10px] text-sip-accent">
                              {w().tag}
                            </Text>
                          </If>
                        </View>
                        <Text class="text-[13px] text-muted-foreground">
                          {w().meaning}
                        </Text>
                        <If when={w().sentence !== ""}>
                          <Text class="text-[12px] text-muted-foreground italic">{w().sentence}</Text>
                        </If>
                        <If when={!!w().sentenceZh}>
                          <Text class="text-[12px] text-muted-foreground">{w().sentenceZh}</Text>
                        </If>
                        <If when={!!w().episodeTitle}>
                          <Text class="text-[11px] text-sip-accent line-clamp-1">{vocabSource(w())}</Text>
                        </If>
                      </View>
                      <View
                        onPress={() => void handleDelete(w().id)}
                        role="button"
                        class="p-1.5 rounded-md opacity-55 active:opacity-100"
                      >
                        <Ico icon={Trash2} size={13} class="text-muted-foreground" />
                      </View>
                    </View>
                  )}
                </Each>
              </If>
            </View>
          }
        >
          {/* Spaced Repetition Flashcard View */}
          <View class="w-full items-center" style={{ maxWidth: 560 }}>
            <If
              when={currentCard()}
              else={
                <SipEmptyState
                  kind={stats().total === 0 ? "vocab" : "flash"}
                  eyes={blink.eyes}
                  title={vocabLoading() ? "正在加载…"
                    : !vocabBook() ? "暂时无法读取生词本"
                    : stats().total === 0 ? "生词本还是空的"
                    : stats().todayReviewed > 0 ? "今天的闪卡复习完了" : "今天没有到期的闪卡"}
                  hint={vocabLoading() || !vocabBook() ? undefined
                    : stats().total > 0 ? `已收藏 ${stats().total} 个生词，查词可以继续添加`
                    : "在文章中选中英文，或点击字幕，查词后即可收藏。"}
                >
                  <View
                    onPress={() => void loadVocabBook()}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded-lg border border-border hover:bg-accent active:opacity-75 px-3.5 py-1.5"
                  >
                    <Text class="text-[12px] text-muted-foreground">刷新队列</Text>
                  </View>
                </SipEmptyState>
              }
            >
              {(card) => (
                <View class="w-full rounded-2xl border border-border bg-card p-7 gap-5 items-center">
                  <View class="items-center gap-1.5">
                    <Text class="text-[30px] font-bold text-foreground">
                      {card().word}
                    </Text>
                    <PronounceButton word={card().word}/>
                          <PronounceButton word={card().word} clip={card()}/>
                    <If when={card().ipa !== ""}>
                      <Text class="text-[14px] font-mono text-muted-foreground">/{card().ipa}/</Text>
                    </If>
                  </View>

                  <If when={card().sentence !== ""}>
                    <View class="w-full rounded-xl bg-muted px-4 py-3">
                      <Text class="text-[13px] leading-[21px] text-muted-foreground text-center">
                        {card().sentence}
                      </Text>
                    </View>
                  </If>

                  <If
                    when={revealed()}
                    else={
                      <View
                        onPress={() => revealed.set(true)}
                        role="button"
                        class="w-full rounded-xl bg-primary py-3 items-center"
                      >
                        <Text class="text-[14px] font-medium text-primary-foreground">
                          显示释义与语境译文
                        </Text>
                      </View>
                    }
                  >
                    <View class="w-full gap-4 items-center">
                      <View class="w-full border-t border-border pt-4 items-center gap-2">
                        <Text class="text-[16px] font-medium text-foreground text-center">
                          {card().meaning}
                        </Text>
                        <If when={Boolean(card().sentenceZh)}>
                          <Text class="text-[13px] text-muted-foreground text-center">
                            {card().sentenceZh}
                          </Text>
                        </If>
                        <If when={card().episodeTitle !== ""}>
                          <Text class="text-[11px] text-muted-foreground">
                            {vocabSource(card())}
                          </Text>
                        </If>
                      </View>

                      {/* 4-Level SM-2/FSRS Grading Row */}
                      <View class="w-full flex-row gap-2 pt-1">
                        <View
                          onPress={() => void handleRate(1)}
                          role="button"
                          class="flex-1 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 py-2.5 items-center"
                        >
                          <Text class="text-[12px] font-medium text-red-700 dark:text-red-300">
                            重来
                          </Text>
                        </View>
                        <View
                          onPress={() => void handleRate(2)}
                          role="button"
                          class="flex-1 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 py-2.5 items-center"
                        >
                          <Text class="text-[12px] font-medium text-amber-800 dark:text-amber-300">
                            困难
                          </Text>
                        </View>
                        <View
                          onPress={() => void handleRate(3)}
                          role="button"
                          class="flex-1 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 py-2.5 items-center"
                        >
                          <Text class="text-[12px] font-medium text-emerald-800 dark:text-emerald-300">
                            良好
                          </Text>
                        </View>
                        <View
                          onPress={() => void handleRate(4)}
                          role="button"
                          class="flex-1 rounded-xl border border-sky-200 dark:border-sky-900 bg-sky-50 dark:bg-sky-950/40 py-2.5 items-center"
                        >
                          <Text class="text-[12px] font-medium text-sky-800 dark:text-sky-300">
                            简单
                          </Text>
                        </View>
                      </View>
                    </View>
                  </If>
                </View>
              )}
            </If>
          </View>
        </If>
      </Scroll>
    </View>
  );
}
