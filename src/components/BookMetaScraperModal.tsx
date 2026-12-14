/**
 * [INPUT]: Dialog 隔离窗口内的输入。SIP_ACCENT 提供品牌橙。depends on nsh primitives (effect, Image, Scroll, signal, Text, View), Input from "nsh/base", sipApi, appStore::notify, bookStore, Icons, SipButton
 * [OUTPUT]: exports BookMetaScraperModal for searching Douban / Google Books / Open Library metadata and applying cover, author, description, tags, and ISBN to any local book
 * [POS]: Global metadata enrichment dialog mounted inside SipShell and triggered from BookshelfView or BookReaderWorkspace
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Dialog } from "nsh/base";
import { SIP_ACCENT } from "../utils/tokens";
import { effect, Image, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import { notify } from "../store/appStore";
import {
  books,
  coverCacheBust,
  metaScraperBookId,
  reloadBooks,
} from "../store/bookStore";
import type { BookMetadataCandidate } from "../types";
import { BookOpen, Check, Globe, Ico, Search, Tag, X } from "./Icons";
import { SipButton } from "./SipButton";

const SOURCE_TABS = [
  ["all", "全部源"],
  ["douban", "豆瓣读书"],
  ["google", "Google Books"],
  ["openlibrary", "Open Library"],
] as const;

export function BookMetaScraperModal() {
  const query = signal("");
  const source = signal<"all" | "douban" | "google" | "openlibrary">("all");
  const searching = signal(false);
  const applyingIdx = signal<number | null>(null);
  const appliedIdx = signal<number | null>(null);
  const candidates = signal<BookMetadataCandidate[]>([]);
  const errorMsg = signal<string | null>(null);

  const targetBook = () => books().find((b) => b.id === metaScraperBookId()) ?? null;

  effect(() => {
    const bid = metaScraperBookId();
    if (!bid) return;
    const b = books().find((x) => x.id === bid);
    const seed = b ? [b.title, b.author].filter(Boolean).join(" ").trim() : "";
    query.set(seed);
    candidates.set([]);
    errorMsg.set(null);
    appliedIdx.set(null);
    if (seed) {
      void runSearch(seed, source());
    }
  });

  async function runSearch(
    qOverride?: string,
    srcOverride?: "all" | "douban" | "google" | "openlibrary"
  ) {
    const q = (qOverride ?? query()).trim();
    const s = srcOverride ?? source();
    if (!q) {
      errorMsg.set("请输入书名、作者或 ISBN 关键词");
      return;
    }
    searching.set(true);
    errorMsg.set(null);
    appliedIdx.set(null);
    try {
      const res = await sipApi.searchBookMetadata(q, s);
      candidates.set(res.candidates);
      if (res.candidates.length === 0) {
        errorMsg.set("暂未匹配到结果，试试缩短书名、去掉副标题或切换数据源");
      }
    } catch (e) {
      errorMsg.set(`检索失败：${String(e)}`);
    } finally {
      searching.set(false);
    }
  }

  async function applyCandidate(cand: BookMetadataCandidate, idx: number) {
    const bid = metaScraperBookId();
    if (!bid || applyingIdx() !== null) return;
    applyingIdx.set(idx);
    errorMsg.set(null);
    try {
      const res = await sipApi.applyBookMetadata({
        bookId: bid,
        title: cand.title,
        author: cand.author,
        publisher: cand.publisher,
        isbn: cand.isbn,
        description: cand.description,
        tags: cand.tags,
        coverUrl: cand.coverUrl,
        rating: cand.rating,
      });
      appliedIdx.set(idx);
      coverCacheBust.update((n) => n + 1);
      await reloadBooks();
      notify(
        `已更新《${res.book.title}》书籍信息${res.coverUpdated ? "与高清封面" : ""}`
      );
    } catch (e) {
      errorMsg.set(`写入书籍信息失败：${String(e)}`);
    } finally {
      applyingIdx.set(null);
    }
  }

  return (
    <If when={Boolean(metaScraperBookId())}>
      <Dialog open={true} closeOnBackdropPress={false} onOpenChange={e=>{if(!e.open)metaScraperBookId.set(null);}} animation="fade"
        backdropStyle={{backgroundColor:"rgba(0,0,0,0.40)"}} class="flex-1 items-center justify-center p-6 relative">
        <View class="absolute inset-0" focusable={false} onPress={() => metaScraperBookId.set(null)} />
        <View
          onPress={() => {}}
          class="w-full max-w-[740px] max-h-[84%] rounded-2xl border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#191817] shadow-2xl flex-col overflow-hidden"
        >
          {/* Header */}
          <View class="px-5 py-3.5 border-b border-[#EFECE7] dark:border-[#242220] flex-row items-center justify-between">
            <View class="flex-row items-center gap-2 min-w-0 flex-1">
              <Ico icon={Globe} size={16} class={SIP_ACCENT.icon} />
              <Text class="text-[15px] font-semibold text-[#181715] dark:text-[#F5F4F0] line-clamp-1">
                查找封面和作者 · {targetBook()?.title ?? ""}
              </Text>
            </View>
            <View
              onPress={() => metaScraperBookId.set(null)}
              role="button"
              style={{ cursor: "pointer" }}
              class="p-1 rounded-md hover:bg-[#F3F0EA] dark:hover:bg-[#262420]"
            >
              <Ico icon={X} size={15} class="text-[#8E8A84]" />
            </View>
          </View>

          {/* Search & Source Bar */}
          <View class="p-4 border-b border-[#EFECE7] dark:border-[#242220] bg-[#FAF9F6] dark:bg-[#151413] gap-2.5">
            <View class="flex-row items-center gap-2">
              <View class="flex-1">
                <Input
                  value={query()}
                  onChange={(e) => {
                    const v = e.value;
                    query.set(v);
                  }}
                  onSubmit={() => void runSearch()}
                  placeholder="输入书名、作者或 ISBN（中文书优先豆瓣，外文书优先 Google / Open Library）"
                  class="h-9 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#1D1C1A] px-3 text-[12.5px]"
                />
              </View>
              <SipButton
                label="检索"
                loadingLabel="查找中…"
                loading={() => searching()}
                icon={Search}
                variant="primary"
                onPress={() => void runSearch()}
              />
            </View>

            <View class="flex-row items-center gap-1.5">
              {SOURCE_TABS.map(([id, lbl]) => (
                <SipButton
                  label={lbl}
                  size="xs"
                  variant={source() === id ? "primary" : "secondary"}
                  onPress={() => {
                    source.set(id);
                    void runSearch(query(), id);
                  }}
                />
              ))}
            </View>

            <If when={Boolean(errorMsg())}>
              <Text class="text-[12px] text-[#B91C1C] dark:text-[#F87171]">{errorMsg()}</Text>
            </If>
          </View>

          {/* Candidate Results */}
          <Scroll class="flex-1" contentStyle={{ padding: 14, gap: 10 }}>
            <If when={candidates().length === 0 && !searching()}>
              <Text class="py-10 text-center text-[12.5px] text-[#8E8A84]">
                从豆瓣读书、Google Books 与 Open Library 自动获取高清封面、作者、出版社、简介与标签。
              </Text>
            </If>

            <Each of={candidates()}>
              {(cand, idx) => (
                <View class="rounded-xl border border-[#ECE8E0] dark:border-[#282623] bg-white dark:bg-[#1C1B19] p-3.5 flex-row gap-3.5">
                  {/* Cover Preview */}
                  <View
                    class="rounded-lg overflow-hidden border border-[#E7E3DB] dark:border-[#2E2C28] bg-[#F5F2EB] dark:bg-[#22201D] items-center justify-center shrink-0"
                    style={{ width: 66, height: 94 }}
                  >
                    <If
                      when={Boolean(cand().coverUrl)}
                      else={<Ico icon={BookOpen} size={22} class="text-[#A8A298]" />}
                    >
                      <Image
                        src={cand().coverUrl}
                        style={{ width: 66, height: 94 }}
                        class="object-cover"
                      />
                    </If>
                  </View>

                  {/* Metadata Info */}
                  <View class="flex-1 min-w-0 gap-1">
                    <View class="flex-row items-center justify-between gap-2">
                      <Text class="text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F4F0] line-clamp-1 flex-1">
                        {cand().title}
                      </Text>
                      <View class="rounded-full bg-[#F5F2EB] dark:bg-[#282622] px-2 py-0.5">
                        <Text class="text-[10.5px] font-medium text-[#75716B] dark:text-[#A8A39A]">
                          {cand().sourceLabel}
                          {cand().rating > 0 ? ` · ${cand().rating.toFixed(1)}` : ""}
                        </Text>
                      </View>
                    </View>

                    <Text class="text-[12px] text-[#6E6A63] dark:text-[#A39E95] line-clamp-1">
                      {[cand().author || "未知作者", cand().publisher, cand().year, cand().isbn]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>

                    <If when={Boolean(cand().description)}>
                      <Text class="text-[11.5px] leading-[17px] text-[#7D7870] dark:text-[#969188] line-clamp-2">
                        {cand().description}
                      </Text>
                    </If>

                    <View class="flex-row items-center justify-between pt-1 gap-2">
                      <View class="flex-row flex-wrap items-center gap-1 flex-1 min-w-0">
                        <Each of={cand().tags.slice(0, 4)}>
                          {(tag) => (
                            <View class="rounded-md bg-[#FAF8F3] dark:bg-[#24221F] border border-[#ECE8E0] dark:border-[#302E2A] px-1.5 py-0.5 flex-row items-center gap-1">
                              <Ico icon={Tag} size={10} class="text-[#8E8A84]" />
                              <Text class="text-[10.5px] text-[#6E6A63] dark:text-[#A8A39A]">
                                {tag()}
                              </Text>
                            </View>
                          )}
                        </Each>
                      </View>
                      <SipButton
                        label={appliedIdx() === idx() ? "✓ 已应用" : "应用书籍信息"}
                        loadingLabel="下载封面并写入…"
                        loading={() => applyingIdx() === idx()}
                        icon={appliedIdx() === idx() ? Check : undefined}
                        size="sm"
                        variant={appliedIdx() === idx() ? "secondary" : "primary"}
                        onPress={() => void applyCandidate(cand(), idx())}
                      />
                    </View>
                  </View>
                </View>
              )}
            </Each>
          </Scroll>
        </View>
      </Dialog>
    </If>
  );
}
