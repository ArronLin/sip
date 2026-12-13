/**
 * [INPUT]: depends on nsh primitives (Image, openUrl, Scroll, computed, signal, Text, View), Input from "nsh/base", sipApi, appStore, bookStore, hackerBooks, Icons, SipButton
 * [OUTPUT]: exports DiscoverBooksPanel uniting Hacker Books rankings/local recommendations/HN reviews, Project Gutenberg OPDS search & download, and opt-in Qiaomu Ebook Library (ebook-mcp.qiaomu.ai)
 * [POS]: 书架内的「发现好书」与全局发现页共用书源和搜索。详情在书目下展开。导航由宿主提供。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, Image, openUrl, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import { notify } from "../store/appStore";
import { loadCatalog, visibleBooks, type Catalog, type Ranking } from "./hackerBooks";
import { bookServer, openBookReader, reloadBooks } from "../store/bookStore";
import type { GutenbergResult, HackerBookEntry, QiaomuEbookCandidate } from "../types";
import {
  BookOpen,
  Check,
  Download,
  ExternalLink,
  Heart,
  Ico,
  Search,
  X,
} from "./Icons";
import { SipSpinner } from "./SipArt";
import { SipButton } from "./SipButton";

interface HbDetail {
  id: string;
  dz?: string;
  desc?: string;
  stance?: { r?: number; n?: number; c?: number };
  why?: { why?: string[]; fit?: string; warn?: string };
  comments?: { id: number; by?: string; x: string; zh?: string; sv?: string }[];
  related?: string[];
}

export function DiscoverBooksPanel() {
  const sourceTab = signal<"hackerbooks" | "gutenberg" | "qiaomu">("hackerbooks");
  const sharedQuery = signal("");

  // ── 1. Hacker Books State ──────────────────────────────────────────────────
  const catalog = signal<Catalog | null>(null);
  const hbLoading = signal(true);
  const hbTopics = computed(() => catalog()?.topics ?? []);
  const hbView = signal<Ranking>("best");
  const hbTopic = signal<string>("");
  const hbLists = signal<{ want: string[]; read: string[] }>({ want: [], read: [] });
  const hbDetailBook = signal<HackerBookEntry | null>(null);
  const hbDetailData = signal<HbDetail | null>(null);
  const hbDetailLoading = signal(false);

  // ── 2. Project Gutenberg State ─────────────────────────────────────────────
  const gutBusy = signal(false);
  const gutResults = signal<GutenbergResult[]>([]);
  const gutDownloadingId = signal<string | null>(null);
  const gutImportedMap = signal<Record<string, string>>({});

  // ── 3. Qiaomu Ebook Library (ebook-mcp.qiaomu.ai) State ────────────────────
  const qmChecked = signal(false);
  const qmActivated = signal(false);
  const qmProfile = signal<Record<string, unknown> | null>(null);
  const qmCodeInput = signal("");
  const qmActivating = signal(false);
  const qmBusy = signal(false);
  const qmResults = signal<QiaomuEbookCandidate[]>([]);
  const qmFormatFilter = signal("all");
  const qmDownloadingId = signal<string | null>(null);
  const qmImportedMap = signal<Record<string, string>>({});

  async function ensureHackerBooksLoaded() {
    try {
      const [data, lists] = await Promise.all([loadCatalog(), sipApi.hackerbooksLists()]);
      hbLists.set(lists);
      catalog.set(data);
    } catch (e) {
      notify(`加载 Hacker Books 书单失败：${String(e)}`, "error");
    } finally {
      hbLoading.set(false);
    }
  }

  async function ensureQiaomuStatus() {
    if (qmChecked()) return;
    qmChecked.set(true);
    try {
      const st = await sipApi.qiaomuEbookStatus();
      qmActivated.set(st.activated);
      qmProfile.set(st.profile ?? null);
    } catch {
      qmActivated.set(false);
    }
  }

  // Trigger initial Hacker Books load
  void ensureHackerBooksLoaded();

  const visibleHbBooks = visibleBooks(catalog, sharedQuery, hbTopic, hbView, hbLists);

  async function openHbDetail(book: HackerBookEntry) {
    if (hbDetailBook()?.id === book.id) {
      hbDetailBook.set(null);
      return;
    }
    hbDetailBook.set(book);
    hbDetailData.set(null);
    hbDetailLoading.set(true);
    try {
      const res = await sipApi.hackerbooksFetch("detail", book.id);
      if (hbDetailBook()?.id === book.id) hbDetailData.set(res.data as HbDetail);
    } catch (e) {
      notify(`加载图书详情失败：${String(e)}`, "error");
    } finally {
      if (hbDetailBook()?.id === book.id) hbDetailLoading.set(false);
    }
  }

  async function toggleHbList(workId: string, kind: "want" | "read") {
    try {
      const next = await sipApi.hackerbooksToggleList(workId, kind);
      hbLists.set(next);
    } catch (e) {
      notify(`更新清单失败：${String(e)}`, "error");
    }
  }

  async function runGutenbergSearch(explicit?: string) {
    const q = (explicit ?? sharedQuery()).trim();
    if (!q || gutBusy()) return;
    gutBusy.set(true);
    try {
      const res = await sipApi.gutenbergSearch(q);
      gutResults.set(res.results);
    } catch (e) {
      notify(`Gutenberg 搜索失败：${String(e)}`, "error");
    } finally {
      gutBusy.set(false);
    }
  }

  async function downloadGutenberg(item: GutenbergResult) {
    if (gutDownloadingId()) return;
    gutDownloadingId.set(item.id);
    try {
      const res = await sipApi.gutenbergDownload(item.id, item.title, item.author);
      gutImportedMap.update((m) => ({ ...m, [item.id]: res.book.id }));
      await reloadBooks();
      notify(`已下载并加入书架：《${res.book.title}》`);
    } catch (e) {
      notify(`下载失败：${String(e)}`, "error");
    } finally {
      gutDownloadingId.set(null);
    }
  }

  async function runQiaomuSearch(explicit?: string) {
    const q = (explicit ?? sharedQuery()).trim();
    if (!q || qmBusy()) return;
    qmBusy.set(true);
    try {
      const res = await sipApi.qiaomuEbookSearch(q);
      qmResults.set(res.results);
    } catch (e) {
      notify(`乔木书库搜索失败：${String(e)}`, "error");
    } finally {
      qmBusy.set(false);
    }
  }

  async function downloadQiaomu(item: QiaomuEbookCandidate) {
    if (qmDownloadingId()) return;
    qmDownloadingId.set(item.id);
    try {
      const res = await sipApi.qiaomuEbookDownload({
        candidateId: item.id,
        title: item.title,
        author: item.author,
      });
      qmImportedMap.update((m) => ({ ...m, [item.id]: res.book.id }));
      await reloadBooks();
      notify(`已加入书架：《${res.book.title}》`);
    } catch (e) {
      notify(`下载失败：${String(e)}`, "error");
    } finally {
      qmDownloadingId.set(null);
    }
  }

  const filteredQmResults = computed(() => {
    const f = qmFormatFilter();
    return qmResults().filter((r) => f === "all" || r.format.toLowerCase() === f);
  });

  const inlineDetail = (item: () => HackerBookEntry) => (
      <If when={hbDetailBook()?.id === item().id ? hbDetailBook() : null}>
        {(b) => (
          <View class="rounded-2xl border border-[#DFD9CE] dark:border-[#32302B] bg-[#FAF9F6] dark:bg-[#171614] p-5 gap-3.5">
            <View class="flex-row items-start justify-between gap-3">
              <View class="flex-1 gap-1">
                <Text class="text-[16px] font-bold text-[#181715] dark:text-[#F5F4F0]">
                  {b().tz || b().t}
                </Text>
                <Text class="text-[12px] text-[#75716B]">
                  {(b().a || []).join(", ")} {b().y ? `· ${b().y}` : ""}
                </Text>
              </View>
              <View testID="hb-detail-close" onPress={() => hbDetailBook.set(null)} role="button" style={{ cursor: "pointer" }} class="p-1">
                <Ico icon={X} size={15} class="text-[#75716B]" />
              </View>
            </View>

            <View class="flex-row flex-wrap gap-2">
              <SipButton
                label="在 Gutenberg 搜公版书"
                icon={Search}
                variant="primary"
                onPress={() => {
                  sharedQuery.set([b().t, b().a?.[0]].filter(Boolean).join(" "));
                  sourceTab.set("gutenberg");
                  void runGutenbergSearch([b().t, b().a?.[0]].filter(Boolean).join(" "));
                }}
              />
              <SipButton
                label="在乔木书库搜"
                icon={Search}
                variant="secondary"
                onPress={() => {
                  const q = b().tz || b().t;
                  sharedQuery.set(q);
                  sourceTab.set("qiaomu");
                  void ensureQiaomuStatus().then(() => {
                    if (qmActivated()) void runQiaomuSearch(q);
                  });
                }}
              />
              <SipButton
                label="豆瓣读书"
                icon={ExternalLink}
                variant="secondary"
                onPress={() =>
                  void openUrl(`https://www.douban.com/search?cat=1001&q=${encodeURIComponent(b().tz || b().t)}`)
                }
              />
              <SipButton
                label="微信读书"
                icon={ExternalLink}
                variant="secondary"
                onPress={() =>
                  void openUrl(`https://weread.qq.com/web/search/global?keyword=${encodeURIComponent(b().tz || b().t)}`)
                }
              />
            </View>

            <If when={hbDetailLoading()}>
              <View class="py-4 flex-row items-center gap-2">
                <SipSpinner size={14} />
                <Text class="text-[12px] text-[#8E8A84]">正在加载 HN 读者评论与阅读建议…</Text>
              </View>
            </If>

            <If when={!hbDetailLoading() ? hbDetailData() : null}>
              {(det) => (
                <View class="gap-3">
                  <If when={Boolean(det().dz || det().desc)}>
                    <Text class="text-[12.5px] leading-[20px] text-[#35332E] dark:text-[#D4D0C8]">
                      {det().dz || det().desc}
                    </Text>
                  </If>
                  <If when={Boolean(det().why?.why?.length)}>
                    <View class="rounded-xl bg-white dark:bg-[#1E1D1B] border border-[#ECE8E0] dark:border-[#2C2A27] p-3.5 gap-1.5">
                      <Text class="text-[12px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                        为什么值得一读
                      </Text>
                      <Each of={det().why?.why || []}>
                        {(pt) => (
                          <Text class="text-[12px] leading-[18px] text-[#55524C] dark:text-[#B5B1AA]">
                            • {pt()}
                          </Text>
                        )}
                      </Each>
                    </View>
                  </If>
                  <If when={Boolean(det().comments?.length)}>
                    <View class="gap-2">
                      <Text class="text-[12px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                        Hacker News 精选书评
                      </Text>
                      <Each of={(det().comments || []).slice(0, 3)}>
                        {(c) => (
                          <View class="rounded-xl bg-white dark:bg-[#1E1D1B] border border-[#ECE8E0] dark:border-[#2C2A27] p-3 gap-1">
                            <Text class="text-[11px] font-medium text-[#8E8A84]">
                              {c().by || "HN 读者"} {c().sv === "c" ? "· 批判视角" : "· 推荐"}
                            </Text>
                            <Text class="text-[12px] leading-[19px] text-[#35332E] dark:text-[#D4D0C8]">
                              {c().zh || c().x}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>
              )}
            </If>
          </View>
        )}
      </If>
  );

  return (
    <View class="gap-5 relative">
      {/* Sub-navigation & Shared Search Bar */}
      <View class="flex-row items-center justify-between flex-wrap gap-3">
        <View class="flex-row items-center gap-1.5">
          {(
            [
              ["hackerbooks", "Hacker Books 榜单"],
              ["gutenberg", "公开书源 · Gutenberg"],
              ["qiaomu", "乔木书库"],
            ] as const
          ).map(([key, label]) => (
            <View
              onPress={() => {
                sourceTab.set(key);
                if (key === "qiaomu") void ensureQiaomuStatus();
                if (key === "gutenberg" && sharedQuery().trim() && gutResults().length === 0) {
                  void runGutenbergSearch();
                }
              }}
              role="button"
              style={{ cursor: "pointer" }}
              class={
                sourceTab() === key
                  ? "rounded-lg bg-[#181715] dark:bg-[#F5F4F0] px-3 py-1.5"
                  : "rounded-lg bg-[#F5F4F1] dark:bg-[#1B1A18] hover:bg-[#ECEAE4] px-3 py-1.5"
              }
            >
              <Text
                class={
                  sourceTab() === key
                    ? "text-[12px] font-medium text-white dark:text-[#181715]"
                    : "text-[12px] text-[#55524C] dark:text-[#B5B1AA]"
                }
              >
                {label}
              </Text>
            </View>
          ))}
        </View>

        <View class="flex-row items-center gap-2">
          <View style={{ width: 260 }}>
            <Input
              value={sharedQuery()}
              onChange={(e) => { const v = e.value; sharedQuery.set(v) }}
              onSubmit={() => {
                if (sourceTab() === "gutenberg") void runGutenbergSearch();
                if (sourceTab() === "qiaomu" && qmActivated()) void runQiaomuSearch();
              }}
              placeholder="输入书名或作者（跨三源保留关键词）…"
              class="h-8 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#1A1917] px-3 text-[12.5px] text-[#181715] dark:text-[#F5F4F0]"
            />
          </View>
          <If when={sourceTab() === "gutenberg"}>
            <SipButton
              label="搜索公版书"
              loading={() => gutBusy()}
              icon={Search}
              variant="primary"
              onPress={() => void runGutenbergSearch()}
            />
          </If>
          <If when={sourceTab() === "qiaomu" && qmActivated()}>
            <SipButton
              label="搜乔木书库"
              loading={() => qmBusy()}
              icon={Search}
              variant="primary"
              onPress={() => void runQiaomuSearch()}
            />
          </If>
        </View>
      </View>

      {/* ── SOURCE 1: HACKER BOOKS ──────────────────────────────────────────── */}
      <If when={sourceTab() === "hackerbooks"}>
        <View class="gap-3.5">
          {/* Views + Topic Strip */}
          <View class="flex-row items-center gap-2 flex-wrap">
            {(
              [
                ["best", "值得读"],
                ["top", "最多人提"],
                ["lindy", "经典常青"],
                ["foryou", "为你推荐（本地）"],
                ["mine", `我的清单 (${hbLists().want.length + hbLists().read.length})`],
              ] as const
            ).map(([k, lbl]) => (
              <View
                onPress={() => hbView.set(k)}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  hbView() === k
                    ? "rounded-md border border-[#E96F1A] bg-[#E96F1A]/8 px-2.5 py-1"
                    : "rounded-md border border-[#E6E4DF] dark:border-[#2C2A27] hover:bg-[#F5F4F1] px-2.5 py-1"
                }
              >
                <Text
                  class={
                    hbView() === k
                      ? "text-[11.5px] font-semibold text-[#AF490C] dark:text-[#FFA45C]"
                      : "text-[11.5px] text-[#55524C] dark:text-[#B5B1AA]"
                  }
                >
                  {lbl}
                </Text>
              </View>
            ))}
          </View>

          <If when={hbTopics().length > 0}>
            <Scroll horizontal contentStyle={{ gap: 6, flexDirection: "row" }}>
              <View
                onPress={() => hbTopic.set("")}
                role="button"
                style={{ cursor: "pointer" }}
                class={!hbTopic() ? "rounded-full bg-[#181715] px-2.5 py-1" : "rounded-full bg-[#F3F1EC] dark:bg-[#1E1D1B] px-2.5 py-1"}
              >
                <Text class={!hbTopic() ? "text-[11px] text-white" : "text-[11px] text-[#66625B]"}>全部主题</Text>
              </View>
              <Each of={hbTopics()}>
                {(tp) => (
                  <View
                    onPress={() => hbTopic.set(hbTopic() === tp().slug ? "" : tp().slug)}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      hbTopic() === tp().slug
                        ? "rounded-full bg-[#181715] px-2.5 py-1"
                        : "rounded-full bg-[#F3F1EC] dark:bg-[#1E1D1B] px-2.5 py-1"
                    }
                  >
                    <Text class={hbTopic() === tp().slug ? "text-[11px] text-white" : "text-[11px] text-[#66625B]"}>
                      {tp().name}
                    </Text>
                  </View>
                )}
              </Each>
            </Scroll>
          </If>

          <If when={hbLoading()}>
            <View class="py-10 flex-row items-center justify-center gap-2">
              <SipSpinner size={18} />
              <Text class="text-[12.5px] text-[#8E8A84]">正在加载 Hacker Books 精选榜单…</Text>
            </View>
          </If>

          {/* Clean Notion-DNA Bibliography List */}
          <If when={!hbLoading()}>
            <View class="rounded-2xl border border-[#EFECE7] dark:border-[#242220] overflow-hidden bg-white dark:bg-[#151413]">
              <Each of={visibleHbBooks()}>
                {(item) => {
                  const isWant = () => hbLists().want.includes(item().id);
                  const isRead = () => hbLists().read.includes(item().id);
                  const coverUrl = () =>
                    bookServer() && (item().c ?? 0) > 0 ? `${bookServer()!.baseUrl}/hackerbooks/${item().c}` : "";
                  return (
                    <View>
                      <View
                        testID={`hb-book-${item().id}`}
                        onPress={() => void openHbDetail(item())}
                        role="button"
                        style={{ cursor: "pointer" }}
                        class="flex-row items-center gap-3.5 px-4 py-3 border-b border-[#F2EFEA] dark:border-[#21201D] hover:bg-[#FAF9F6] dark:hover:bg-[#1B1A18]"
                      >
                        <View
                          class="rounded-md overflow-hidden bg-[#F2EFE8] dark:bg-[#23221F] items-center justify-center"
                          style={{ width: 42, height: 60, flexShrink: 0 }}
                        >
                          <If
                            when={Boolean(coverUrl())}
                            else={<Ico icon={BookOpen} size={16} class="text-[#94908A]" />}
                          >
                            <Image src={coverUrl()} style={{ width: 42, height: 60 }} class="object-cover" />
                          </If>
                        </View>
                        <View class="flex-1 min-w-0 gap-0.5">
                          <Text class="line-clamp-1 text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                            {item().tz || item().t}
                            {item().tz && item().tz !== item().t ? ` · ${item().t}` : ""}
                          </Text>
                          <Text class="line-clamp-1 text-[11.5px] text-[#75716B] dark:text-[#96928B]">
                            {(item().a || []).join(", ")}
                            {item().y ? ` · ${item().y}` : ""}
                            {item().u ? ` · HN ${item().u} 次提及` : ""}
                          </Text>
                          <If when={Boolean(item().w)}>
                            <Text class="line-clamp-1 text-[11.5px] text-[#8E8A84]">{item().w}</Text>
                          </If>
                        </View>
                        <View class="flex-row items-center gap-1.5">
                          <View
                            onPress={() => {
                              void toggleHbList(item().id, "want");
                            }}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class={
                              isWant()
                                ? "rounded-md bg-[#E96F1A]/12 px-2 py-1"
                                : "rounded-md border border-[#E4E0D8] dark:border-[#2E2C28] px-2 py-1 hover:bg-[#EFECE7]"
                            }
                          >
                            <Text class={isWant() ? "text-[11px] font-semibold text-[#AF490C] dark:text-[#FFA45C]" : "text-[11px] text-[#66625B]"}>
                              {isWant() ? "✓ 想读" : "想读"}
                            </Text>
                          </View>
                          <View
                            onPress={() => {
                              void toggleHbList(item().id, "read");
                            }}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class={
                              isRead()
                                ? "rounded-md bg-[#181715] px-2 py-1"
                                : "rounded-md border border-[#E4E0D8] dark:border-[#2E2C28] px-2 py-1 hover:bg-[#EFECE7]"
                            }
                          >
                            <Text class={isRead() ? "text-[11px] font-medium text-white" : "text-[11px] text-[#66625B]"}>
                              {isRead() ? "✓ 读过" : "读过"}
                            </Text>
                          </View>
                        </View>
                      </View>
                      {inlineDetail(item)}
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
        </View>
      </If>

      {/* ── SOURCE 2: PROJECT GUTENBERG + EXTERNAL PUBLIC CATALOGS ─────────── */}
      <If when={sourceTab() === "gutenberg"}>
        <View class="gap-4">
          <If when={gutResults().length === 0 && !gutBusy()}>
            <View class="rounded-2xl border border-[#EFECE7] dark:border-[#242220] bg-[#FAF9F6] dark:bg-[#161513] p-6 gap-3">
              <Text class="text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                免激活搜索 Project Gutenberg 70,000+ 公版电子书
              </Text>
              <Text class="text-[12px] text-[#75716B]">
                输入英文或中文书名（如 Meditations、Pride and Prejudice、Sherlock Holmes），一键下载 EPUB 直接入架阅读。
              </Text>
              <View class="flex-row flex-wrap gap-2 mt-1">
                {[
                  ["Anna's Archive", `https://annas-archive.gl/search?q=${encodeURIComponent(sharedQuery() || "philosophy")}`],
                  ["Z-Library", `https://z-library.sk/s/${encodeURIComponent(sharedQuery() || "philosophy")}`],
                  ["Standard Ebooks", "https://standardebooks.org/ebooks"],
                  ["维基文库", "https://zh.wikisource.org/"],
                ].map(([name, url]) => (
                  <View
                    onPress={() => void openUrl(url)}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="flex-row items-center gap-1 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#1D1C1A] px-3 py-1.5 hover:bg-[#F3F1EC]"
                  >
                    <Text class="text-[12px] text-[#35332E] dark:text-[#D4D0C8]">{name}</Text>
                    <Ico icon={ExternalLink} size={11} class="text-[#8E8A84]" />
                  </View>
                ))}
              </View>
            </View>
          </If>

          <If when={gutResults().length > 0}>
            <View class="rounded-2xl border border-[#EFECE7] dark:border-[#242220] overflow-hidden bg-white dark:bg-[#151413]">
              <Each of={gutResults()}>
                {(item) => {
                  const importedBookId = () => gutImportedMap()[item().id];
                  const busy = () => gutDownloadingId() === item().id;
                  return (
                    <View class="flex-row items-center gap-3.5 px-4 py-3 border-b border-[#F2EFEA] dark:border-[#21201D]">
                      <View
                        class="rounded overflow-hidden bg-[#F2EFE8] items-center justify-center"
                        style={{ width: 42, height: 60, flexShrink: 0 }}
                      >
                        <Image src={item().coverUrl} style={{ width: 42, height: 60 }} class="object-cover" />
                      </View>
                      <View class="flex-1 min-w-0 gap-0.5">
                        <Text class="line-clamp-1 text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                          {item().title}
                        </Text>
                        <Text class="line-clamp-1 text-[12px] text-[#75716B]">
                          {item().author || "Project Gutenberg"} · EPUB 公版书
                        </Text>
                      </View>
                      <If
                        when={Boolean(importedBookId())}
                        else={
                          <SipButton
                            label="下载并加入书架"
                            loadingLabel="下载入架中…"
                            loading={() => busy()}
                            icon={Download}
                            variant="primary"
                            onPress={() => void downloadGutenberg(item())}
                          />
                        }
                      >
                        <SipButton
                          label="打开阅读"
                          icon={BookOpen}
                          variant="secondary"
                          onPress={() => void openBookReader(importedBookId()!)}
                        />
                      </If>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
        </View>
      </If>

      {/* ── SOURCE 3: QIAOMU EBOOK LIBRARY (ebook-mcp.qiaomu.ai) ───────────── */}
      <If when={sourceTab() === "qiaomu"}>
        <View class="gap-4">
          <If when={!qmActivated()}>
            <View class="rounded-2xl border border-[#EFECE7] dark:border-[#242220] bg-[#FAF9F6] dark:bg-[#161513] p-6 gap-3 max-w-[560px]">
              <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                激活乔木书库（可选）
              </Text>
              <Text class="text-[12px] leading-[19px] text-[#75716B]">
                输入 QM- 开头的激活码，即可搜索并导入书籍。激活码保存在本机。
              </Text>
              <View class="flex-row items-center gap-2 mt-1">
                <View class="flex-1">
                  <Input
                    value={qmCodeInput()}
                    onChange={(e) => { const v = e.value; qmCodeInput.set(v) }}
                    placeholder="QM-XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX"
                    class="h-9 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#1D1C1A] px-3 text-[12.5px]"
                  />
                </View>
                <SipButton
                  label="激活"
                  loadingLabel="验证中…"
                  loading={() => qmActivating()}
                  variant="primary"
                  onPress={async () => {
                    qmActivating.set(true);
                    try {
                      const res = await sipApi.qiaomuEbookActivate(qmCodeInput());
                      qmActivated.set(res.activated);
                      qmProfile.set(res.profile ?? null);
                      qmCodeInput.set("");
                      notify("乔木书库已激活");
                    } catch (e) {
                      notify(String(e), "error");
                    } finally {
                      qmActivating.set(false);
                    }
                  }}
                />
              </View>
            </View>
          </If>

          <If when={qmActivated()}>
            <View class="gap-3">
              <View class="flex-row items-center justify-between rounded-xl border border-[#EFECE7] dark:border-[#242220] bg-[#FAF9F6] dark:bg-[#161513] px-4 py-2.5">
                <Text class="text-[12px] text-[#55524C] dark:text-[#B5B1AA]">
                  乔木书库已连接
                  {qmProfile()?.remainingToday !== undefined
                    ? ` · 今日剩余额度：${String(qmProfile()?.remainingToday)}`
                    : ""}
                </Text>
                <View class="flex-row items-center gap-2">
                  {["all", "epub", "pdf", "mobi", "azw3"].map((fmt) => (
                    <View
                      onPress={() => qmFormatFilter.set(fmt)}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        qmFormatFilter() === fmt
                          ? "rounded bg-[#181715] px-2 py-0.5"
                          : "rounded border border-[#E4E0D8] px-2 py-0.5"
                      }
                    >
                      <Text class={qmFormatFilter() === fmt ? "text-[10.5px] text-white uppercase" : "text-[10.5px] text-[#66625B] uppercase"}>
                        {fmt === "all" ? "全部" : fmt}
                      </Text>
                    </View>
                  ))}
                  <SipButton
                    label="退出激活"
                    variant="secondary"
                    onPress={async () => {
                      await sipApi.qiaomuEbookLogout();
                      qmActivated.set(false);
                      qmResults.set([]);
                      notify("已清除乔木书库凭证");
                    }}
                  />
                </View>
              </View>

              <If when={filteredQmResults().length > 0}>
                <View class="rounded-2xl border border-[#EFECE7] dark:border-[#242220] overflow-hidden bg-white dark:bg-[#151413]">
                  <Each of={filteredQmResults()}>
                    {(item) => {
                      const importedId = () => qmImportedMap()[item().id];
                      const busy = () => qmDownloadingId() === item().id;
                      return (
                        <View class="flex-row items-center gap-3.5 px-4 py-3 border-b border-[#F2EFEA] dark:border-[#21201D]">
                          <View
                            class="rounded overflow-hidden bg-[#F2EFE8] items-center justify-center"
                            style={{ width: 42, height: 60, flexShrink: 0 }}
                          >
                            <If
                              when={Boolean(item().coverUrl)}
                              else={<Ico icon={BookOpen} size={15} class="text-[#94908A]" />}
                            >
                              <Image src={item().coverUrl!} style={{ width: 42, height: 60 }} class="object-cover" />
                            </If>
                          </View>
                          <View class="flex-1 min-w-0 gap-0.5">
                            <Text class="line-clamp-1 text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                              {item().title}
                            </Text>
                            <Text class="line-clamp-1 text-[11.5px] text-[#75716B]">
                              {item().author || "未知作者"} · {item().format.toUpperCase()}
                              {item().size ? ` · ${item().size}` : ""}
                              {item().year ? ` · ${item().year}` : ""}
                            </Text>
                          </View>
                          <If
                            when={Boolean(importedId())}
                            else={
                              <SipButton
                                label="下载入架"
                                loadingLabel="下载校验中…"
                                loading={() => busy()}
                                icon={Download}
                                variant="primary"
                                onPress={() => void downloadQiaomu(item())}
                              />
                            }
                          >
                            <SipButton
                              label="打开阅读"
                              icon={BookOpen}
                              variant="secondary"
                              onPress={() => void openBookReader(importedId()!)}
                            />
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </If>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
