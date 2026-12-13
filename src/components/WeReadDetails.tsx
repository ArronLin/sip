/**
 * [INPUT]: bookStore 共享全书热门榜。微信读书书架快照与 /weread/info 按需返回的书籍资料。
 * [OUTPUT]: WeReadDetails 展示书籍资料和阅读入口。openWeRead 优先打开阅读器。
 * [POS]: 书架封面弹层。简介加载不阻塞本地数据、阅读和书摘入口。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, openUrl, Scroll, signal, Text, View } from "nsh";
import { Dialog } from "nsh/base";
import { sipApi } from "../api/client";
import { notify } from "../store/appStore";
import { bookPopular, openBookReader, popularCount } from "../store/bookStore";
import type { WeReadBook } from "../types";
import { BookOpen, ExternalLink, Ico, X } from "./Icons";
import { ShelfCover, shelfProgress } from "./ShelfGrid";
import { SipButton } from "./SipButton";

export async function openWeRead(book: WeReadBook) {
  for (const url of new Set([book.readerLink, book.deepLink])) {
    if (!url || !/^https:\/\/weread\.qq\.com\//i.test(url)) continue;
    try {
      if ((await openUrl(url)).opened) return;
    } catch {}
  }
  notify("微信读书链接不可用，请稍后再试", "error");
}

export function WeReadDetails(p: {
  book: WeReadBook;
  close: () => void;
  notes: (b: WeReadBook, hot: boolean) => void;
}) {
  const extra = signal<Awaited<ReturnType<typeof sipApi.fetchWeReadInfo>> | null>(null);
  const failed = signal(false);
  const loading = signal(false);
  async function fetchInfo() {
    if (loading()) return;
    loading.set(true);
    failed.set(false);
    try {
      extra.set(await sipApi.fetchWeReadInfo(p.book.bookId));
    } catch {
      failed.set(true);
    } finally {
      loading.set(false);
    }
  }
  void fetchInfo();
  const hotCount=signal("…");
  void bookPopular(p.book.bookId)
    .then(result=>hotCount.set(popularCount(result)))
    .catch(()=>hotCount.set("—"));
  const book = computed(() => ({
    ...p.book,
    cover: extra()?.cover || p.book.cover,
    readerLink: extra()?.readerLink || p.book.readerLink,
    deepLink: extra()?.deepLink || p.book.deepLink,
  }));
  const rating = () => {
    // 部分网关响应以千分制返回推荐值。
    const raw = extra()?.rating || 0;
    return raw > 100 ? raw / 10 : raw;
  };
  const metadata = () => {
    const i = extra();
    return [
      i?.category || p.book.category,
      i?.publisher,
      i?.translator ? i.translator + " 译" : "",
      i?.wordCount ? `${(i.wordCount / 10000).toFixed(1)} 万字` : "",
    ]
      .filter(Boolean)
      .join("  ·  ");
  };
  function notes(hot: boolean) {
    const b = book();
    p.notes(b, hot);
    p.close();
  }
  return (
    <Dialog
      open={true}
      onOpenChange={(e) => {
        if (!e.open) p.close();
      }}
      animation="fade"
      backdropStyle={{ backgroundColor: "rgba(18,17,15,0.32)" }}
      class="flex-1 items-center justify-center"
    >
      <View
        testID="weread-details"
        class="rounded-2xl bg-white dark:bg-[#1C1B19] shadow-2xl overflow-hidden"
        style={{ width: 670, maxWidth: "91%", height: 452, maxHeight: "90%" }}
      >
        <View class="flex-row flex-1 gap-6 px-7 pt-7 pb-5">
          <View class="items-center gap-4">
            <ShelfCover book={book()} width={164} />
            <View class="w-full gap-2">
              <View class="flex-row justify-between">
                <Text class="text-[12px] text-[#79746C] dark:text-[#BDB9AE]">阅读进度</Text>
                <Text class="text-[12px] font-medium text-[#35322F] dark:text-[#F5F3EF]">
                  {shelfProgress(book())}
                </Text>
              </View>
              <View class="h-1 rounded-full bg-black/[0.07] dark:bg-white/[0.12] overflow-hidden">
                <View
                  style={{
                    width: `${book().finishReading ? 100 : Math.max(0, Math.min(100, book().readingProgress))}%`,
                  }}
                  class="h-1 rounded-full bg-[#E96F1A]"
                />
              </View>
              <If when={book().readUpdateTime > 0}>
                <Text class="text-[11px] text-[#817D76] dark:text-[#AFAA9E]">
                  最近更新　{new Date(book().readUpdateTime * 1000).toISOString().slice(0, 10)}
                </Text>
              </If>
            </View>
          </View>
          <View class="flex-1 min-w-0 gap-2">
            <View class="flex-row items-start gap-3">
              <Text class="flex-1 text-[19px] font-semibold leading-[26px] line-clamp-3 text-[#211F1D] dark:text-[#F4F1EE]">
                {book().title}
              </Text>
              <View
                testID="details-close"
                onPress={p.close}
                role="button"
                style={{ cursor: "pointer" }}
                class="p-1 rounded hover:bg-black/[0.05]"
              >
                <Ico icon={X} size={15} class="text-[#858078]" />
              </View>
            </View>
            <Text class="text-[13px] text-[#534F48] dark:text-[#C6C2BC] line-clamp-1">
              {book().author || "未知作者"}
            </Text>
            <Text class="text-[11.5px] leading-[17px] line-clamp-2 text-[#827D76] dark:text-[#ACA69F]">
              {metadata()}
            </Text>
            <View class="flex-row items-center gap-5 my-1 py-3 border-y border-black/[0.08] dark:border-white/[0.10]">
              <Each
                of={[
                  [book().noteCount, "划线"],
                  [book().reviewCount, "想法"],
                  [book().bookmarkCount, "书签"],
                  ...(extra()?.rating ? [[rating() + "%", "推荐值"]] : []),
                ]}
              >
                {(pair) => (
                  <View class="flex-1 gap-0.5">
                    <Text class="text-[17px] font-semibold text-[#24211D] dark:text-[#F9F7F4]">{pair()[0]}</Text>
                    <Text class="text-[11px] text-[#807B73] dark:text-[#AFA99F]">{pair()[1]}</Text>
                  </View>
                )}
              </Each>
            </View>
            <Scroll class="flex-1">
              <Text class="text-[13px] leading-[22px] text-[#54504A] dark:text-[#C6C2BA]">
                {extra()?.intro ||
                  (loading() ? "正在读取简介…" : failed() ? "简介暂时无法加载" : "微信读书暂无简介")}
              </Text>
              <If when={failed()}>
                <SipButton label="重试" size="xs" onPress={fetchInfo} />
              </If>
            </Scroll>
          </View>
        </View>
        <View class="px-6 py-4 flex-row items-center gap-2 border-t border-black/[0.07] dark:border-white/[0.1]">
          <SipButton variant="ghost" label={()=>`我的划线 ${p.book.noteCount}`} testID="details-mine" onPress={() => notes(false)} />
          <SipButton variant="ghost" label={()=>`热门划线 ${hotCount()}`} testID="details-popular" onPress={() => notes(true)} />
          <View class="flex-1" />
          <If when={book().localBookId}>
            <SipButton
              label="读本地版"
              icon={BookOpen}
              onPress={() => {
                const id = book().localBookId!;
                p.close();
                void openBookReader(id);
              }}
            />
          </If>
          <If
            when={book().readerLink || book().deepLink}
            else={
              <Text class="text-[12px] text-[#807B73]">
                {loading() ? "正在获取阅读链接…" : "暂无微信读书链接"}
              </Text>
            }
          >
            <SipButton
              label={() => (book().readerLink ? "去微信读书阅读" : "查看微信读书详情")}
              icon={ExternalLink}
              testID="details-read"
              variant="primary"
              onPress={() => openWeRead(book())}
            />
          </If>
        </View>
      </View>
    </Dialog>
  );
}
