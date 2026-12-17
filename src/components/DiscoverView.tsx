/**
 * [INPUT]: 使用指南通过 activeChannel.tab 直达博客、音视频与图书。 本地音视频导入提示从 Finder 复制路径。显示任务操作。recognition 选择本机模型。SIP_ACCENT 提供品牌橙。depends on nsh primitives, Input from "nsh/base", sipApi, appStore, SettingsObsidianPanel, PreviewDrawer, JikeFollowsDialog, Icons, format utilities
 * [OUTPUT]: exports DiscoverView clean bookstore-style scrollable discovery page (in-place category & preview browsing with back breadcrumb, Readwise X leaderboard shelf & full tab, X / Weibo / Jike / Zhihu login prompts + Weibo / Jike / Zhihu follows batch import, adaptive catalogs, live YouTube/Apple Podcasts search)
 * [POS]: Full-width Studio view inside SipShell reachable from Sidebar「探索发现」、专栏管理或「+」icon
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { TranscriptionProgress } from "./TranscriptionControls";
import { recognition } from "../store/transcription";
import { SIP_ACCENT, SIP_LAYOUT } from "../utils/tokens";
import { cleanup, Clipboard, computed, effect, Image, Scroll, signal, Text, View } from "nsh";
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
  openSingleUrlInReader,
  pendingDiscoverPreview,
  pendingDiscoverQiaomuDivider,
  pendingDiscoverQuery,
  pendingDiscoverReturn,
  personalFeeds,
  previewSession,
  qiaomuSources,
  selectChannel,
  sidebarVisible,
  sipSettings,
  socialLoginPrompt,
  subscribeSmart,
  tryPromptSocialLogin,
  unifiedSettings,
  updateQiaomuSourceMeta,
} from "../store/appStore";
import type {
  DiscoverPreviewTarget,
  DiscoveryItem,
  MediaSearchResult,
  QiaomuSource,
  SocialSearchPerson,
} from "../types";
import {
  classifyClipboardUrl,
  isLikelyMediaUrl,
  isLikelySocialUrl,
  looksLikeLink,
  normalizePastedUrl,
} from "../utils/format";
import { platformBadgeMeta, SHOW_XHS_UI_ENTRY } from "../utils/socialMeta";
import {
  ArrowLeft,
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
  PanelLeftOpen,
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
import { SipTooltip } from "./SipTooltip";
import { PreviewDrawer } from "./PreviewDrawer";
import { VideoPlatformHub } from "./VideoPlatformHub";
import { JikeFollowsDialog, WeiboFollowsDialog, ZhihuFollowsDialog } from "./JikeFollowsDialog";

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
  const initialReturn = pendingDiscoverReturn();
  if (initialReturn) pendingDiscoverReturn.set(null);
  const activeTab = signal<DiscoverTab>(initialReturn?.tab ?? "overview");
  effect(() => {
    const ch = activeChannel();
    if (ch.mode === "discover" && (ch.tab === "books" || ch.tab === "blogs" || ch.tab === "media")) {
      activeTab.set(ch.tab);
    } else if (ch.mode === "discover" && ch.tab === "social" && sipSettings().showSocial !== false) {
      activeTab.set("social");
    } else if (ch.mode === "discover" && ch.tab === "qiaomu") {
      activeTab.set("qiaomu");
    }
    const div = pendingDiscoverQiaomuDivider();
    if (ch.mode === "discover" && div) {
      qiaomuDivider.set(div);
      pendingDiscoverQiaomuDivider.set(null);
    }
    const pq = pendingDiscoverQuery();
    if (ch.mode === "discover" && pq !== null) {
      pendingDiscoverQuery.set(null);
      query.set(pq);
      previewTarget.set(null);
      void runUnifiedSearch(pq);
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
  const socialBrowseQuery = signal(initialReturn?.socialBrowseQuery ?? "");
  const socialPlatform = signal<string>(initialReturn?.socialPlatform ?? "all");
  const morePlatformsOpen = signal(false);
  const socialBrowseItems = signal<SocialSearchPerson[]>([]);
  const socialBrowseLoading = signal(false);
  const xLiveAvailable = signal(true);
  const jikeLiveAvailable = signal(true);
  const jikeAuthExpired = signal(false);
  const jikeFollowsOpen = signal(false);
  const weiboLiveAvailable = signal(true);
  const weiboAuthExpired = signal(false);
  const weiboFollowsOpen = signal(false);
  const zhihuLiveAvailable = signal(true);
  const zhihuAuthExpired = signal(false);
  const zhihuFollowsOpen = signal(false);
  const readwiseMode = signal<"threads" | "tweets">(initialReturn?.readwiseMode ?? "threads");
  const readwiseItems = signal<SocialSearchPerson[]>([]);
  const readwiseTotal = signal(0);
  const readwiseCatalogTotal = signal(0);
  const readwiseLimit = signal(initialReturn?.readwiseLimit ?? 60);
  const readwiseLoading = signal(false);
  const readwiseOverview = signal<SocialSearchPerson[]>([]);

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
  const qiaomuLocalQuery = signal("");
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
        if (socialPlatform() === "readwise_x") {
          const isDefaultThreads = readwiseMode() === "threads" && !socialBrowseQuery().trim();
          void loadReadwiseLeaderboard(
            readwiseMode(),
            socialBrowseQuery(),
            readwiseLimit(),
            false,
            isDefaultThreads
          );
          if (!isDefaultThreads) {
            void sipApi
              .getReadwiseLeaderboard({ mode: "threads", query: "", limit: 6, refresh: false })
              .then((r) => {
                if (r.items.length > 0) readwiseOverview.set(r.items.slice(0, 6));
              })
              .catch(() => {});
          }
        } else {
          void loadSocialDirectory(socialBrowseQuery(), socialPlatform());
          void loadReadwiseLeaderboard("threads", "", 60, false, true);
        }
      }
    } catch (e) {
      notify(`加载发现目录失败：${String(e)}`, "error");
    }
  }

  let socialSearchSeq = 0;
  async function loadSocialDirectory(q: string, platform: string) {
    if (platform === "readwise_x") {
      await loadReadwiseLeaderboard(readwiseMode(), q, readwiseLimit(), false, false);
      return;
    }
    const seq = ++socialSearchSeq;
    socialBrowseLoading.set(true);
    try {
      const res = await sipApi.searchSocialPeople(q, platform);
      if (seq === socialSearchSeq) {
        socialBrowseItems.set(res.results);
        if (typeof res.xLiveAvailable === "boolean") {
          xLiveAvailable.set(res.xLiveAvailable);
        }
        if (typeof res.jikeLiveAvailable === "boolean") {
          jikeLiveAvailable.set(res.jikeLiveAvailable);
        }
        if (typeof res.jikeAuthExpired === "boolean") {
          jikeAuthExpired.set(res.jikeAuthExpired);
        }
        if (typeof res.weiboLiveAvailable === "boolean") {
          weiboLiveAvailable.set(res.weiboLiveAvailable);
        }
        if (typeof res.weiboAuthExpired === "boolean") {
          weiboAuthExpired.set(res.weiboAuthExpired);
        }
        if (typeof res.zhihuLiveAvailable === "boolean") {
          zhihuLiveAvailable.set(res.zhihuLiveAvailable);
        }
        if (typeof res.zhihuAuthExpired === "boolean") {
          zhihuAuthExpired.set(res.zhihuAuthExpired);
        }
      }
    } catch {
      // ignore transient network errors
    } finally {
      if (seq === socialSearchSeq) socialBrowseLoading.set(false);
    }
  }

  let readwiseSeq = 0;
  async function loadReadwiseLeaderboard(
    mode: "threads" | "tweets",
    q: string,
    limit: number,
    refresh = false,
    seedOverview = false
  ) {
    const seq = ++readwiseSeq;
    readwiseLoading.set(true);
    try {
      const res = await sipApi.getReadwiseLeaderboard({ mode, query: q, limit, refresh });
      if (seq === readwiseSeq) {
        readwiseItems.set(res.items);
        readwiseTotal.set(res.total);
        readwiseCatalogTotal.set(res.catalogTotal);
        if (seedOverview && res.items.length > 0) {
          readwiseOverview.set(res.items.slice(0, 6));
        }
      }
    } catch {
      // Ignore transient network errors
    } finally {
      if (seq === readwiseSeq) readwiseLoading.set(false);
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
      const [mRes, biliRes, dRes, sRes] = await Promise.all([
        sipApi.searchMedia(q),
        sipApi.bilibiliSearch(q, "channel", 4).catch(() => ({ results: [], signedIn: false })),
        sipApi.queryDiscovery("all", q, 40),
        socialOn
          ? sipApi.searchSocialPeople(q, "all").catch(() => ({ results: [], curatedOnly: true }))
          : Promise.resolve({ results: [] as SocialSearchPerson[], curatedOnly: true }),
      ]);
      if (seq !== searchSeq) return;
      const biliRows: MediaSearchResult[] = (biliRes.results ?? []).map((b) => ({
        title: b.title,
        origTitle: b.title,
        author: b.author,
        intro: b.intro ?? "",
        cover: b.cover ?? null,
        feedUrl: b.feedUrl,
        genre: "B 站 UP 主",
        episodes: b.episodes ?? null,
        source: "bilibili",
        isVideo: true,
        hasDeep: false,
        curated: false,
        subscribed: b.subscribed,
      }));
      mediaSearchResults.set([...biliRows, ...mRes.results]);
      mediaSearchWarning.set(mRes.warning ?? null);
      rssSearchResults.set(dRes.items.filter((it) => it.kind === "rss"));
      socialSearchResults.set(sRes.results);
      if ("xLiveAvailable" in sRes && typeof sRes.xLiveAvailable === "boolean") {
        xLiveAvailable.set(sRes.xLiveAvailable);
      }
      if ("jikeLiveAvailable" in sRes && typeof sRes.jikeLiveAvailable === "boolean") {
        jikeLiveAvailable.set(sRes.jikeLiveAvailable);
      }
      if ("jikeAuthExpired" in sRes && typeof sRes.jikeAuthExpired === "boolean") {
        jikeAuthExpired.set(sRes.jikeAuthExpired);
      }
      if ("weiboLiveAvailable" in sRes && typeof sRes.weiboLiveAvailable === "boolean") {
        weiboLiveAvailable.set(sRes.weiboLiveAvailable);
      }
      if ("weiboAuthExpired" in sRes && typeof sRes.weiboAuthExpired === "boolean") {
        weiboAuthExpired.set(sRes.weiboAuthExpired);
      }
      if ("zhihuLiveAvailable" in sRes && typeof sRes.zhihuLiveAvailable === "boolean") {
        zhihuLiveAvailable.set(sRes.zhihuLiveAvailable);
      }
      if ("zhihuAuthExpired" in sRes && typeof sRes.zhihuAuthExpired === "boolean") {
        zhihuAuthExpired.set(sRes.zhihuAuthExpired);
      }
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
      socialSearchResults.set([]);
      mediaSearchWarning.set(null);
      searching.set(false);
      return;
    }
    searchTimer = setTimeout(() => {
      void runUnifiedSearch(q);
    }, 300);
  });
  cleanup(() => {
    if (searchTimer) clearTimeout(searchTimer);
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
    const q = qiaomuLocalQuery().trim().toLowerCase();
    const list = qiaomuSources().filter((s) => (div === "全部" ? true : s.divider === div));
    return q
      ? list.filter((s) =>
          `${s.name} ${s.originalName ?? ""} ${s.divider} ${s.category}`.toLowerCase().includes(q)
        )
      : list;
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

  function QiaomuSourceCard(p: { src: QiaomuSource }) {
    const isSub = () => p.src.subscribed !== false;
    const key = () => `qm:${p.src.id}`;
    const isBusy = () => busyKey() === key();
    return (
      <View class="flex-1 min-w-0 flex-row items-center justify-between gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5">
        <View
          onPress={() =>
            previewTarget.set({
              kind: "qiaomu",
              sourceId: p.src.id,
              title: p.src.name,
              divider: p.src.divider,
              siteUrl: p.src.siteUrl,
            })
          }
          role="button"
          style={{ cursor: "pointer" }}
          class="flex-1 min-w-0 flex-row items-center gap-2 hover:opacity-80 active:opacity-65"
        >
          <Ico icon={dividerIcon(p.src.divider)} size={13} class={SIP_ACCENT.text} />
          <View class="flex-1 min-w-0">
            <Text class="line-clamp-1 text-[13.5px] font-medium text-foreground">
              {p.src.name}
            </Text>
            <Text class="line-clamp-1 text-[11px] text-muted-foreground">
              {p.src.divider}
            </Text>
          </View>
        </View>
        <SipButton
          testID={`discover-qiaomu-sub-${p.src.id}`}
          size="xs"
          variant={isSub() ? "secondary" : "primary"}
          label={isSub() ? "已订阅" : "订阅"}
          loading={isBusy}
          onPress={() => {
            if (isBusy()) return;
            busyKey.set(key());
            void updateQiaomuSourceMeta(p.src.id, { subscribed: !isSub() }).finally(() => {
              if (busyKey() === key()) busyKey.set(null);
            });
          }}
        />
      </View>
    );
  }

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
    const clean = normalizePastedUrl(raw) || raw;
    if (sipSettings().showSocial !== false && (isLikelySocialUrl(clean) || clean.startsWith("@"))) {
      const input = clean.startsWith("@") ? `x:${clean}` : clean;
      previewTarget.set({
        kind: "social",
        input,
        title: clean,
      });
    } else if (isLikelyMediaUrl(clean)) {
      previewTarget.set({
        kind: "media",
        input: clean,
        title: clean,
        isVideo:
          clean.toLowerCase().includes("youtube") ||
          clean.toLowerCase().includes("bilibili") ||
          clean.toLowerCase().includes("b23.tv") ||
          /^bv[0-9a-z]{10}$/i.test(clean),
      });
    } else {
      const normalized = clean.startsWith("http") ? clean : `https://${clean}`;
      previewTarget.set({ kind: "rss", url: normalized, title: clean });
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
        <View class="relative w-full rounded-xl overflow-hidden border border-border bg-muted" style={{ height: 176 }}>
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
                  class="text-muted-foreground"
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
          <Text class="line-clamp-1 text-[13.5px] font-semibold text-foreground">
            {busy() ? `${props.title}（订阅中…）` : props.title}
          </Text>
          <If when={props.subtitle}>
            <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">{props.subtitle}</Text>
          </If>
          <If when={props.intro}>
            <Text class="line-clamp-2 text-[12px] leading-[17.5px] text-[#66635E] dark:text-muted-foreground pt-0.5">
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
      <View class="flex-row items-center justify-between gap-3.5 rounded-xl border border-border bg-card px-3.5 py-2.5 hover:bg-accent">
        <View onPress={openPreview} role="button" class="flex-row items-center gap-3 flex-1 overflow-hidden">
          <If
            when={props.r.cover}
            else={
              <View class="w-12 h-12 rounded-lg bg-muted items-center justify-center border border-border">
                <Ico
                  icon={props.r.isVideo ? Tv : Headphones}
                  size={18}
                  class="text-muted-foreground"
                />
              </View>
            }
          >
            {(img) => (
              <Image
                src={img()}
                class="rounded-lg border border-black/5 bg-muted"
                style={{ width: 48, height: 48 }}
              />
            )}
          </If>

          <View class="flex-1 flex-col gap-0.5 overflow-hidden">
            <View class="flex-row items-center gap-1.5">
              <Text class="line-clamp-1 text-[13.5px] font-semibold text-foreground">
                {props.r.title}
              </Text>
              <Text class="text-[11px] text-muted-foreground">
                {props.r.isVideo ? "· 视频" : "· 播客"}
              </Text>
            </View>
            <Text class="line-clamp-1 text-[12px] text-muted-foreground">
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
            class="flex-row items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 hover:bg-accent active:opacity-75"
          >
            <Ico icon={Eye} size={11} class="text-muted-foreground" />
            <Text class="text-[12px] text-[#4B4843] dark:text-[#C5C2BC]">预览</Text>
          </View>
          <If
            when={done()}
            else={
              <View
                onPress={() => void handleQuickSubscribe(props.r.feedUrl, "media", props.r.title)}
                role="button"
                class="flex-row items-center gap-1 rounded-lg bg-primary hover:opacity-90 px-3 py-1.5 active:opacity-80"
              >
                <Ico icon={Plus} size={11} class="text-primary-foreground" />
                <Text class="text-[12px] font-medium text-primary-foreground">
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
      <View class="flex-1 min-w-0 flex-row items-center justify-between gap-3 rounded-xl border border-border bg-card px-3.5 py-3 hover:bg-accent">
        <View onPress={openPreview} role="button" class="flex-1 flex-col gap-0.5 overflow-hidden">
          <View class="flex-row items-center gap-1.5">
            <Text class="line-clamp-1 text-[13.5px] font-semibold text-foreground">
              {props.item.name}
            </Text>
            <Text class="text-[11px] text-muted-foreground">{props.item.subtitle}</Text>
          </View>
          <Text class="line-clamp-1 text-[12px] text-muted-foreground">
            {props.item.description}
          </Text>
        </View>

        <View class="flex-row items-center gap-1.5">
          <View
            onPress={openPreview}
            role="button"
            class="rounded-lg border border-border px-2.5 py-1 hover:bg-accent active:opacity-75"
          >
            <Text class="text-[11.5px] text-muted-foreground">预览</Text>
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
                class="rounded-lg bg-primary hover:opacity-90 px-2.5 py-1 active:opacity-80"
              >
                <Text class="text-[11.5px] font-medium text-primary-foreground">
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
      <View class="flex-1 min-w-0 flex-row items-center justify-between gap-3 rounded-xl border border-border bg-card px-3.5 py-3 hover:bg-accent">
        <View
          onPress={openPreview}
          role="button"
          style={{ cursor: "pointer" }}
          class="flex-1 min-w-0 flex-row items-center gap-2.5 overflow-hidden"
        >
          <If
            when={props.p.avatar}
            else={
              <View class="w-9 h-9 rounded-full bg-muted items-center justify-center border border-border">
                <Text class="text-[12.5px] font-semibold text-sip-accent">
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
              <Text class="line-clamp-1 text-[13.5px] font-semibold text-foreground">
                {props.p.name}
              </Text>
              <View class={`rounded px-1.5 py-0.5 ${badge().pillClass}`}>
                <Text class={`text-[10px] font-medium ${badge().textClass}`}>
                  {badge().label}
                </Text>
              </View>
            </View>
            <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">
              {[props.p.handle, props.p.followers].filter(Boolean).join(" · ")}
            </Text>
            <If when={props.p.bio !== ""}>
              <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">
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
            class="rounded-lg border border-border px-2.5 py-1 hover:bg-accent active:opacity-75"
          >
            <Text class="text-[11.5px] text-muted-foreground">预览</Text>
          </View>
          <If
            when={done()}
            else={
              <View
                onPress={() => void handleQuickSubscribe(props.p.inputUrl, "social", props.p.name)}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg bg-primary hover:opacity-90 px-2.5 py-1 active:opacity-80"
              >
                <Text class="text-[11.5px] font-medium text-primary-foreground">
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
            ? "rounded-full border border-transparent bg-primary px-3.5 py-1.5 items-center justify-center"
            : "rounded-full border border-transparent bg-muted hover:bg-accent px-3.5 py-1.5 items-center justify-center"
        }
      >
        <Text
          class={
            active()
              ? "text-[12.5px] font-medium text-primary-foreground"
              : "text-[12.5px] text-muted-foreground"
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
        <View testID="discover-view" class="flex-1 bg-background overflow-hidden">
          {/* Entire Page Scrolls Smoothly Together (SubCast Style — Zero Fixed Top Clutter) */}
          <Scroll class="flex-1" contentClass="px-10 pb-16 items-center">
            {/* Invisible macOS Titlebar Drag Strip */}
            <View desktop={{ windowDrag: true }} class="w-full" style={{ height: 34 }} />

            <View class="w-full flex-col gap-7" style={{ maxWidth: 960 }}>
              {/* Clean Minimal Header + Search Bar (Zero Subtitle Bloat, Scrolls Naturally) */}
              <View class="flex-col gap-3 pt-2">
                <View class="flex-row items-center justify-between gap-2">
                  <View class="flex-row items-center gap-2.5">
                    <If when={!sidebarVisible()}>
                      <View
                        onPress={() => sidebarVisible.set(true)}
                        role="button"
                        accessibilityLabel="展开边栏"
                        tooltip={<SipTooltip label="展开边栏" />}
                        style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
                        class="items-center justify-center rounded-md border border-border bg-card hover:bg-accent active:opacity-75"
                      >
                        <Ico icon={PanelLeftOpen} size={15} class="text-muted-foreground" />
                      </View>
                    </If>
                    <Text class="text-[24px] font-semibold tracking-tight text-foreground">探索发现</Text>
                  </View>
                  <SipButton testID="discover-folder" label="添加本地文件夹" icon={Plus} variant="secondary" onPress={()=>showFolderDialog()} />
                </View>

                <View class="flex-row items-center gap-2.5 rounded-xl border border-border bg-sidebar px-3.5 py-2">
                  <Ico
                    icon={isPastedLink() ? Link2 : Search}
                    size={15}
                    class={
                      isPastedLink()
                        ? SIP_ACCENT.text
                        : "text-muted-foreground"
                    }
                  />
                  <View class="flex-1">
                    <Input
                      testID="discover-search-input"
                      value={query()}
                      placeholder={
                        sipSettings().showSocial !== false
                          ? SHOW_XHS_UI_ENTRY
                            ? "搜博主、贴主页或单篇链接（X / 知乎 / 小红书 / Reddit / GitHub / HN / 即刻）…"
                            : "搜博主、贴主页或单篇链接（X / 知乎 / Reddit / GitHub / HN / 即刻）…"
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
                      class="text-[13.5px] text-foreground"
                    />
                  </View>

                  <If when={trimmedQuery() !== ""}>
                    <View
                      onPress={() => query.set("")}
                      role="button"
                      accessibilityLabel="清空搜索"
                      style={{ cursor: "pointer" }}
                      class="p-1 rounded hover:bg-accent active:opacity-75"
                    >
                      <Ico icon={X} size={13} class="text-muted-foreground" />
                    </View>
                  </If>

                  <If when={trimmedQuery() !== "" && !isPastedLink()}>
                    <View
                      onPress={() => void runUnifiedSearch(query())}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded-lg bg-primary px-3 py-1 hover:opacity-90 active:opacity-80"
                    >
                      <Text class="text-[12px] font-medium text-primary-foreground">
                        {searching() ? "搜索中…" : "搜索"}
                      </Text>
                    </View>
                  </If>

                  <If when={isPastedLink()}>
                    <View class="flex-row items-center gap-1.5">
                      <If when={classifyClipboardUrl(trimmedQuery())?.kind === "single_post"}>
                        <View
                          testID="discover-link-clip-btn"
                          onPress={() => {
                            const url = trimmedQuery();
                            query.set("");
                            void openSingleUrlInReader(url);
                          }}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="rounded-lg bg-[#E96F1A] px-3 py-1 hover:opacity-90 active:opacity-80"
                        >
                          <Text class="text-[12px] font-medium text-white">
                            精读此条
                          </Text>
                        </View>
                      </If>
                      <View
                        testID="discover-link-preview-btn"
                        onPress={handleLinkPreview}
                        role="button"
                        class="rounded-lg border border-[#DCD9D2] dark:border-[#363430] bg-card px-3 py-1 hover:bg-accent active:opacity-80"
                      >
                        <Text class="text-[12px] font-medium text-foreground">
                          预览
                        </Text>
                      </View>
                      <View
                        testID="discover-link-subscribe-btn"
                        onPress={() => void handleLinkDirectSubscribe()}
                        role="button"
                        class="rounded-lg bg-primary px-3 py-1 active:opacity-80"
                      >
                        <Text class="text-[12px] font-medium text-primary-foreground">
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
                <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() !== "overview"}>
                  <View class="flex-row items-center justify-between gap-3 pt-1 border-t border-border">
                    <View
                      testID="discover-back-overview-btn"
                      onPress={() => activeTab.set("overview")}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="flex-row items-center gap-1.5 rounded-lg px-2 py-1 hover:bg-accent active:opacity-75"
                    >
                      <Ico icon={ArrowLeft} size={13} class="text-muted-foreground" />
                      <Text class="text-[12px] font-medium text-foreground">返回精选推荐</Text>
                    </View>
                    <If when={activeTab() === "qiaomu" && qiaomuDivider() !== "全部"}>
                      <View
                        onPress={() =>
                          void selectChannel({
                            mode: "qiaomu",
                            divider: qiaomuDivider(),
                            label: qiaomuDivider(),
                          })
                        }
                        role="button"
                        style={{ cursor: "pointer" }}
                        class="rounded-lg border border-border bg-card px-2.5 py-1 hover:bg-accent active:opacity-75"
                      >
                        <Text class="text-[11.5px] text-muted-foreground">
                          {`进入「${qiaomuDivider()}」阅读流`}
                        </Text>
                      </View>
                    </If>
                  </View>
                </If>
              </View>

              {/* ── LIVE SEARCH RESULTS ────────────────────────────────────────── */}
              <If when={trimmedQuery() !== "" && !isPastedLink()}>
                <View testID="discover-search-results" class="flex-col gap-6">
                  <View class="flex-col gap-2.5">
                    <View class="flex-row items-center justify-between">
                      <Text class="text-[13px] font-semibold text-foreground">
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
                          <Text class="text-[12.5px] text-muted-foreground py-2">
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
                      <Text class="text-[13px] font-semibold text-foreground">
                        {`乔木精选栏目（${matchingQiaomuSources().length}）`}
                      </Text>
                      <View class="flex-col gap-2.5">
                        <Each of={chunkRows(matchingQiaomuSources(), 2)}>
                          {(row) => (
                            <View class="flex-row gap-3">
                              <Each of={row()}>
                                {(src) => <QiaomuSourceCard src={src()} />}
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

                  <If when={sipSettings().showSocial !== false && socialSearchResults().length > 0}>
                    <View class="flex-col gap-2.5">
                      <Text class="text-[13px] font-semibold text-foreground">
                        {`社交创作者与圈子（${socialSearchResults().length}）`}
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
                      <Text class="text-[13px] font-semibold text-foreground">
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
                      <Text class="text-[15px] font-semibold text-foreground">
                        乔木精选推荐栏目
                      </Text>
                      <View
                        onPress={() => activeTab.set("qiaomu")}
                        role="button"
                        class="px-2 py-0.5 rounded hover:bg-accent"
                      >
                        <Text class="text-[12px] text-muted-foreground">查看全部</Text>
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
                          const totalCount = () =>
                            qiaomuSources().filter((s) => s.divider === col().div).length;
                          const subCount = () =>
                            qiaomuSources().filter(
                              (s) => s.divider === col().div && s.subscribed !== false
                            ).length;
                          return (
                            <View
                              testID={`discover-qiaomu-col-${col().div}`}
                              onPress={() => {
                                qiaomuDivider.set(col().div);
                                qiaomuLocalQuery.set("");
                                activeTab.set("qiaomu");
                              }}
                              role="button"
                              style={{ cursor: "pointer" }}
                              class="flex-1 min-w-0 rounded-xl border border-border bg-card p-3.5 flex-col gap-1.5 hover:bg-accent active:opacity-80"
                            >
                              <View class="flex-row items-center justify-between gap-2">
                                <Ico
                                  icon={dividerIcon(col().div)}
                                  size={15}
                                  class={SIP_ACCENT.text}
                                />
                                <Text class="text-[11px] text-muted-foreground">
                                  {totalCount() > 0 ? `已订 ${subCount()}/${totalCount()}` : "浏览目录"}
                                </Text>
                              </View>
                              <Text class="line-clamp-1 text-[14px] font-semibold text-foreground">
                                {col().div}
                              </Text>
                              <View class="flex-row items-center justify-between gap-2">
                                <Text class="line-clamp-1 text-[12px] text-muted-foreground flex-1">
                                  {col().desc}
                                </Text>
                                <Text class="text-[11px] font-medium text-sip-accent">浏览 →</Text>
                              </View>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </View>

                  {/* 视频与播客精选 (4 Equal flex-1 Columns per Row — Zero Clipping!) */}
                  <View class="flex-col gap-3.5">
                    <View class="flex-row items-center justify-between">
                      <Text class="text-[15px] font-semibold text-foreground">
                        视频与播客精选
                      </Text>
                      <View
                        onPress={() => activeTab.set("media")}
                        role="button"
                        class="px-2 py-0.5 rounded hover:bg-accent"
                      >
                        <Text class="text-[12px] text-muted-foreground">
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

                  {/* X 高被引创作者（Readwise 热藏榜） */}
                  <If when={sipSettings().showSocial !== false && readwiseOverview().length > 0}>
                    <View class="flex-col gap-3">
                      <View class="flex-row items-center justify-between gap-2">
                        <View class="flex-1 min-w-0">
                          <Text class="text-[15px] font-semibold text-foreground">
                            X 高被引创作者（Readwise 热藏榜）
                          </Text>
                          <Text class="text-[12px] text-muted-foreground">
                            来自 Readwise 全球读者高频收藏与引用的 X 长推 / 单推榜单，支持点击预览与一键订阅
                          </Text>
                        </View>
                        <View
                          testID="discover-open-readwise-btn"
                          onPress={() => {
                            socialPlatform.set("readwise_x");
                            activeTab.set("social");
                            void loadReadwiseLeaderboard(readwiseMode(), socialBrowseQuery(), readwiseLimit());
                          }}
                          role="button"
                          style={{ cursor: "pointer", flexShrink: 0 }}
                          class="px-2 py-0.5 rounded hover:bg-accent"
                        >
                          <Text class="text-[12px] text-sip-accent font-medium">
                            {`浏览完整榜单${readwiseCatalogTotal() > 0 ? ` (${readwiseCatalogTotal()})` : ""} →`}
                          </Text>
                        </View>
                      </View>

                      <View class="flex-col gap-2.5">
                        <Each of={chunkRows(readwiseOverview(), 2)}>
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

                  {/* 中文精选 RSS 博客 */}
                  <View class="flex-col gap-3">
                    <View class="flex-row items-center justify-between">
                      <Text class="text-[15px] font-semibold text-foreground">
                        中文精选博客
                      </Text>
                      <View
                        onPress={() => activeTab.set("blogs")}
                        role="button"
                        class="px-2 py-0.5 rounded hover:bg-accent"
                      >
                        <Text class="text-[12px] text-muted-foreground">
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
                  <View class="pt-4 border-t border-border flex-col gap-3">
                    <View class="flex-row flex-wrap items-center gap-5">
                      <View
                        onPress={() => {
                          localFileOpen.update((v) => !v);
                          opmlOpen.set(false);
                        }}
                        role="button"
                        class="flex-row items-center gap-1.5 py-1 hover:opacity-75"
                      >
                        <Ico icon={FileAudio} size={13} class="text-muted-foreground" />
                        <Text class="text-[12px] text-muted-foreground">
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
                        <Ico icon={Upload} size={13} class="text-muted-foreground" />
                        <Text class="text-[12px] text-muted-foreground">
                          批量导入或导出订阅
                        </Text>
                      </View>
                    </View>

                    <If when={localFileOpen()}>
                      <View class="rounded-xl border border-border bg-sidebar p-3 flex-row items-center gap-2">
                        <View class="flex-1 rounded-lg border border-border bg-card px-3 py-1.5">
                          <Input
                            value={localFilePath()}
                            placeholder="粘贴音视频文件路径（可从 Finder 复制路径）"
                            onChange={(e) => localFilePath.set(e.value)}
                            onSubmit={() => void handleStartLocalFile()}
                            class="text-[12.5px] text-foreground"
                          />
                        </View>
                        <View
                          onPress={() => void handleStartLocalFile()}
                          role="button"
                          class="rounded-lg bg-primary px-3.5 py-1.5 active:opacity-80"
                        >
                          <Text class="text-[12px] font-medium text-primary-foreground">
                            {localBusy() ? "启动中…" : "导入并生成字幕"}
                          </Text>
                        </View>
                      </View>
                    </If>

                    <If when={opmlOpen()}>
                      <View class="rounded-xl border border-border bg-sidebar p-3 flex-col gap-2">
                        <View class="flex-row items-center justify-between">
                          <Text class="text-[12px] text-[#66635E] dark:text-muted-foreground">
                            支持粘贴标准订阅备份文件（OPML XML）批量导入，或一键导出当前个人订阅
                          </Text>
                          <View
                            onPress={() => void handleExportOpml()}
                            role="button"
                            class="flex-row items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1 active:opacity-75"
                          >
                            <Ico icon={Download} size={11} class="text-muted-foreground" />
                            <Text class="text-[11.5px] text-muted-foreground">
                              复制备份
                            </Text>
                          </View>
                        </View>
                        <View class="flex-row items-center gap-2">
                          <View class="flex-1 rounded-lg border border-border bg-card px-3 py-1.5">
                            <Input
                              value={opmlText()}
                              placeholder="粘贴订阅备份内容…"
                              onChange={(e) => opmlText.set(e.value)}
                              class="text-[12px] text-foreground"
                            />
                          </View>
                          <View
                            onPress={() => void handleImportOpml()}
                            role="button"
                            class="rounded-lg bg-primary px-3.5 py-1.5 active:opacity-80"
                          >
                            <Text class="text-[12px] font-medium text-primary-foreground">
                              {opmlBusy() ? "导入中…" : "确认导入"}
                            </Text>
                          </View>
                        </View>
                      </View>
                    </If>
                  </View>
                </View>
              </If>

              {/* ── TAB 2: 视频与播客 (YouTube/B站 Hub + SubCast 4-Column Cover Grid) ─ */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "media"}>
                <View testID="discover-media-tab" class="flex-col gap-5">
                  <VideoPlatformHub
                    onPreviewChannel={(url, title) =>
                      previewTarget.set({
                        kind: "media",
                        input: url,
                        title,
                        isVideo: true,
                      })
                    }
                  />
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
                                ? "rounded-full border border-transparent bg-primary px-3 py-1 items-center justify-center"
                                : "rounded-full border border-border bg-card px-3 py-1 hover:bg-accent items-center justify-center"
                            }
                          >
                            <Text
                              class={
                                on()
                                  ? "text-[12px] font-medium text-primary-foreground"
                                  : "text-[12px] text-muted-foreground"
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
                  <View class="rounded-2xl border border-border bg-sidebar p-4 flex-col gap-3">
                    <View class="flex-row items-start justify-between gap-3">
                      <View class="flex-1 min-w-0 flex-col gap-0.5">
                        <Text class="text-[14px] font-semibold text-foreground">
                          搜索并订阅全平台创作者 / 社区 / 仓库
                        </Text>
                        <Text class="text-[12px] text-muted-foreground">
                          {SHOW_XHS_UI_ENTRY
                            ? "支持 X、Readwise 高被引榜、知乎、即刻、微博、Reddit、GitHub、Hacker News、Mastodon、Substack、V2EX、小红书、Threads、B 站"
                            : "支持 X、Readwise 高被引榜、知乎、即刻、微博、Reddit、GitHub、Hacker News、Mastodon、Substack、V2EX、Threads、B 站"}
                        </Text>
                      </View>
                      <View style={{ flexShrink: 0 }}>
                        <SipButton
                          label="源与凭证配置"
                          size="xs"
                          variant="secondary"
                          onPress={() => openSettingsPage("social")}
                        />
                      </View>
                    </View>

                    <View class="flex-row items-center gap-2">
                      <View class="flex-1 flex-row items-center gap-2 rounded-xl border border-border bg-card px-3 py-1.5">
                        <Ico icon={Search} size={14} class="text-muted-foreground" />
                        <View class="flex-1">
                          <Input
                            testID="social-person-search-input"
                            value={socialBrowseQuery()}
                            placeholder="搜索创作者或圈子（X 中文昵称 / 即刻用户与圈子 / 微博 / Readwise 榜单）…"
                            onChange={(e) => socialBrowseQuery.set(e.value)}
                            onSubmit={() =>
                              void loadSocialDirectory(socialBrowseQuery(), socialPlatform())
                            }
                            class="text-[13px] text-foreground"
                          />
                        </View>
                      </View>
                      <SipButton
                        label="搜索博主"
                        loadingLabel="搜索中…"
                        loading={() => socialBrowseLoading() || readwiseLoading()}
                        variant="primary"
                        size="sm"
                        onPress={() =>
                          void loadSocialDirectory(socialBrowseQuery(), socialPlatform())
                        }
                      />
                    </View>

                    <View class="gap-1.5">
                      <View class="flex-row flex-wrap items-center gap-1.5">
                        <Each
                          of={[
                            { id: "all", label: "全部平台" },
                            { id: "x", label: "X (Twitter)" },
                            { id: "readwise_x", label: "Readwise 热藏榜" },
                            { id: "zhihu", label: "知乎" },
                            { id: "jike", label: "即刻" },
                            { id: "weibo", label: "微博" },
                            { id: "reddit", label: "Reddit" },
                            { id: "github", label: "GitHub" },
                            { id: "hn", label: "Hacker News" },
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
                                    ? "rounded-full border border-transparent bg-primary px-3 py-1 items-center justify-center"
                                    : "rounded-full border border-border bg-card hover:bg-accent px-3 py-1 items-center justify-center"
                                }
                              >
                                <Text
                                  class={
                                    on()
                                      ? "text-[11.5px] font-medium text-primary-foreground"
                                      : "text-[11.5px] text-muted-foreground"
                                  }
                                >
                                  {opt().label}
                                </Text>
                              </View>
                            );
                          }}
                        </Each>
                        <View
                          testID="discover-social-more-platforms"
                          onPress={() => morePlatformsOpen.update((v) => !v)}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="rounded-full border border-border bg-card hover:bg-accent px-3 py-1 items-center justify-center"
                        >
                          <Text class="text-[11.5px] text-muted-foreground">
                            {morePlatformsOpen() ? "收起 ▴" : "更多平台 ▾"}
                          </Text>
                        </View>
                      </View>
                      <If when={morePlatformsOpen()}>
                        <View class="flex-row flex-wrap items-center gap-1.5">
                          <Each
                            of={[
                              { id: "bluesky", label: "Bluesky" },
                              { id: "mastodon", label: "Mastodon" },
                              { id: "substack", label: "Substack" },
                              { id: "v2ex", label: "V2EX" },
                              ...(SHOW_XHS_UI_ENTRY ? [{ id: "xiaohongshu", label: "小红书" }] : []),
                              { id: "threads", label: "Threads" },
                              { id: "bilibili", label: "B 站" },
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
                                      ? "rounded-full border border-transparent bg-primary px-3 py-1 items-center justify-center"
                                      : "rounded-full border border-border bg-card hover:bg-accent px-3 py-1 items-center justify-center"
                                  }
                                >
                                  <Text
                                    class={
                                      on()
                                        ? "text-[11.5px] font-medium text-primary-foreground"
                                        : "text-[11.5px] text-muted-foreground"
                                    }
                                  >
                                    {opt().label}
                                  </Text>
                                </View>
                              );
                            }}
                          </Each>
                        </View>
                      </If>
                    </View>
                  </View>

                  {/* X Cookie Search Notice when searching by name without logged-in X session */}
                  <If
                    when={
                      socialPlatform() !== "readwise_x" &&
                      socialBrowseQuery().trim() !== "" &&
                      (socialPlatform() === "all" || socialPlatform() === "x") &&
                      !xLiveAvailable()
                    }
                  >
                    <View class="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-secondary px-4 py-2.5">
                      <Text class="flex-1 min-w-0 text-[12px] text-muted-foreground">
                        尚未登录 X，目前仅匹配本地精选库。登录 X 后即可按中文昵称实时搜索全部 X 账号（如“玉伯”“宝玉”）。
                      </Text>
                      <SipButton
                        size="xs"
                        variant="primary"
                        label="一键登录 X"
                        onPress={() =>
                          socialLoginPrompt.set({
                            platform: "x",
                            reason: "登录后即可按中文昵称实时搜索任意 X 账号并直连同步",
                            onSuccess: () =>
                              void loadSocialDirectory(socialBrowseQuery(), socialPlatform()),
                          })
                        }
                      />
                    </View>
                  </If>

                  {/* Jike Login Notice when browsing or searching Jike without an active session */}
                  <If
                    when={
                      socialPlatform() !== "readwise_x" &&
                      !jikeLiveAvailable() &&
                      (socialPlatform() === "jike" ||
                        (socialPlatform() === "all" && socialBrowseQuery().trim() !== ""))
                    }
                  >
                    <View
                      testID="discover-jike-login-banner"
                      class="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-secondary px-4 py-2.5"
                    >
                      <Text class="flex-1 min-w-0 text-[12px] text-muted-foreground">
                        {jikeAuthExpired()
                          ? "即刻登录态已失效。重新扫码登录即刻后，即可按中文昵称全站搜即友/圈子并一键导入关注列表。"
                          : "尚未登录即刻，当前仅匹配精选博主。扫码登录即刻后即可全站搜索任意即友与圈子，并一键导入你的关注列表。"}
                      </Text>
                      <SipButton
                        testID="discover-jike-login-btn"
                        size="xs"
                        variant="primary"
                        label={jikeAuthExpired() ? "重新扫码登录" : "扫码登录即刻"}
                        onPress={() =>
                          socialLoginPrompt.set({
                            platform: "jike",
                            reason: "扫码登录即刻后，即可全站实时搜索任意即友/圈子并一键导入关注列表",
                            onSuccess: () => {
                              jikeLiveAvailable.set(true);
                              jikeAuthExpired.set(false);
                              void loadSocialDirectory(socialBrowseQuery(), socialPlatform());
                            },
                          })
                        }
                      />
                    </View>
                  </If>

                  {/* Direct Entry Banner when browsing Hacker News in Discover */}
                  <If when={socialPlatform() === "hn"}>
                    <View class="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-secondary px-4 py-2.5">
                      <Text class="flex-1 min-w-0 text-[12px] text-muted-foreground">
                        免订阅免登录 · 支持首页精选 / 升温榜 / 产品雷达 / AI 专题，默认自动抓原文正文并配对讨论速读与精选评论。
                      </Text>
                      <SipButton
                        size="xs"
                        variant="primary"
                        label="直接进入 HN 速读"
                        onPress={() =>
                          void selectChannel({
                            mode: "social",
                            platform: "hn",
                            label: "Hacker News 速读",
                          })
                        }
                      />
                    </View>
                  </If>

                  {/* Jike Connected Bar with One-Click Import */}
                  <If when={socialPlatform() === "jike" && jikeLiveAvailable()}>
                    <View
                      testID="discover-jike-connected-bar"
                      class="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-secondary px-4 py-2.5"
                    >
                      <Text class="flex-1 min-w-0 text-[12px] text-muted-foreground">
                        即刻已登录 · 支持按中文昵称全站搜索即友与圈子，也可批量导入关注列表。
                      </Text>
                      <SipButton
                        testID="discover-jike-import-btn"
                        size="xs"
                        variant="secondary"
                        label="导入我关注的即友与圈子"
                        onPress={() => jikeFollowsOpen.set(true)}
                      />
                    </View>
                  </If>

                  {/* Weibo Login Notice when browsing or searching Weibo without an active session */}
                  <If
                    when={
                      socialPlatform() !== "readwise_x" &&
                      !weiboLiveAvailable() &&
                      (socialPlatform() === "weibo" ||
                        (weiboAuthExpired() &&
                          socialPlatform() === "all" &&
                          socialBrowseQuery().trim() !== ""))
                    }
                  >
                    <View
                      testID="discover-weibo-login-banner"
                      class="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-secondary px-4 py-2.5"
                    >
                      <Text class="flex-1 min-w-0 text-[12px] text-muted-foreground">
                        {weiboAuthExpired()
                          ? "微博登录态已失效。重新登录微博后，可稳定直连博主长文、超话，并一键导入关注列表。"
                          : "微博基础主页免登录即可预览，登录微博后支持全文展开、超话订阅、全站搜索超话及一键导入关注列表。"}
                      </Text>
                      <SipButton
                        testID="discover-weibo-login-btn"
                        size="xs"
                        variant="primary"
                        label={weiboAuthExpired() ? "重新登录微博" : "登录微博"}
                        onPress={() =>
                          socialLoginPrompt.set({
                            platform: "weibo",
                            reason: "登录微博后，即可直连博主长文/超话并一键导入你的关注列表",
                            onSuccess: () => {
                              weiboLiveAvailable.set(true);
                              weiboAuthExpired.set(false);
                              void loadSocialDirectory(socialBrowseQuery(), socialPlatform());
                            },
                          })
                        }
                      />
                    </View>
                  </If>

                  {/* Weibo Connected Bar with One-Click Import */}
                  <If when={socialPlatform() === "weibo" && weiboLiveAvailable()}>
                    <View
                      testID="discover-weibo-connected-bar"
                      class="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-secondary px-4 py-2.5"
                    >
                      <Text class="flex-1 min-w-0 text-[12px] text-muted-foreground">
                        微博已登录 · 支持博主长文自动展开、超话订阅与全站搜索，也可批量导入关注列表。
                      </Text>
                      <SipButton
                        testID="discover-weibo-import-btn"
                        size="xs"
                        variant="secondary"
                        label="导入我关注的微博博主与超话"
                        onPress={() => weiboFollowsOpen.set(true)}
                      />
                    </View>
                  </If>

                  {/* Zhihu Login Notice when browsing or searching Zhihu without an active session */}
                  <If
                    when={
                      socialPlatform() !== "readwise_x" &&
                      (!zhihuLiveAvailable() || zhihuAuthExpired()) &&
                      (socialPlatform() === "zhihu" ||
                        (zhihuAuthExpired() &&
                          socialPlatform() === "all" &&
                          socialBrowseQuery().trim() !== ""))
                    }
                  >
                    <View
                      testID="discover-zhihu-login-banner"
                      class="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-secondary px-4 py-2.5"
                    >
                      <Text class="flex-1 min-w-0 text-[12px] text-muted-foreground">
                        {zhihuAuthExpired()
                          ? "知乎登录态已失效。重新扫码登录知乎后，可全站搜索答主/专栏并一键导入关注列表。"
                          : "登录知乎后可开启全站搜索答主与专栏、稳定直读回答/专栏/想法，并一键导入关注列表。"}
                      </Text>
                      <SipButton
                        testID="discover-zhihu-login-btn"
                        size="xs"
                        variant="primary"
                        label={zhihuAuthExpired() ? "重新登录知乎" : "登录知乎"}
                        onPress={() =>
                          socialLoginPrompt.set({
                            platform: "zhihu",
                            reason: "登录知乎后，即可全站搜索答主/专栏并一键导入你的关注列表",
                            onSuccess: () => {
                              zhihuLiveAvailable.set(true);
                              zhihuAuthExpired.set(false);
                              void loadSocialDirectory(socialBrowseQuery(), socialPlatform());
                            },
                          })
                        }
                      />
                    </View>
                  </If>

                  {/* Zhihu Connected Bar with One-Click Import */}
                  <If when={socialPlatform() === "zhihu" && zhihuLiveAvailable() && !zhihuAuthExpired()}>
                    <View
                      testID="discover-zhihu-connected-bar"
                      class="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-secondary px-4 py-2.5"
                    >
                      <Text class="flex-1 min-w-0 text-[12px] text-muted-foreground">
                        知乎已登录 · 支持订阅答主回答/文章/想法与专栏、全站搜索，也可批量导入关注列表。
                      </Text>
                      <SipButton
                        testID="discover-zhihu-import-btn"
                        size="xs"
                        variant="secondary"
                        label="导入我关注的知乎答主与专栏"
                        onPress={() => zhihuFollowsOpen.set(true)}
                      />
                    </View>
                  </If>

                  <If
                    when={socialPlatform() === "readwise_x"}
                    else={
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
                    }
                  >
                    <View class="flex-col gap-3">
                      <View class="flex-row flex-wrap items-center justify-between gap-2">
                        <View class="flex-row items-center gap-2">
                          <SipButton
                            testID="readwise-mode-threads"
                            size="xs"
                            variant={() => (readwiseMode() === "threads" ? "primary" : "secondary")}
                            label="长推榜 (Threads)"
                            onPress={() => {
                              readwiseMode.set("threads");
                              void loadReadwiseLeaderboard("threads", socialBrowseQuery(), readwiseLimit());
                            }}
                          />
                          <SipButton
                            testID="readwise-mode-tweets"
                            size="xs"
                            variant={() => (readwiseMode() === "tweets" ? "primary" : "secondary")}
                            label="单推榜 (Tweets)"
                            onPress={() => {
                              readwiseMode.set("tweets");
                              void loadReadwiseLeaderboard("tweets", socialBrowseQuery(), readwiseLimit());
                            }}
                          />
                        </View>
                        <Text class="text-[11.5px] text-muted-foreground">
                          {`共 ${readwiseTotal()} 位高被引 X 创作者 · 支持点击预览与订阅`}
                        </Text>
                      </View>
                      <View class="flex-col gap-2.5">
                        <Each of={chunkRows(readwiseItems(), 2)}>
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
                      <If when={readwiseItems().length < readwiseTotal()}>
                        <View class="items-center pt-1">
                          <SipButton
                            size="sm"
                            variant="secondary"
                            loading={readwiseLoading}
                            label={`展开更多（已显 ${readwiseItems().length} / ${readwiseTotal()}）`}
                            onPress={() => {
                              const next = readwiseLimit() + 60;
                              readwiseLimit.set(next);
                              void loadReadwiseLeaderboard(readwiseMode(), socialBrowseQuery(), next);
                            }}
                          />
                        </View>
                      </If>
                    </View>
                  </If>
                </View>
              </If>

              {/* ── TAB 3: 乔木精选全部栏目 ──────────────────────────────────────── */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "qiaomu"}>
                <View class="flex-col gap-4">
                  <View class="flex-row flex-wrap items-center justify-between gap-2.5">
                    <View class="flex-row flex-wrap items-center gap-2">
                      <Each of={[...QIAOMU_DIVIDERS]}>
                        {(div) => {
                          const on = () => qiaomuDivider() === div();
                          const divList = () =>
                            div() === "全部"
                              ? qiaomuSources()
                              : qiaomuSources().filter((s) => s.divider === div());
                          const subLen = () => divList().filter((s) => s.subscribed !== false).length;
                          return (
                            <View
                              onPress={() => qiaomuDivider.set(div())}
                              role="button"
                              style={{ cursor: "pointer" }}
                              class={
                                on()
                                  ? "rounded-full border border-transparent bg-primary px-3 py-1 items-center justify-center"
                                  : "rounded-full border border-border bg-card px-3 py-1 hover:bg-accent items-center justify-center"
                              }
                            >
                              <Text
                                class={
                                  on()
                                    ? "text-[12px] font-medium text-primary-foreground"
                                    : "text-[12px] text-muted-foreground"
                                }
                              >
                                {divList().length > 0
                                  ? `${div()} (${subLen()}/${divList().length})`
                                  : div()}
                              </Text>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                    <View style={{ width: 240 }}>
                      <Input
                        testID="discover-qiaomu-filter-input"
                        value={qiaomuLocalQuery()}
                        placeholder="筛选名称，例如 36氪、晚点…"
                        onChange={(e) => qiaomuLocalQuery.set(e.value)}
                        class="w-full rounded-lg border border-border bg-card px-2.5 py-1.5 text-[12px] text-foreground"
                      />
                    </View>
                  </View>
                  <View class="flex-col gap-2.5">
                    <Each of={chunkRows(filteredQiaomuBrowse(), 2)}>
                      {(row) => (
                        <View class="flex-row gap-3">
                          <Each of={row()}>
                            {(src) => <QiaomuSourceCard src={src()} />}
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
                <View testID="discover-blogs-tab" class="flex-col gap-2.5">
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
                        <Text class="text-[12.5px] text-muted-foreground">
                          暂无个人 RSS 订阅，可在精选推荐中浏览添加。
                        </Text>
                      }
                    >
                      <Each of={personalFeeds()}>
                        {(feed) => (
                          <View class="flex-row items-center justify-between rounded-xl border border-border bg-card px-4 py-2.5 gap-3">
                            <View
                              onPress={() =>
                                void selectChannel({
                                  mode: feed().feedKind === "social" ? "social" : "personal",
                                  feedId: feed().id,
                                  label: feed().title,
                                })
                              }
                              role="button"
                              style={{ cursor: "pointer" }}
                              class="flex-1 flex-col gap-0.5 overflow-hidden active:opacity-75"
                            >
                              <Text class="line-clamp-1 text-[13.5px] font-medium text-foreground">
                                {feed().title}
                              </Text>
                              <Text class="line-clamp-1 text-[11px] text-muted-foreground">
                                {feed().url}
                              </Text>
                            </View>
                            <View
                              onPress={() => void deletePersonalFeedById(feed().id)}
                              role="button"
                              style={{ cursor: "pointer" }}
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
                        <View class="flex-row items-center justify-between rounded-xl border border-border bg-card px-4 py-2.5 gap-3">
                          <View
                            onPress={() =>
                              void selectChannel({
                                mode: "media",
                                showId: show().id,
                                label: show().title,
                              })
                            }
                            role="button"
                            style={{ cursor: "pointer" }}
                            class="flex-1 flex-col gap-0.5 overflow-hidden active:opacity-75"
                          >
                            <Text class="line-clamp-1 text-[13.5px] font-medium text-foreground">
                              {show().title}
                            </Text>
                            <Text class="line-clamp-1 text-[11px] text-muted-foreground">
                              {show().feedUrl}
                            </Text>
                          </View>
                          <View
                            onPress={() => void deleteMediaShowById(show().id)}
                            role="button"
                            style={{ cursor: "pointer" }}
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
          <JikeFollowsDialog
            open={jikeFollowsOpen}
            onClose={() => jikeFollowsOpen.set(false)}
            onPreview={(p) => {
              jikeFollowsOpen.set(false);
              previewTarget.set({
                kind: "social",
                input: p.inputUrl,
                title: p.name,
                platform: p.platform,
                handle: p.handle,
                avatar: p.avatar,
                bio: p.bio,
              });
            }}
            onImported={() => {
              void loadSocialDirectory(socialBrowseQuery(), socialPlatform());
            }}
          />
          <ZhihuFollowsDialog
            open={zhihuFollowsOpen}
            onClose={() => zhihuFollowsOpen.set(false)}
            onPreview={(p) => {
              zhihuFollowsOpen.set(false);
              previewTarget.set({
                kind: "social",
                input: p.inputUrl,
                title: p.name,
                platform: p.platform,
                handle: p.handle,
                avatar: p.avatar,
                bio: p.bio,
              });
            }}
            onImported={() => {
              void loadSocialDirectory(socialBrowseQuery(), socialPlatform());
            }}
          />
          <WeiboFollowsDialog
            open={weiboFollowsOpen}
            onClose={() => weiboFollowsOpen.set(false)}
            onPreview={(p) => {
              weiboFollowsOpen.set(false);
              previewTarget.set({
                kind: "social",
                input: p.inputUrl,
                title: p.name,
                platform: p.platform,
                handle: p.handle,
                avatar: p.avatar,
                bio: p.bio,
              });
            }}
            onImported={() => {
              void loadSocialDirectory(socialBrowseQuery(), socialPlatform());
            }}
          />
        </View>
      }
    >
      {(target) => (
        <PreviewDrawer
          target={target}
          backLabel={() =>
            activeTab() === "social" && socialPlatform() === "readwise_x"
              ? "返回 Readwise 热藏榜"
              : activeTab() === "social"
                ? "返回动态与社交"
                : activeTab() === "media"
                  ? "返回视频与播客"
                  : activeTab() === "qiaomu"
                    ? "返回乔木精选"
                    : activeTab() === "wechat"
                      ? "返回公众号"
                      : activeTab() === "blogs"
                        ? "返回精选博客"
                        : activeTab() === "books"
                          ? "返回发现好书"
                          : "返回探索发现"
          }
          onOpenContent={() => {
            if (previewSession()) {
              pendingDiscoverReturn.set({
                tab: activeTab(),
                socialPlatform: socialPlatform(),
                readwiseMode: readwiseMode(),
                readwiseLimit: readwiseLimit(),
                socialBrowseQuery: socialBrowseQuery(),
              });
            }
          }}
          onBack={() => previewTarget.set(null)}
        />
      )}
    </If>
  );
}
