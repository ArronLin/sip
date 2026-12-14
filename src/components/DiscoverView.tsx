/**
 * [INPUT]: 本地音视频导入提示从 Finder 复制路径。显示任务操作。recognition 选择本机模型。SIP_ACCENT 提供品牌橙。depends on nsh primitives, Input from "nsh/base", sipApi, appStore, SettingsObsidianPanel, PreviewDrawer, Icons, format utilities
 * [OUTPUT]: exports DiscoverView clean scrollable discovery page modeled on SubCast (non-sticky search, borderless cover-first show grid, Qiaomu curated columns, RSS/WeChat/Blogs catalogs, live YouTube/Apple Podcasts search & preview)
 * [POS]: Full-width Studio view inside SipShell reachable from Sidebar「探索发现」or「+」icon
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { TranscriptionProgress } from "./TranscriptionControls";
import { recognition } from "../store/transcription";
import { SIP_ACCENT } from "../utils/tokens";
import { Clipboard, computed, effect, Image, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  activeChannel, activeTasks,
  deleteMediaShowById,
  deletePersonalFeedById,
  mediaShows,
  notify,
  obsidianSources,
  openSettingsPage,
  pendingDiscoverPreview,
  personalFeeds,
  qiaomuSources,
  selectChannel,
  sipSettings,
  subscribeSmart,
  tryPromptSocialLogin,
  unifiedSettings,
} from "../store/appStore";
import type {
  DiscoverPreviewTarget,
  DiscoveryItem,
  MediaSearchResult,
  QiaomuSource,
  SocialSearchPerson,
} from "../types";
import { isLikelyMediaUrl, isLikelySocialUrl, looksLikeLink } from "../utils/format";
import { platformBadgeMeta } from "../utils/socialMeta";
import {
  Check,
  Download,
  Eye,
  FileAudio,
  Globe,
  Headphones,
  Ico,
  Link2,
  Mail,
  MessageCircle,
  Plus,
  Rss,
  Search,
  Trash2,
  Tv,
  Upload,
  X,
} from "./Icons";
import { DiscoverBooksPanel } from "./DiscoverBooksPanel";
import { SettingsObsidianSection, showFolderDialog } from "./SettingsObsidianPanel";
import { SipButton } from "./SipButton";
import { PreviewDrawer } from "./PreviewDrawer";

type DiscoverTab = "overview" | "books" | "media" | "social" | "qiaomu" | "wechat" | "blogs" | "manage";
const QIAOMU_DIVIDERS = ["全部", "微信公众号", "播客", "Newsletter", "博客与资讯"] as const;
const MEDIA_TOPICS = ["全部", "AI", "科技", "商业", "人物", "中文"] as const;

function normUrl(u: string): string {
  return u.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
}

function chunkRows<T>(list: T[], cols: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < list.length; i += cols) {
    rows.push(list.slice(i, i + cols));
  }
  return rows;
}

function dividerIcon(div: string): string {
  switch (div) {
    case "微信公众号":
      return MessageCircle;
    case "播客":
      return Headphones;
    case "Newsletter":
      return Mail;
    default:
      return Globe;
  }
}

const localJob=signal("");
export function DiscoverView() {
  const activeTab = signal<DiscoverTab>("overview");
  effect(() => {
    const ch = activeChannel();
    if (ch.mode === "discover" && ch.tab === "books") {
      activeTab.set("books");
    } else if (ch.mode === "discover" && ch.tab === "social" && sipSettings().showSocial !== false) {
      activeTab.set("social");
    }
  });
  const query = signal("");
  const previewTarget = signal<DiscoverPreviewTarget | null>(null);

  effect(() => {
    const pending = pendingDiscoverPreview();
    if (pending) {
      previewTarget.set(pending);
      pendingDiscoverPreview.set(null);
    }
  });

  // Live unified search state
  const searching = signal(false);
  const mediaSearchResults = signal<MediaSearchResult[]>([]);
  const mediaSearchWarning = signal<string | null>(null);
  const rssSearchResults = signal<DiscoveryItem[]>([]);
  const socialSearchResults = signal<SocialSearchPerson[]>([]);
  const socialBrowseQuery = signal("");
  const socialPlatform = signal<"all" | "x" | "weibo" | "bluesky" | "jike">("all");
  const socialBrowseItems = signal<SocialSearchPerson[]>([]);
  const socialBrowseLoading = signal(false);

  // Catalog state
  const mediaPicks = signal<DiscoveryItem[]>([]);
  const featuredRss = signal<DiscoveryItem[]>([]);
  const wechatRss = signal<DiscoveryItem[]>([]);
  const blogItems = signal<DiscoveryItem[]>([]);
  const blogTotal = signal(0);
  const catalogLoaded = signal(false);

  // Filters & quiet bottom import drawers
  const mediaTopic = signal<string>("全部");
  const qiaomuDivider = signal<string>("全部");
  const busyKey = signal<string | null>(null);
  const linkBusy = signal(false);
  const opmlOpen = signal(false);
  const opmlText = signal("");
  const localFileOpen = signal(false);
  const localFilePath = signal("");
  const localBusy = signal(false);
  const opmlBusy = signal(false);

  const isPastedLink = computed(() => looksLikeLink(query()));
  const trimmedQuery = computed(() => query().trim());

  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let searchSeq = 0;

  async function loadInitialCatalogs() {
    if (catalogLoaded()) return;
    catalogLoaded.set(true);
    try {
      const [mRes, fRes, wRes, bRes] = await Promise.all([
        sipApi.queryDiscovery("media", "", 80),
        sipApi.queryDiscovery("featured", "", 40),
        sipApi.queryDiscovery("wechat", "", 40),
        sipApi.queryDiscovery("blogs", "", 80),
      ]);
      mediaPicks.set(mRes.items);
      featuredRss.set(fRes.items);
      wechatRss.set(wRes.items);
      blogItems.set(bRes.items);
      blogTotal.set(bRes.total);
      if (sipSettings().showSocial !== false) {
        void loadSocialDirectory("", "all");
      }
    } catch (e) {
      notify(`加载发现目录失败：${String(e)}`, "error");
    }
  }

  let socialSearchSeq = 0;
  async function loadSocialDirectory(q: string, platform: "all" | "x" | "weibo" | "bluesky" | "jike") {
    const seq = ++socialSearchSeq;
    socialBrowseLoading.set(true);
    try {
      const res = await sipApi.searchSocialPeople(q, platform);
      if (seq === socialSearchSeq) {
        socialBrowseItems.set(res.results);
      }
    } catch {
      // ignore transient network errors
    } finally {
      if (seq === socialSearchSeq) socialBrowseLoading.set(false);
    }
  }

  void loadInitialCatalogs();

  async function runUnifiedSearch(rawQ: string) {
    const q = rawQ.trim();
    if (!q || looksLikeLink(q)) {
      mediaSearchResults.set([]);
      rssSearchResults.set([]);
      socialSearchResults.set([]);
      mediaSearchWarning.set(null);
      searching.set(false);
      return;
    }
    const seq = ++searchSeq;
    searching.set(true);
    mediaSearchWarning.set(null);
    try {
      const socialOn = sipSettings().showSocial !== false;
      const [mRes, dRes, sRes] = await Promise.all([
        sipApi.searchMedia(q),
        sipApi.queryDiscovery("all", q, 40),
        socialOn
          ? sipApi.searchSocialPeople(q, "all").catch(() => ({ results: [], curatedOnly: true }))
          : Promise.resolve({ results: [] as SocialSearchPerson[], curatedOnly: true }),
      ]);
      if (seq !== searchSeq) return;
      mediaSearchResults.set(mRes.results);
      mediaSearchWarning.set(mRes.warning ?? null);
      rssSearchResults.set(dRes.items.filter((it) => it.kind === "rss"));
      socialSearchResults.set(sRes.results);
    } catch (e) {
      if (seq !== searchSeq) return;
      mediaSearchWarning.set(`搜索遇到问题：${String(e)}`);
    } finally {
      if (seq === searchSeq) searching.set(false);
    }
  }

  effect(() => {
    const q = query();
    if (searchTimer) clearTimeout(searchTimer);
    if (!q.trim() || looksLikeLink(q)) {
      mediaSearchResults.set([]);
      rssSearchResults.set([]);
      mediaSearchWarning.set(null);
      searching.set(false);
      return;
    }
    searchTimer = setTimeout(() => {
      void runUnifiedSearch(q);
    }, 300);
  });

  const matchingQiaomuSources = computed<QiaomuSource[]>(() => {
    const q = trimmedQuery().toLowerCase();
    if (!q || isPastedLink()) return [];
    return qiaomuSources()
      .filter((s) => `${s.name} ${s.divider} ${s.category}`.toLowerCase().includes(q))
      .slice(0, 12);
  });

  const filteredQiaomuBrowse = computed<QiaomuSource[]>(() => {
    const div = qiaomuDivider();
    const list = qiaomuSources();
    return div === "全部" ? list.slice(0, 80) : list.filter((s) => s.divider === div);
  });

  const filteredMediaPicks = computed<DiscoveryItem[]>(() => {
    const topic = mediaTopic();
    const list = mediaPicks();
    if (topic === "全部") return list;
    const tLow = topic.toLowerCase();
    return list.filter((p) => {
      const hay = `${p.name} ${p.subtitle} ${p.description} ${p.tags.join(" ")}`.toLowerCase();
      if (topic === "中文") return /[\u4e00-\u9fff]/.test(p.subtitle + p.tags.join(""));
      return hay.includes(tLow);
    });
  });

  function isMediaSubscribed(feedUrl: string): boolean {
    const k = normUrl(feedUrl);
    return mediaShows().some((s) => normUrl(s.feedUrl) === k);
  }

  function isRssSubscribed(url: string): boolean {
    const k = normUrl(url);
    return personalFeeds().some((f) => normUrl(f.url) === k);
  }

  async function handleQuickSubscribe(
    url: string,
    kind: "media" | "rss" | "social",
    label: string,
    group?: string,
    retried = false
  ) {
    if (busyKey()) return;
    busyKey.set(url);
    try {
      await subscribeSmart(url, kind, group, false);
    } catch (e) {
      if (
        await tryPromptSocialLogin(e, {
          url,
          label,
          retried,
          onRetry: () => handleQuickSubscribe(url, kind, label, group, true),
        })
      ) {
        return;
      }
      notify(`订阅「${label}」失败：${String(e)}`, "error");
    } finally {
      busyKey.set(null);
    }
  }

  function handleLinkPreview() {
    const raw = trimmedQuery();
    if (!raw || !looksLikeLink(raw)) return;
    if (sipSettings().showSocial !== false && (isLikelySocialUrl(raw) || raw.startsWith("@"))) {
      const input = raw.startsWith("@") ? `x:${raw}` : raw;
      previewTarget.set({
        kind: "social",
        input,
        title: raw,
      });
    } else if (isLikelyMediaUrl(raw)) {
      previewTarget.set({
        kind: "media",
        input: raw,
        title: raw,
        isVideo: raw.toLowerCase().includes("youtube"),
      });
    } else {
      const normalized = raw.startsWith("http") ? raw : `https://${raw}`;
      previewTarget.set({ kind: "rss", url: normalized, title: raw });
    }
  }

  async function handleLinkDirectSubscribe(retried = false) {
    const raw = trimmedQuery();
    if (!raw || !looksLikeLink(raw) || linkBusy()) return;
    linkBusy.set(true);
    try {
      const isSocial = sipSettings().showSocial !== false && (isLikelySocialUrl(raw) || raw.startsWith("@"));
      const normalized = isSocial
        ? raw.startsWith("@")
          ? `x:${raw}`
          : raw
        : raw.startsWith("http") || isLikelyMediaUrl(raw)
          ? raw
          : `https://${raw}`;
      await subscribeSmart(normalized, isSocial ? "social" : undefined, undefined, true);
      query.set("");
    } catch (e) {
      if (
        await tryPromptSocialLogin(e, {
          url: raw,
          label: raw,
          retried,
          onRetry: () => handleLinkDirectSubscribe(true),
        })
      ) {
        return;
      }
      notify(`订阅失败：${String(e)}`, "error");
    } finally {
      linkBusy.set(false);
    }
  }

  async function handleStartLocalFile() {
    const filePath = localFilePath().trim();
    if (!filePath || localBusy()) return;
    localBusy.set(true);
    try {
      const {engine,model,language,installed}=recognition(unifiedSettings(),"local");
      if(!installed){ notify("请先在「设置 → 语音识别模型」下载本机模型");return; }
      const {taskId}=await sipApi.startLocalTranscribe({ filePath, engine, model, language });
      localJob.set(taskId);
      localFilePath.set("");
      localFileOpen.set(false);
      notify(`已开始识别音视频：${filePath}`);
    } catch (e) {
      notify(`导入音视频失败：${String(e)}`, "error");
    } finally {
      localBusy.set(false);
    }
  }

  async function handleImportOpml() {
    const xml = opmlText().trim();
    if (!xml || opmlBusy()) return;
    opmlBusy.set(true);
    try {
      const res = await sipApi.importOpml(xml);
      personalFeeds.set(res.personalFeeds);
      opmlText.set("");
      opmlOpen.set(false);
      notify(`已导入 ${res.added} 个新 RSS 订阅`);
    } catch (e) {
      notify(`导入失败：${String(e)}`, "error");
    } finally {
      opmlBusy.set(false);
    }
  }

  async function handleExportOpml() {
    try {
      const { xml } = await sipApi.exportOpml();
      await Clipboard.write({ text: xml });
      notify("已导出订阅列表到剪贴板");
    } catch (e) {
      notify(`导出失败：${String(e)}`, "error");
    }
  }

  /** SubCast-Style Borderless Square Cover Tile: Artwork first, zero box clutter */
  function MediaCoverTile(props: {
    title: string;
    subtitle: string;
    intro: string;
    cover?: string | null;
    feedUrl: string;
    isVideo: boolean;
    hasDeep?: boolean;
  }) {
    const done = () => isMediaSubscribed(props.feedUrl);
    const busy = () => busyKey() === props.feedUrl;
    const openPreview = () =>
      previewTarget.set({
        kind: "media",
        input: props.feedUrl,
        title: props.title,
        subtitle: props.subtitle,
        intro: props.intro,
        cover: props.cover,
        isVideo: props.isVideo,
        hasDeep: props.hasDeep,
      });

    return (
      <View class="flex-1 flex-col gap-2 min-w-0">
        {/* Square Cover Frame with Discreet Corner Badge & Floating Action */}
        <View class="relative w-full rounded-xl overflow-hidden border border-[#EAE8E3] dark:border-[#272623] bg-[#F5F4F2] dark:bg-[#1E1D1B]" style={{ height: 176 }}>
          <View
            onPress={openPreview}
            role="button"
            class="w-full h-full items-center justify-center"
          >
            <If
              when={props.cover}
              else={
                <Ico
                  icon={props.isVideo ? Tv : Headphones}
                  size={30}
                  class="text-[#94908A]"
                />
              }
            >
              {(img) => (
                <Image
                  src={img()}
                  class="w-full h-full object-cover"
                  style={{ width: "100%", height: 176 }}
                />
              )}
            </If>
          </View>

          <If when={props.hasDeep || props.isVideo}>
            <View
              class="absolute top-2 left-2 rounded-md px-1.5 py-0.5"
              style={{
                backgroundColor: props.hasDeep
                  ? "rgba(233, 111, 26, 0.9)"
                  : "rgba(24, 23, 21, 0.72)",
              }}
            >
              <Text class="text-[10px] font-medium text-white">
                {props.hasDeep ? "精读" : "视频"}
              </Text>
            </View>
          </If>

          <If
            when={done()}
            else={
              <View
                onPress={() => void handleQuickSubscribe(props.feedUrl, "media", props.title)}
                role="button"
                class="absolute bottom-2 right-2 w-7 h-7 rounded-full items-center justify-center active:opacity-80"
                style={{ backgroundColor: "rgba(24, 23, 21, 0.84)" }}
              >
                <Ico icon={Plus} size={14} class="text-white" />
              </View>
            }
          >
            <View
              onPress={() => {
                const sub = mediaShows().find((s) => normUrl(s.feedUrl) === normUrl(props.feedUrl));
                if (sub) void selectChannel({ mode: "media", showId: sub.id, label: sub.title });
              }}
              role="button"
              style={{ backgroundColor: "rgba(16, 130, 88, 0.92)", cursor: "pointer" }}
              class="absolute bottom-2 right-2 w-7 h-7 rounded-full items-center justify-center active:opacity-80"
            >
              <Ico icon={Check} size={13} class="text-white" />
            </View>
          </If>
        </View>

        {/* Clean Metadata Below Cover */}
        <View onPress={openPreview} role="button" class="flex-col gap-0.5 px-0.5">
          <Text class="line-clamp-1 text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
            {busy() ? `${props.title}（订阅中…）` : props.title}
          </Text>
          <If when={props.subtitle}>
            <Text class="line-clamp-1 text-[11.5px] text-[#8E8A84]">{props.subtitle}</Text>
          </If>
          <If when={props.intro}>
            <Text class="line-clamp-2 text-[12px] leading-[17.5px] text-[#66635E] dark:text-[#9E9A93] pt-0.5">
              {props.intro}
            </Text>
          </If>
        </View>
      </View>
    );
  }

  /** Clean Horizontal Row for Live Search Results */
  function MediaSearchRow(props: { r: MediaSearchResult }) {
    const done = () => isMediaSubscribed(props.r.feedUrl);
    const busy = () => busyKey() === props.r.feedUrl;
    const openPreview = () =>
      previewTarget.set({
        kind: "media",
        input: props.r.feedUrl,
        title: props.r.title,
        subtitle: props.r.author,
        intro: props.r.intro,
        cover: props.r.cover,
        isVideo: props.r.isVideo,
        hasDeep: props.r.hasDeep,
      });

    return (
      <View class="flex-row items-center justify-between gap-3.5 rounded-xl border border-[#ECEAE5] dark:border-[#262522] bg-white dark:bg-[#191816] px-3.5 py-2.5 hover:bg-[#FAF9F7] dark:hover:bg-[#1E1D1B]">
        <View onPress={openPreview} role="button" class="flex-row items-center gap-3 flex-1 overflow-hidden">
          <If
            when={props.r.cover}
            else={
              <View class="w-12 h-12 rounded-lg bg-[#F5F4F2] dark:bg-[#232220] items-center justify-center border border-[#EAE8E3]">
                <Ico
                  icon={props.r.isVideo ? Tv : Headphones}
                  size={18}
                  class="text-[#75716B]"
                />
              </View>
            }
          >
            {(img) => (
              <Image
                src={img()}
                class="rounded-lg border border-black/5 bg-[#F5F4F2]"
                style={{ width: 48, height: 48 }}
              />
            )}
          </If>

          <View class="flex-1 flex-col gap-0.5 overflow-hidden">
            <View class="flex-row items-center gap-1.5">
              <Text class="line-clamp-1 text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                {props.r.title}
              </Text>
              <Text class="text-[11px] text-[#94908A]">
                {props.r.isVideo ? "· 视频" : "· 播客"}
              </Text>
            </View>
            <Text class="line-clamp-1 text-[12px] text-[#8E8A84]">
              {props.r.episodes
                ? `${props.r.author || "播客"} · ${props.r.episodes} 期`
                : props.r.author || (props.r.isVideo ? "YouTube 频道" : "播客")}
            </Text>
          </View>
        </View>

        <View class="flex-row items-center gap-1.5">
          <View
            onPress={openPreview}
            role="button"
            class="flex-row items-center gap-1 rounded-lg border border-[#E6E4DF] dark:border-[#32302C] px-2.5 py-1.5 hover:bg-[#F4F3F0] active:opacity-75"
          >
            <Ico icon={Eye} size={11} class="text-[#75716B]" />
            <Text class="text-[12px] text-[#4B4843] dark:text-[#C5C2BC]">预览</Text>
          </View>
          <If
            when={done()}
            else={
              <View
                onPress={() => void handleQuickSubscribe(props.r.feedUrl, "media", props.r.title)}
                role="button"
                class="flex-row items-center gap-1 rounded-lg bg-[#181715] dark:bg-[#F5F4F0] hover:bg-[#2E2C29] px-3 py-1.5 active:opacity-80"
              >
                <Ico icon={Plus} size={11} class="text-white dark:text-[#181715]" />
                <Text class="text-[12px] font-medium text-white dark:text-[#181715]">
                  {busy() ? "订阅中…" : "订阅"}
                </Text>
              </View>
            }
          >
            <View
              onPress={() => {
                const sub = mediaShows().find((s) => normUrl(s.feedUrl) === normUrl(props.r.feedUrl));
                if (sub) void selectChannel({ mode: "media", showId: sub.id, label: sub.title });
              }}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center gap-1 rounded-lg bg-[#F0F7F2] dark:bg-emerald-950/40 hover:opacity-85 px-2.5 py-1.5"
            >
              <Ico icon={Check} size={11} class="text-emerald-700 dark:text-emerald-300" />
              <Text class="text-[12px] font-medium text-emerald-700 dark:text-emerald-300">
                已订阅
              </Text>
            </View>
          </If>
        </View>
      </View>
    );
  }

  /** Lightweight 2-Column RSS Publication Row */
  function RssRowCard(props: { item: DiscoveryItem }) {
    const done = () => isRssSubscribed(props.item.url);
    const busy = () => busyKey() === props.item.url;
    const openPreview = () =>
      previewTarget.set({
        kind: "rss",
        url: props.item.url,
        title: props.item.name,
        subtitle: props.item.subtitle,
        description: props.item.description,
      });

    return (
      <View class="flex-1 min-w-0 flex-row items-center justify-between gap-3 rounded-xl border border-[#ECEAE5] dark:border-[#262522] bg-white dark:bg-[#191816] px-3.5 py-3 hover:bg-[#FAF9F7] dark:hover:bg-[#1E1D1B]">
        <View onPress={openPreview} role="button" class="flex-1 flex-col gap-0.5 overflow-hidden">
          <View class="flex-row items-center gap-1.5">
            <Text class="line-clamp-1 text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
              {props.item.name}
            </Text>
            <Text class="text-[11px] text-[#94908A]">{props.item.subtitle}</Text>
          </View>
          <Text class="line-clamp-1 text-[12px] text-[#75716B] dark:text-[#96928B]">
            {props.item.description}
          </Text>
        </View>

        <View class="flex-row items-center gap-1.5">
          <View
            onPress={openPreview}
            role="button"
            class="rounded-lg border border-[#E6E4DF] dark:border-[#32302C] px-2.5 py-1 hover:bg-[#F4F3F0] active:opacity-75"
          >
            <Text class="text-[11.5px] text-[#55524C] dark:text-[#B8B4AD]">预览</Text>
          </View>
          <If
            when={done()}
            else={
              <View
                onPress={() =>
                  void handleQuickSubscribe(
                    props.item.url,
                    "rss",
                    props.item.name,
                    props.item.subtitle
                  )
                }
                role="button"
                class="rounded-lg bg-[#181715] dark:bg-[#F5F4F0] hover:bg-[#2E2C29] px-2.5 py-1 active:opacity-80"
              >
                <Text class="text-[11.5px] font-medium text-white dark:text-[#181715]">
                  {busy() ? "订阅中…" : "订阅"}
                </Text>
              </View>
            }
          >
            <View
              onPress={() => {
                const feed = personalFeeds().find((f) => normUrl(f.url) === normUrl(props.item.url));
                if (feed)
                  void selectChannel({
                    mode: feed.feedKind === "social" ? "social" : "personal",
                    feedId: feed.id,
                    label: feed.title,
                  });
              }}
              role="button"
              style={{ cursor: "pointer" }}
              class="rounded-lg bg-[#F0F7F2] dark:bg-emerald-950/40 hover:opacity-85 px-2.5 py-1"
            >
              <Text class="text-[11.5px] font-medium text-emerald-700 dark:text-emerald-300">
                已订阅
              </Text>
            </View>
          </If>
        </View>
      </View>
    );
  }

  /** Social Person Search & Curated Card (X / Weibo / Bluesky / Jike) */
  function SocialPersonCard(props: { p: SocialSearchPerson }) {
    const done = () => isRssSubscribed(props.p.inputUrl);
    const busy = () => busyKey() === props.p.inputUrl;
    const badge = () => platformBadgeMeta(props.p.platform);
    const openPreview = () =>
      previewTarget.set({
        kind: "social",
        input: props.p.inputUrl,
        title: props.p.name,
        platform: props.p.platform,
        handle: props.p.handle,
        avatar: props.p.avatar,
        bio: props.p.bio,
      });

    return (
      <View class="flex-1 min-w-0 flex-row items-center justify-between gap-3 rounded-xl border border-[#ECEAE5] dark:border-[#262522] bg-white dark:bg-[#191816] px-3.5 py-3 hover:bg-[#FAF9F7] dark:hover:bg-[#1E1D1B]">
        <View
          onPress={openPreview}
          role="button"
          style={{ cursor: "pointer" }}
          class="flex-1 min-w-0 flex-row items-center gap-2.5 overflow-hidden"
        >
          <If
            when={props.p.avatar}
            else={
              <View class="w-9 h-9 rounded-full bg-[#F5F1EA] dark:bg-[#252320] items-center justify-center border border-black/[0.06]">
                <Text class="text-[12.5px] font-semibold text-[#AF490C] dark:text-[#FFA45C]">
                  {props.p.name.slice(0, 1).toUpperCase()}
                </Text>
              </View>
            }
          >
            {(av) => (
              <Image
                src={av()}
                class="rounded-full bg-[#F5F1EA]"
                style={{ width: 36, height: 36 }}
              />
            )}
          </If>
          <View class="flex-1 min-w-0 flex-col gap-0.5 overflow-hidden">
            <View class="flex-row items-center gap-1.5">
              <Text class="line-clamp-1 text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                {props.p.name}
              </Text>
              <View class={`rounded px-1.5 py-0.5 ${badge().pillClass}`}>
                <Text class={`text-[10px] font-medium ${badge().textClass}`}>
                  {badge().label}
                </Text>
              </View>
            </View>
            <Text class="line-clamp-1 text-[11.5px] text-[#8E8A84]">
              {[props.p.handle, props.p.followers].filter(Boolean).join(" · ")}
            </Text>
            <If when={props.p.bio !== ""}>
              <Text class="line-clamp-1 text-[11.5px] text-[#75716B] dark:text-[#96928B]">
                {props.p.bio}
              </Text>
            </If>
          </View>
        </View>

        <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
          <View
            onPress={openPreview}
            role="button"
            style={{ cursor: "pointer" }}
            class="rounded-lg border border-[#E6E4DF] dark:border-[#32302C] px-2.5 py-1 hover:bg-[#F4F3F0] active:opacity-75"
          >
            <Text class="text-[11.5px] text-[#55524C] dark:text-[#B8B4AD]">预览</Text>
          </View>
          <If
            when={done()}
            else={
              <View
                onPress={() => void handleQuickSubscribe(props.p.inputUrl, "social", props.p.name)}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg bg-[#181715] dark:bg-[#F5F4F0] hover:bg-[#2E2C29] px-2.5 py-1 active:opacity-80"
              >
                <Text class="text-[11.5px] font-medium text-white dark:text-[#181715]">
                  {busy() ? "订阅中…" : "订阅"}
                </Text>
              </View>
            }
          >
            <View
              onPress={() => {
                const feed = personalFeeds().find((f) => normUrl(f.url) === normUrl(props.p.inputUrl));
                if (feed) void selectChannel({ mode: "social", feedId: feed.id, label: feed.title });
              }}
              role="button"
              style={{ cursor: "pointer" }}
              class="rounded-lg bg-[#F0F7F2] dark:bg-emerald-950/40 px-2.5 py-1"
            >
              <Text class="text-[11.5px] font-medium text-emerald-700 dark:text-emerald-300">
                已订阅
              </Text>
            </View>
          </If>
        </View>
      </View>
    );
  }

  function TabChip(props: { id: DiscoverTab; label: string }) {
    const active = () => activeTab() === props.id;
    return (
      <View
        testID={`discover-tab-${props.id}`}
        onPress={() => activeTab.set(props.id)}
        role="button"
        class={
          active()
            ? "rounded-full bg-[#181715] dark:bg-[#F5F4F0] px-3.5 py-1.5"
            : "rounded-full bg-[#F4F3F0] dark:bg-[#1E1D1B] hover:bg-[#EAE8E3] dark:hover:bg-[#262522] px-3.5 py-1.5"
        }
      >
        <Text
          class={
            active()
              ? "text-[12.5px] font-medium text-white dark:text-[#181715]"
              : "text-[12.5px] text-[#55524C] dark:text-[#B5B1AA]"
          }
        >
          {props.label}
        </Text>
      </View>
    );
  }

  return (
    <If
      when={previewTarget()}
      else={
        <View testID="discover-view" class="flex-1 bg-white dark:bg-[#111110] overflow-hidden">
          {/* Entire Page Scrolls Smoothly Together (SubCast Style — Zero Fixed Top Clutter) */}
          <Scroll class="flex-1" contentClass="px-10 pb-16 items-center">
            {/* Invisible macOS Titlebar Drag Strip */}
            <View desktop={{ windowDrag: true }} class="w-full" style={{ height: 34 }} />

            <View class="w-full flex-col gap-7" style={{ maxWidth: 960 }}>
              {/* Clean Minimal Header + Search Bar (Zero Subtitle Bloat, Scrolls Naturally) */}
              <View class="flex-col gap-3 pt-2">
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-[24px] font-semibold tracking-tight text-[#181715] dark:text-[#F5F4F0]">探索发现</Text>
                  <SipButton testID="discover-folder" label="添加本地文件夹" icon={Plus} variant="secondary" onPress={()=>showFolderDialog()} />
                </View>

                <View class="flex-row items-center gap-2.5 rounded-xl border border-[#E6E4DF] dark:border-[#2C2A27] bg-[#FAF9F7] dark:bg-[#181715] px-3.5 py-2">
                  <Ico
                    icon={isPastedLink() ? Link2 : Search}
                    size={15}
                    class={
                      isPastedLink()
                        ? SIP_ACCENT.text
                        : "text-[#94908A]"
                    }
                  />
                  <View class="flex-1">
                    <Input
                      testID="discover-search-input"
                      value={query()}
                      placeholder={
                        sipSettings().showSocial !== false
                          ? "搜索节目、博客、X/微博/即刻博主，或粘贴链接 / rsshub://"
                          : "搜索节目、博客，或粘贴订阅链接"
                      }
                      onChange={(e) => query.set(e.value)}
                      onSubmit={() => {
                        if (isPastedLink()) {
                          handleLinkPreview();
                        } else {
                          void runUnifiedSearch(query());
                        }
                      }}
                      class="text-[13.5px] text-[#181715] dark:text-[#F5F4F0]"
                    />
                  </View>

                  <If when={trimmedQuery() !== ""}>
                    <View
                      onPress={() => query.set("")}
                      role="button"
                      class="p-1 rounded hover:bg-[#EAE8E3] dark:hover:bg-[#262522]"
                    >
                      <Ico icon={X} size={13} class="text-[#94908A]" />
                    </View>
                  </If>

                  <If when={trimmedQuery() !== "" && !isPastedLink()}>
                    <View
                      onPress={() => void runUnifiedSearch(query())}
                      role="button"
                      class="rounded-lg bg-[#181715] dark:bg-[#F5F4F0] px-3 py-1 active:opacity-80"
                    >
                      <Text class="text-[12px] font-medium text-white dark:text-[#181715]">
                        {searching() ? "搜索中…" : "搜索"}
                      </Text>
                    </View>
                  </If>

                  <If when={isPastedLink()}>
                    <View class="flex-row items-center gap-1.5">
                      <View
                        testID="discover-link-preview-btn"
                        onPress={handleLinkPreview}
                        role="button"
                        class="rounded-lg border border-[#DCD9D2] dark:border-[#363430] bg-white dark:bg-[#232220] px-3 py-1 hover:bg-[#F4F3F0] active:opacity-80"
                      >
                        <Text class="text-[12px] font-medium text-[#272522] dark:text-[#F5F4F0]">
                          预览
                        </Text>
                      </View>
                      <View
                        testID="discover-link-subscribe-btn"
                        onPress={() => void handleLinkDirectSubscribe()}
                        role="button"
                        class="rounded-lg bg-[#181715] dark:bg-[#F5F4F0] px-3 py-1 active:opacity-80"
                      >
                        <Text class="text-[12px] font-medium text-white dark:text-[#181715]">
                          {linkBusy() ? "订阅中…" : "订阅"}
                        </Text>
                      </View>
                    </View>
                  </If>
                </View>

                {/* Simple Category Filter Pills (SubCast TopicChips style) */}
                <If when={trimmedQuery() === "" || isPastedLink()}>
                  <View class="flex-row flex-wrap items-center gap-2 pt-0.5">
                    <TabChip id="overview" label="精选推荐" />
                    <TabChip id="books" label="发现图书" />
                    <TabChip id="media" label="视频与播客" />
                    <If when={sipSettings().showSocial !== false}>
                      <TabChip id="social" label="社交动态" />
                    </If>
                    <TabChip
                      id="qiaomu"
                      label={`乔木精选${qiaomuSources().length > 0 ? ` (${qiaomuSources().length})` : ""}`}
                    />
                    <TabChip id="wechat" label="微信公众号" />
                    <TabChip
                      id="blogs"
                      label={`独立博客${blogTotal() > 0 ? ` (${blogTotal()})` : ""}`}
                    />
                    <TabChip
                      id="manage"
                      label={`已订阅 (${obsidianSources().length + personalFeeds().length + mediaShows().filter((s) => s.id !== "single").length})`}
                    />
                  </View>
                </If>
              </View>

              {/* ── LIVE SEARCH RESULTS ────────────────────────────────────────── */}
              <If when={trimmedQuery() !== "" && !isPastedLink()}>
                <View testID="discover-search-results" class="flex-col gap-6">
                  <View class="flex-col gap-2.5">
                    <View class="flex-row items-center justify-between">
                      <Text class="text-[13px] font-semibold text-[#272522] dark:text-[#E5E2DC]">
                        {searching()
                          ? `正在搜索「${trimmedQuery()}」…`
                          : `视频与播客（${mediaSearchResults().length}）`}
                      </Text>
                      <If when={mediaSearchWarning()}>
                        <Text class="text-[11.5px] text-[#B91C1C] dark:text-[#F87171]">
                          {mediaSearchWarning()}
                        </Text>
                      </If>
                    </View>
                    <If
                      when={mediaSearchResults().length > 0}
                      else={
                        <If when={!searching()}>
                          <Text class="text-[12.5px] text-[#8E8A84] py-2">
                            未找到匹配的播客或 YouTube 频道，可以换个关键词，或直接粘贴小宇宙 / RSS 链接。
                          </Text>
                        </If>
                      }
                    >
                      <View class="flex-col gap-2">
                        <Each of={mediaSearchResults()}>
                          {(r) => <MediaSearchRow r={r()} />}
                        </Each>
                      </View>
                    </If>
                  </View>

                  <If when={matchingQiaomuSources().length > 0}>
                    <View class="flex-col gap-2.5">
                      <Text class="text-[13px] font-semibold text-[#272522] dark:text-[#E5E2DC]">
                        {`乔木精选栏目（${matchingQiaomuSources().length}）`}
                      </Text>
                      <View class="flex-row flex-wrap gap-2.5">
                        <Each of={matchingQiaomuSources()}>
                          {(src) => (
                            <View
                              onPress={() =>
                                void selectChannel({
                                  mode: "qiaomu",
                                  sourceId: src().id,
                                  label: src().name,
                                })
                              }
                              role="button"
                              class="flex-row items-center justify-between rounded-xl border border-[#ECEAE5] dark:border-[#262522] bg-white dark:bg-[#191816] px-3.5 py-2.5 hover:bg-[#FAF9F7]"
                              style={{ width: "48.8%" }}
                            >
                              <View class="flex-row items-center gap-2 flex-1 overflow-hidden">
                                <Ico
                                  icon={dividerIcon(src().divider)}
                                  size={13}
                                  class={SIP_ACCENT.text}
                                />
                                <Text class="line-clamp-1 text-[13.5px] font-medium text-[#181715] dark:text-[#F5F4F0] flex-1">
                                  {src().name}
                                </Text>
                              </View>
                              <Text class="text-[11.5px] text-[#8E8A84]">进入阅读</Text>
                            </View>
                          )}
                        </Each>
                      </View>
                    </View>
                  </If>

                  <If when={sipSettings().showSocial !== false && socialSearchResults().length > 0}>
                    <View class="flex-col gap-2.5">
                      <Text class="text-[13px] font-semibold text-[#272522] dark:text-[#E5E2DC]">
                        {`X 与微博博主（${socialSearchResults().length}）`}
                      </Text>
                      <View class="flex-col gap-2.5">
                        <Each of={chunkRows(socialSearchResults(), 2)}>
                          {(row) => (
                            <View class="flex-row gap-3">
                              <Each of={row()}>
                                {(p) => <SocialPersonCard p={p()} />}
                              </Each>
                              <If when={row().length < 2}>
                                <View class="flex-1" />
                              </If>
                            </View>
                          )}
                        </Each>
                      </View>
                    </View>
                  </If>

                  <If when={rssSearchResults().length > 0}>
                    <View class="flex-col gap-2.5">
                      <Text class="text-[13px] font-semibold text-[#272522] dark:text-[#E5E2DC]">
                        {`RSS 与独立博客（${rssSearchResults().length}）`}
                      </Text>
                      <View class="flex-col gap-2.5">
                        <Each of={chunkRows(rssSearchResults(), 2)}>
                          {(row) => (
                            <View class="flex-row gap-3">
                              <Each of={row()}>
                                {(item) => <RssRowCard item={item()} />}
                              </Each>
                              <If when={row().length < 2}>
                                <View class="flex-1" />
                              </If>
                            </View>
                          )}
                        </Each>
                      </View>
                    </View>
                  </If>
                </View>
              </If>

              {/* ── TAB: 发现图书 (Hacker Books / Gutenberg / 乔木书库) ────────── */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "books"}>
                <DiscoverBooksPanel />
              </If>

              {/* ── TAB 1: 精选推荐 (Clean SubCast Simplicity + Qiaomu Columns) ─── */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "overview"}>
                <View class="flex-col gap-8">
                  {/* 乔木精选推荐栏目 (4 Equal flex-1 Columns — Zero Clipping!) */}
                  <View class="flex-col gap-3">
                    <View class="flex-row items-center justify-between">
                      <Text class="text-[15px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                        乔木精选推荐栏目
                      </Text>
                      <View
                        onPress={() => activeTab.set("qiaomu")}
                        role="button"
                        class="px-2 py-0.5 rounded hover:bg-[#F4F3F0] dark:hover:bg-[#22211E]"
                      >
                        <Text class="text-[12px] text-[#75716B] dark:text-[#96928B]">查看全部</Text>
                      </View>
                    </View>

                    <View class="flex-row gap-3">
                      <Each
                        of={[
                          { div: "微信公众号", desc: "AI 产品实测与长文" },
                          { div: "播客", desc: "中英文访谈精华" },
                          { div: "Newsletter", desc: "海外作者周刊" },
                          { div: "博客与资讯", desc: "一线技术博客" },
                        ]}
                      >
                        {(col) => {
                          const count = () =>
                            qiaomuSources().filter((s) => s.divider === col().div).length;
                          return (
                            <View
                              onPress={() =>
                                void selectChannel({
                                  mode: "qiaomu",
                                  divider: col().div,
                                  label: col().div,
                                })
                              }
                              role="button"
                              class="flex-1 min-w-0 rounded-xl border border-[#ECEAE5] dark:border-[#262522] bg-[#FAF9F7] dark:bg-[#191816] p-3.5 flex-col gap-1.5 hover:bg-[#F3F1ED] dark:hover:bg-[#21201D] active:opacity-80"
                            >
                              <View class="flex-row items-center justify-between">
                                <Ico
                                  icon={dividerIcon(col().div)}
                                  size={15}
                                  class={SIP_ACCENT.text}
                                />
                                <Text class="text-[11px] text-[#94908A]">{`${count()} 源`}</Text>
                              </View>
                              <Text class="line-clamp-1 text-[14px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                                {col().div}
                              </Text>
                              <Text class="line-clamp-1 text-[12px] text-[#75716B] dark:text-[#96928B]">
                                {col().desc}
                              </Text>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </View>

                  {/* 视频与播客精选 (4 Equal flex-1 Columns per Row — Zero Clipping!) */}
                  <View class="flex-col gap-3.5">
                    <View class="flex-row items-center justify-between">
                      <Text class="text-[15px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                        视频与播客精选
                      </Text>
                      <View
                        onPress={() => activeTab.set("media")}
                        role="button"
                        class="px-2 py-0.5 rounded hover:bg-[#F4F3F0] dark:hover:bg-[#22211E]"
                      >
                        <Text class="text-[12px] text-[#75716B] dark:text-[#96928B]">
                          {`全部 ${mediaPicks().length} 档`}
                        </Text>
                      </View>
                    </View>

                    <View class="flex-col gap-5">
                      <Each of={chunkRows(mediaPicks().slice(0, 8), 4)}>
                        {(row) => (
                          <View class="flex-row gap-4">
                            <Each of={row()}>
                              {(p) => (
                                <MediaCoverTile
                                  title={p().name}
                                  subtitle={p().subtitle}
                                  intro={p().description}
                                  cover={p().cover}
                                  feedUrl={p().url}
                                  isVideo={p().isVideo}
                                  hasDeep={p().hasDeep}
                                />
                              )}
                            </Each>
                            <If when={row().length < 4}>
                              <Each of={Array.from({ length: 4 - row().length }, (_, i) => i)}>
                                {() => <View class="flex-1" />}
                              </Each>
                            </If>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>

                  {/* 中文精选 RSS 博客 */}
                  <View class="flex-col gap-3">
                    <View class="flex-row items-center justify-between">
                      <Text class="text-[15px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                        中文精选博客
                      </Text>
                      <View
                        onPress={() => activeTab.set("blogs")}
                        role="button"
                        class="px-2 py-0.5 rounded hover:bg-[#F4F3F0] dark:hover:bg-[#22211E]"
                      >
                        <Text class="text-[12px] text-[#75716B] dark:text-[#96928B]">
                          {`全部 ${blogTotal() || 1342} 博客`}
                        </Text>
                      </View>
                    </View>

                    <View class="flex-col gap-2.5">
                      <Each of={chunkRows(featuredRss().slice(0, 6), 2)}>
                        {(row) => (
                          <View class="flex-row gap-3">
                            <Each of={row()}>
                              {(item) => <RssRowCard item={item()} />}
                            </Each>
                            <If when={row().length < 2}>
                              <View class="flex-1" />
                            </If>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>

                  <If when={activeTasks().find(t=>t.id===localJob()&&!t.done)}>{task=><TranscriptionProgress task={task}/>}</If>
                  <View class="pt-4 border-t border-[#EFECE7] dark:border-[#232220] flex-col gap-3">
                    <View class="flex-row flex-wrap items-center gap-5">
                      <View
                        onPress={() => {
                          localFileOpen.update((v) => !v);
                          opmlOpen.set(false);
                        }}
                        role="button"
                        class="flex-row items-center gap-1.5 py-1 hover:opacity-75"
                      >
                        <Ico icon={FileAudio} size={13} class="text-[#8E8A84]" />
                        <Text class="text-[12px] text-[#75716B] dark:text-[#96928B]">
                          导入本地音视频
                        </Text>
                      </View>
                      <View
                        onPress={() => {
                          opmlOpen.update((v) => !v);
                          localFileOpen.set(false);
                        }}
                        role="button"
                        class="flex-row items-center gap-1.5 py-1 hover:opacity-75"
                      >
                        <Ico icon={Upload} size={13} class="text-[#8E8A84]" />
                        <Text class="text-[12px] text-[#75716B] dark:text-[#96928B]">
                          批量导入或导出订阅
                        </Text>
                      </View>
                    </View>

                    <If when={localFileOpen()}>
                      <View class="rounded-xl border border-[#ECEAE5] dark:border-[#2C2A27] bg-[#FAF9F7] dark:bg-[#171614] p-3 flex-row items-center gap-2">
                        <View class="flex-1 rounded-lg border border-[#E6E4DF] dark:border-[#32302C] bg-white dark:bg-[#1E1D1B] px-3 py-1.5">
                          <Input
                            value={localFilePath()}
                            placeholder="粘贴音视频文件路径（可从 Finder 复制路径）"
                            onChange={(e) => localFilePath.set(e.value)}
                            onSubmit={() => void handleStartLocalFile()}
                            class="text-[12.5px] text-[#181715] dark:text-[#F5F4F0]"
                          />
                        </View>
                        <View
                          onPress={() => void handleStartLocalFile()}
                          role="button"
                          class="rounded-lg bg-[#181715] dark:bg-[#F5F4F0] px-3.5 py-1.5 active:opacity-80"
                        >
                          <Text class="text-[12px] font-medium text-white dark:text-[#181715]">
                            {localBusy() ? "启动中…" : "导入并生成字幕"}
                          </Text>
                        </View>
                      </View>
                    </If>

                    <If when={opmlOpen()}>
                      <View class="rounded-xl border border-[#ECEAE5] dark:border-[#2C2A27] bg-[#FAF9F7] dark:bg-[#171614] p-3 flex-col gap-2">
                        <View class="flex-row items-center justify-between">
                          <Text class="text-[12px] text-[#66635E] dark:text-[#A29E97]">
                            支持粘贴标准订阅备份文件（OPML XML）批量导入，或一键导出当前个人订阅
                          </Text>
                          <View
                            onPress={() => void handleExportOpml()}
                            role="button"
                            class="flex-row items-center gap-1 rounded-lg border border-[#E6E4DF] dark:border-[#32302C] bg-white dark:bg-[#1E1D1B] px-2.5 py-1 active:opacity-75"
                          >
                            <Ico icon={Download} size={11} class="text-[#75716B]" />
                            <Text class="text-[11.5px] text-[#55524C] dark:text-[#B8B4AD]">
                              复制备份
                            </Text>
                          </View>
                        </View>
                        <View class="flex-row items-center gap-2">
                          <View class="flex-1 rounded-lg border border-[#E6E4DF] dark:border-[#32302C] bg-white dark:bg-[#1E1D1B] px-3 py-1.5">
                            <Input
                              value={opmlText()}
                              placeholder="粘贴订阅备份内容…"
                              onChange={(e) => opmlText.set(e.value)}
                              class="text-[12px] text-[#181715] dark:text-[#F5F4F0]"
                            />
                          </View>
                          <View
                            onPress={() => void handleImportOpml()}
                            role="button"
                            class="rounded-lg bg-[#181715] dark:bg-[#F5F4F0] px-3.5 py-1.5 active:opacity-80"
                          >
                            <Text class="text-[12px] font-medium text-white dark:text-[#181715]">
                              {opmlBusy() ? "导入中…" : "确认导入"}
                            </Text>
                          </View>
                        </View>
                      </View>
                    </If>
                  </View>
                </View>
              </If>

              {/* ── TAB 2: 视频与播客 (SubCast 4-Column Cover Grid + Topic Chips) ─ */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "media"}>
                <View class="flex-col gap-5">
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Each of={[...MEDIA_TOPICS]}>
                      {(topic) => {
                        const on = () => mediaTopic() === topic();
                        return (
                          <View
                            onPress={() => mediaTopic.set(topic())}
                            role="button"
                            class={
                              on()
                                ? "rounded-full bg-[#181715] dark:bg-[#F5F4F0] px-3 py-1"
                                : "rounded-full border border-[#E6E4DF] dark:border-[#2E2D2A] bg-white dark:bg-[#191816] px-3 py-1 hover:bg-[#FAF9F7]"
                            }
                          >
                            <Text
                              class={
                                on()
                                  ? "text-[12px] font-medium text-white dark:text-[#181715]"
                                  : "text-[12px] text-[#55524C] dark:text-[#B8B4AD]"
                              }
                            >
                              {topic()}
                            </Text>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                  <View class="flex-col gap-5">
                    <Each of={chunkRows(filteredMediaPicks(), 4)}>
                      {(row) => (
                        <View class="flex-row gap-4">
                          <Each of={row()}>
                            {(p) => (
                              <MediaCoverTile
                                title={p().name}
                                subtitle={p().subtitle}
                                intro={p().description}
                                cover={p().cover}
                                feedUrl={p().url}
                                isVideo={p().isVideo}
                                hasDeep={p().hasDeep}
                              />
                            )}
                          </Each>
                          <If when={row().length < 4}>
                            <Each of={Array.from({ length: 4 - row().length }, (_, i) => i)}>
                              {() => <View class="flex-1" />}
                            </Each>
                          </If>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>
              </If>

              {/* ── TAB: X 与微博（搜索人物 + 精选博主 + 路由直达） ──────────────── */}
              <If
                when={
                  (trimmedQuery() === "" || isPastedLink()) &&
                  activeTab() === "social" &&
                  sipSettings().showSocial !== false
                }
              >
                <View testID="discover-social-tab" class="flex-col gap-5">
                  <View class="rounded-2xl border border-[#ECEAE5] dark:border-[#262522] bg-[#FAF9F7] dark:bg-[#171614] p-4 flex-col gap-3">
                    <View class="flex-row items-center justify-between gap-2">
                      <View class="flex-col gap-0.5">
                        <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                          搜索并订阅 X / 微博 / Bluesky / 即刻 博主
                        </Text>
                        <Text class="text-[12px] text-[#7A7670] dark:text-[#9E9A93]">
                          支持输入人名或 @账号名实时搜索（如 雷军、宝玉、Karpathy、瓦恁），也可直接粘贴主页链接或 rsshub:// 路由
                        </Text>
                      </View>
                      <SipButton
                        label="源与凭证配置"
                        size="xs"
                        variant="secondary"
                        onPress={() => openSettingsPage("feeds")}
                      />
                    </View>

                    <View class="flex-row items-center gap-2">
                      <View class="flex-1 flex-row items-center gap-2 rounded-xl border border-[#E6E4DF] dark:border-[#2C2A27] bg-white dark:bg-[#1E1D1B] px-3 py-1.5">
                        <Ico icon={Search} size={14} class="text-[#94908A]" />
                        <View class="flex-1">
                          <Input
                            testID="social-person-search-input"
                            value={socialBrowseQuery()}
                            placeholder="搜索某个人（微博昵称 / X 用户名 / Bluesky）…"
                            onChange={(e) => socialBrowseQuery.set(e.value)}
                            onSubmit={() =>
                              void loadSocialDirectory(socialBrowseQuery(), socialPlatform())
                            }
                            class="text-[13px] text-[#181715] dark:text-[#F5F4F0]"
                          />
                        </View>
                      </View>
                      <SipButton
                        label="搜索博主"
                        loadingLabel="搜索中…"
                        loading={socialBrowseLoading}
                        variant="primary"
                        size="sm"
                        onPress={() =>
                          void loadSocialDirectory(socialBrowseQuery(), socialPlatform())
                        }
                      />
                    </View>

                    <View class="flex-row flex-wrap items-center gap-1.5">
                      <Each
                        of={[
                          { id: "all" as const, label: "全部平台" },
                          { id: "x" as const, label: "X (Twitter)" },
                          { id: "weibo" as const, label: "微博（免 RSSHub 直连）" },
                          { id: "bluesky" as const, label: "Bluesky（免登录免费）" },
                          { id: "jike" as const, label: "即刻" },
                        ]}
                      >
                        {(opt) => {
                          const on = () => socialPlatform() === opt().id;
                          return (
                            <View
                              onPress={() => {
                                socialPlatform.set(opt().id);
                                void loadSocialDirectory(socialBrowseQuery(), opt().id);
                              }}
                              role="button"
                              style={{ cursor: "pointer" }}
                              class={
                                on()
                                  ? "rounded-full bg-[#181715] dark:bg-[#F5F4F0] px-3 py-1"
                                  : "rounded-full border border-[#E6E4DF] dark:border-[#2E2D2A] bg-white dark:bg-[#191816] hover:bg-[#F4F3EF] px-3 py-1"
                              }
                            >
                              <Text
                                class={
                                  on()
                                    ? "text-[11.5px] font-medium text-white dark:text-[#181715]"
                                    : "text-[11.5px] text-[#55524C] dark:text-[#B8B4AD]"
                                }
                              >
                                {opt().label}
                              </Text>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </View>

                  <View class="flex-col gap-2.5">
                    <Each of={chunkRows(socialBrowseItems(), 2)}>
                      {(row) => (
                        <View class="flex-row gap-3">
                          <Each of={row()}>
                            {(p) => <SocialPersonCard p={p()} />}
                          </Each>
                          <If when={row().length < 2}>
                            <View class="flex-1" />
                          </If>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>
              </If>

              {/* ── TAB 3: 乔木精选全部栏目 ──────────────────────────────────────── */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "qiaomu"}>
                <View class="flex-col gap-5">
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Each of={[...QIAOMU_DIVIDERS]}>
                      {(div) => {
                        const on = () => qiaomuDivider() === div();
                        return (
                          <View
                            onPress={() => qiaomuDivider.set(div())}
                            role="button"
                            class={
                              on()
                                ? "rounded-full bg-[#181715] dark:bg-[#F5F4F0] px-3 py-1"
                                : "rounded-full border border-[#E6E4DF] dark:border-[#2E2D2A] bg-white dark:bg-[#191816] px-3 py-1 hover:bg-[#FAF9F7]"
                            }
                          >
                            <Text
                              class={
                                on()
                                  ? "text-[12px] font-medium text-white dark:text-[#181715]"
                                  : "text-[12px] text-[#55524C] dark:text-[#B8B4AD]"
                              }
                            >
                              {div()}
                            </Text>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                  <View class="flex-col gap-2.5">
                    <Each of={chunkRows(filteredQiaomuBrowse(), 2)}>
                      {(row) => (
                        <View class="flex-row gap-3">
                          <Each of={row()}>
                            {(src) => (
                              <View
                                onPress={() =>
                                  void selectChannel({
                                    mode: "qiaomu",
                                    sourceId: src().id,
                                    label: src().name,
                                  })
                                }
                                role="button"
                                class="flex-1 min-w-0 flex-row items-center justify-between rounded-xl border border-[#ECEAE5] dark:border-[#252421] bg-white dark:bg-[#191816] px-3.5 py-2.5 hover:bg-[#FAF9F7]"
                              >
                                <View class="flex-row items-center gap-2 flex-1 overflow-hidden">
                                  <Ico
                                    icon={dividerIcon(src().divider)}
                                    size={13}
                                    class={SIP_ACCENT.text}
                                  />
                                  <Text class="line-clamp-1 text-[13.5px] font-medium text-[#181715] dark:text-[#F5F4F0] flex-1">
                                    {src().name}
                                  </Text>
                                </View>
                                <Text class="text-[11px] text-[#94908A]">{src().divider}</Text>
                              </View>
                            )}
                          </Each>
                          <If when={row().length < 2}>
                            <View class="flex-1" />
                          </If>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>
              </If>

              {/* ── TAB 4: 微信公众号 ────────────────────────────────────────────── */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "wechat"}>
                <View class="flex-col gap-2.5">
                  <Each of={chunkRows(wechatRss(), 2)}>
                    {(row) => (
                      <View class="flex-row gap-3">
                        <Each of={row()}>
                          {(item) => <RssRowCard item={item()} />}
                        </Each>
                        <If when={row().length < 2}>
                          <View class="flex-1" />
                        </If>
                      </View>
                    )}
                  </Each>
                </View>
              </If>

              {/* ── TAB 5: 独立博客目录 ──────────────────────────────────────────── */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "blogs"}>
                <View class="flex-col gap-2.5">
                  <Each of={chunkRows(blogItems(), 2)}>
                    {(row) => (
                      <View class="flex-row gap-3">
                        <Each of={row()}>
                          {(item) => <RssRowCard item={item()} />}
                        </Each>
                        <If when={row().length < 2}>
                          <View class="flex-1" />
                        </If>
                      </View>
                    )}
                  </Each>
                </View>
              </If>

              {/* ── TAB 6: 已订阅管理 ────────────────────────────────────────────── */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "manage"}>
                <View class="flex-col gap-6">
                  <If when={obsidianSources().length > 0}><SettingsObsidianSection compact /></If>
                  <View class="flex-col gap-2">
                    <Text class="text-[13px] font-semibold text-[#4B4843] dark:text-[#C5C2BC]">
                      {`个人 RSS 订阅（${personalFeeds().length}）`}
                    </Text>
                    <If
                      when={personalFeeds().length > 0}
                      else={
                        <Text class="text-[12.5px] text-[#8E8A84]">
                          暂无个人 RSS 订阅，可在精选推荐中浏览添加。
                        </Text>
                      }
                    >
                      <Each of={personalFeeds()}>
                        {(feed) => (
                          <View class="flex-row items-center justify-between rounded-xl border border-[#ECEAE5] dark:border-[#252421] bg-white dark:bg-[#191816] px-4 py-2.5">
                            <View
                              onPress={() =>
                                void selectChannel({
                                  mode: "personal",
                                  feedId: feed().id,
                                  label: feed().title,
                                })
                              }
                              role="button"
                              class="flex-1 flex-col gap-0.5 overflow-hidden"
                            >
                              <Text class="line-clamp-1 text-[13.5px] font-medium text-[#181715] dark:text-[#F5F4F0]">
                                {feed().title}
                              </Text>
                              <Text class="line-clamp-1 text-[11px] text-[#94908A]">
                                {feed().url}
                              </Text>
                            </View>
                            <View
                              onPress={() => void deletePersonalFeedById(feed().id)}
                              role="button"
                              class="flex-row items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-900 px-2.5 py-1 hover:bg-rose-50 dark:hover:bg-rose-950/40 active:opacity-75"
                            >
                              <Ico icon={Trash2} size={11} class="text-rose-600 dark:text-rose-400" />
                              <Text class="text-[11.5px] text-rose-600 dark:text-rose-400">
                                退订
                              </Text>
                            </View>
                          </View>
                        )}
                      </Each>
                    </If>
                  </View>

                  <View class="flex-col gap-2">
                    <Text class="text-[13px] font-semibold text-[#4B4843] dark:text-[#C5C2BC]">
                      {`视频与播客节目（${mediaShows().filter((s) => s.id !== "single").length}）`}
                    </Text>
                    <Each of={mediaShows().filter((s) => s.id !== "single")}>
                      {(show) => (
                        <View class="flex-row items-center justify-between rounded-xl border border-[#ECEAE5] dark:border-[#252421] bg-white dark:bg-[#191816] px-4 py-2.5">
                          <View
                            onPress={() =>
                              void selectChannel({
                                mode: "media",
                                showId: show().id,
                                label: show().title,
                              })
                            }
                            role="button"
                            class="flex-1 flex-col gap-0.5 overflow-hidden"
                          >
                            <Text class="line-clamp-1 text-[13.5px] font-medium text-[#181715] dark:text-[#F5F4F0]">
                              {show().title}
                            </Text>
                            <Text class="line-clamp-1 text-[11px] text-[#94908A]">
                              {show().feedUrl}
                            </Text>
                          </View>
                          <View
                            onPress={() => void deleteMediaShowById(show().id)}
                            role="button"
                            class="flex-row items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-900 px-2.5 py-1 hover:bg-rose-50 dark:hover:bg-rose-950/40 active:opacity-75"
                          >
                            <Ico icon={Trash2} size={11} class="text-rose-600 dark:text-rose-400" />
                            <Text class="text-[11.5px] text-rose-600 dark:text-rose-400">
                              移除
                            </Text>
                          </View>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>
              </If>
            </View>
          </Scroll>
        </View>
      }
    >
      {(target) => (
        <PreviewDrawer target={target} onBack={() => previewTarget.set(null)} />
      )}
    </If>
  );
}
