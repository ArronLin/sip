/**
 * [INPUT]: 使用指南通过 activeChannel.tab 直达博客、音视频与图书。本地音视频导入提示从 Finder 复制路径。显示任务操作。recognition 选择本机模型。SIP_ACCENT 提供品牌橙。depends on nsh primitives, Input from "nsh/base", sipApi, appStore, DiscoverPrimitives, DiscoverSocialTab, DiscoverManageTab, WechatCatalogPanel, DiscoverBooksPanel, VideoPlatformHub, PreviewDrawer, JikeFollowsDialog, Icons, format utilities
 * [OUTPUT]: exports DiscoverView clean bookstore-style scrollable discovery workspace with unified editorial cards, compact top bar, in-place preview browsing, live search, and 8 harmonized discovery tabs
 * [POS]: Full-width Studio view inside SipShell reachable from Sidebar「探索发现」、专栏管理或「+」icon
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cleanup, Clipboard, computed, effect, Image, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  activeChannel,
  activeTasks,
  mediaShows,
  notify,
  obsidianSources,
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
  subscribeSmart,
  tryPromptSocialLogin,
  unifiedSettings,
  updateQiaomuSourceMeta,
} from "../store/appStore";
import { recognition } from "../store/transcription";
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
import { SIP_ACCENT, SIP_LAYOUT } from "../utils/tokens";
import { DiscoverBooksPanel } from "./DiscoverBooksPanel";
import { DiscoverManageTab } from "./DiscoverManageTab";
import {
  chunkRows,
  cleanTemplateDescription,
  DiscoverFilterInput,
  DiscoverSectionHeader,
  DiscoverSourceCard,
} from "./DiscoverPrimitives";
import { DiscoverSocialTab } from "./DiscoverSocialTab";
import {
  ArrowLeft,
  Check,
  Download,
  FileAudio,
  Globe,
  Headphones,
  Ico,
  Link2,
  Mail,
  MessageCircle,
  PanelLeftOpen,
  Plus,
  Search,
  Tv,
  Upload,
  X,
} from "./Icons";
import { JikeFollowsDialog, WeiboFollowsDialog, ZhihuFollowsDialog } from "./JikeFollowsDialog";
import { PreviewDrawer } from "./PreviewDrawer";
import { showFolderDialog } from "./SettingsObsidianPanel";
import { SipButton } from "./SipButton";
import { SipTooltip } from "./SipTooltip";
import { TranscriptionProgress } from "./TranscriptionControls";
import { VideoPlatformHub } from "./VideoPlatformHub";
import { WechatCatalogPanel } from "./WechatCatalogPanel";

type DiscoverTab = "overview" | "books" | "media" | "social" | "qiaomu" | "wechat" | "blogs" | "manage";
const QIAOMU_DIVIDERS = ["全部", "微信公众号", "播客", "Newsletter", "博客与资讯"] as const;
const MEDIA_TOPICS = ["全部", "AI", "科技", "商业", "人物", "中文"] as const;

function normUrl(u: string): string {
  return u.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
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

const localJob = signal("");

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
  const wechatDajialaConfigured = signal(false);
  const blogItems = signal<DiscoveryItem[]>([]);
  const blogTotal = signal(0);
  const blogQuery = signal("");
  const blogLimit = signal(80);
  const blogLoading = signal(false);
  const catalogLoaded = signal(false);

  // Filters & bottom import drawers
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
  let blogTimer: ReturnType<typeof setTimeout> | null = null;
  let searchSeq = 0;
  let blogSeq = 0;

  async function loadBlogs(q: string, limit: number) {
    const seq = ++blogSeq;
    blogLoading.set(true);
    try {
      const bRes = await sipApi.queryDiscovery("blogs", q.trim(), limit);
      if (seq === blogSeq) {
        blogItems.set(bRes.items);
        if (!q.trim()) blogTotal.set(bRes.total);
      }
    } catch {
      // ignore transient errors
    } finally {
      if (seq === blogSeq) blogLoading.set(false);
    }
  }

  async function loadInitialCatalogs() {
    if (catalogLoaded()) return;
    catalogLoaded.set(true);
    try {
      const [mRes, fRes, wRes, bRes] = await Promise.all([
        sipApi.queryDiscovery("media", "", 80),
        sipApi.queryDiscovery("featured", "", 40),
        sipApi.queryDiscovery("wechat", "", 400),
        sipApi.queryDiscovery("blogs", "", 80),
      ]);
      void sipApi
        .getSocialConfig()
        .then((c) => wechatDajialaConfigured.set(Boolean(c.wechatDajialaConfigured)))
        .catch(() => {});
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
            isDefaultThreads,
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
        if (typeof res.xLiveAvailable === "boolean") xLiveAvailable.set(res.xLiveAvailable);
        if (typeof res.jikeLiveAvailable === "boolean") jikeLiveAvailable.set(res.jikeLiveAvailable);
        if (typeof res.jikeAuthExpired === "boolean") jikeAuthExpired.set(res.jikeAuthExpired);
        if (typeof res.weiboLiveAvailable === "boolean") weiboLiveAvailable.set(res.weiboLiveAvailable);
        if (typeof res.weiboAuthExpired === "boolean") weiboAuthExpired.set(res.weiboAuthExpired);
        if (typeof res.zhihuLiveAvailable === "boolean") zhihuLiveAvailable.set(res.zhihuLiveAvailable);
        if (typeof res.zhihuAuthExpired === "boolean") zhihuAuthExpired.set(res.zhihuAuthExpired);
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
    seedOverview = false,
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
    if (blogTimer) clearTimeout(blogTimer);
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
          `${s.name} ${s.originalName ?? ""} ${s.divider} ${s.category}`.toLowerCase().includes(q),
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
    retried = false,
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
      previewTarget.set({ kind: "social", input, title: clean });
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
      const { engine, model, language, installed } = recognition(unifiedSettings(), "local");
      if (!installed) {
        notify("请先在「设置 → 语音识别模型」下载本机模型");
        return;
      }
      const { taskId } = await sipApi.startLocalTranscribe({ filePath, engine, model, language });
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

  function QiaomuSourceCard(p: { src: QiaomuSource }) {
    const isSub = () => p.src.subscribed !== false;
    const key = () => `qm:${p.src.id}`;
    const isBusy = () => busyKey() === key();
    return (
      <DiscoverSourceCard
        title={p.src.name}
        badge={p.src.divider}
        summary={p.src.category && p.src.category !== p.src.divider ? p.src.category : undefined}
        icon={dividerIcon(p.src.divider)}
        monogramTone="accent"
        subscribed={isSub}
        busy={isBusy}
        subTestID={`discover-qiaomu-sub-${p.src.id}`}
        onPreview={() =>
          previewTarget.set({
            kind: "qiaomu",
            sourceId: p.src.id,
            title: p.src.name,
            divider: p.src.divider,
            siteUrl: p.src.siteUrl,
          })
        }
        onSubscribe={() => {
          if (isBusy()) return;
          busyKey.set(key());
          void updateQiaomuSourceMeta(p.src.id, { subscribed: !isSub() }).finally(() => {
            if (busyKey() === key()) busyKey.set(null);
          });
        }}
      />
    );
  }

  function RssRowCard(props: { item: DiscoveryItem; tone?: "auto" | "wechat" }) {
    const done = () => isRssSubscribed(props.item.url);
    const busy = () => busyKey() === props.item.url;
    const cleaned = cleanTemplateDescription(props.item.description, props.item.subtitle);
    const openPreview = () =>
      previewTarget.set({
        kind: "rss",
        url: props.item.url,
        title: props.item.name,
        subtitle: props.item.subtitle,
        description: props.item.description,
      });

    return (
      <DiscoverSourceCard
        title={props.item.name}
        badge={cleaned.badge}
        summary={cleaned.summary || undefined}
        monogramTone={props.tone ?? "auto"}
        subscribed={done}
        busy={busy}
        onPreview={openPreview}
        onSubscribe={() =>
          void handleQuickSubscribe(props.item.url, "rss", props.item.name, props.item.subtitle)
        }
        onOpenSubscribed={() => {
          const feed = personalFeeds().find((f) => normUrl(f.url) === normUrl(props.item.url));
          if (feed) {
            void selectChannel({
              mode: feed.feedKind === "social" ? "social" : "personal",
              feedId: feed.id,
              label: feed.title,
            });
          }
        }}
      />
    );
  }

  function SocialPersonCard(props: { p: SocialSearchPerson }) {
    const done = () => isRssSubscribed(props.p.inputUrl);
    const busy = () => busyKey() === props.p.inputUrl;
    const badge = () => platformBadgeMeta(props.p.platform);
    const metaText = [props.p.handle, props.p.followers].filter(Boolean).join(" · ");

    return (
      <DiscoverSourceCard
        title={props.p.name}
        badge={badge().label}
        badgePillClass={badge().pillClass}
        badgeTextClass={badge().textClass}
        meta={metaText || undefined}
        summary={props.p.bio || undefined}
        avatar={props.p.avatar}
        avatarRounded="full"
        monogramTone="accent"
        subscribed={done}
        busy={busy}
        onPreview={() =>
          previewTarget.set({
            kind: "social",
            input: props.p.inputUrl,
            title: props.p.name,
            platform: props.p.platform,
            handle: props.p.handle,
            avatar: props.p.avatar,
            bio: props.p.bio,
          })
        }
        onSubscribe={() => void handleQuickSubscribe(props.p.inputUrl, "social", props.p.name)}
        onOpenSubscribed={() => {
          const feed = personalFeeds().find((f) => normUrl(f.url) === normUrl(props.p.inputUrl));
          if (feed) void selectChannel({ mode: "social", feedId: feed.id, label: feed.title });
        }}
      />
    );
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
        <View
          class="relative w-full rounded-xl overflow-hidden border border-border bg-muted"
          style={{ height: 176 }}
        >
          <View
            onPress={openPreview}
            role="button"
            style={{ cursor: "pointer" }}
            class="w-full h-full items-center justify-center active:opacity-85"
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
                style={{ backgroundColor: "rgba(24, 23, 21, 0.84)", cursor: "pointer" }}
                class="absolute bottom-2 right-2 w-7 h-7 rounded-full items-center justify-center hover:opacity-90 active:opacity-75"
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
              class="absolute bottom-2 right-2 w-7 h-7 rounded-full items-center justify-center hover:opacity-90 active:opacity-75"
            >
              <Ico icon={Check} size={13} class="text-white" />
            </View>
          </If>
        </View>

        <View
          onPress={openPreview}
          role="button"
          style={{ cursor: "pointer" }}
          class="flex-col gap-0.5 px-0.5 active:opacity-75"
        >
          <Text class="line-clamp-1 text-[13.5px] font-semibold text-foreground">
            {busy() ? `${props.title}（订阅中…）` : props.title}
          </Text>
          <If when={props.subtitle}>
            <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">{props.subtitle}</Text>
          </If>
          <If when={props.intro}>
            <Text class="line-clamp-2 text-[12px] leading-[17.5px] text-muted-foreground pt-0.5">
              {props.intro}
            </Text>
          </If>
        </View>
      </View>
    );
  }

  /** Clean Horizontal Row for Live Media Search Results */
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
        <View
          onPress={openPreview}
          role="button"
          style={{ cursor: "pointer" }}
          class="flex-row items-center gap-3 flex-1 min-w-0 overflow-hidden active:opacity-75"
        >
          <If
            when={props.r.cover}
            else={
              <View class="w-11 h-11 rounded-lg bg-muted items-center justify-center border border-border">
                <Ico
                  icon={props.r.isVideo ? Tv : Headphones}
                  size={17}
                  class="text-muted-foreground"
                />
              </View>
            }
          >
            {(img) => (
              <Image
                src={img()}
                class="rounded-lg border border-border/60 bg-muted object-cover"
                style={{ width: 44, height: 44, flexShrink: 0 }}
              />
            )}
          </If>

          <View class="flex-1 min-w-0 flex-col gap-0.5 overflow-hidden">
            <View class="flex-row items-center gap-1.5 min-w-0">
              <Text class="line-clamp-1 text-[13.5px] font-semibold text-foreground shrink">
                {props.r.title}
              </Text>
              <View class="rounded-md bg-muted px-1.5 py-0.5" style={{ flexShrink: 0 }}>
                <Text class="text-[10px] text-muted-foreground">
                  {props.r.isVideo ? "视频" : "播客"}
                </Text>
              </View>
            </View>
            <Text class="line-clamp-1 text-[12px] text-muted-foreground">
              {props.r.episodes
                ? `${props.r.author || "播客"} · ${props.r.episodes} 期`
                : props.r.author || (props.r.isVideo ? "YouTube 频道" : "播客")}
            </Text>
          </View>
        </View>

        <View style={{ flexShrink: 0 }}>
          <If
            when={done()}
            else={
              <SipButton
                size="xs"
                variant="primary"
                icon={Plus}
                minWidth={60}
                label="订阅"
                loadingLabel="订阅中…"
                loading={busy}
                onPress={() => void handleQuickSubscribe(props.r.feedUrl, "media", props.r.title)}
              />
            }
          >
            <SipButton
              size="xs"
              variant="success"
              icon={Check}
              minWidth={66}
              label="已订阅"
              onPress={() => {
                const sub = mediaShows().find((s) => normUrl(s.feedUrl) === normUrl(props.r.feedUrl));
                if (sub) void selectChannel({ mode: "media", showId: sub.id, label: sub.title });
              }}
            />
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
        style={{ cursor: "pointer" }}
        class={
          active()
            ? "rounded-full border border-transparent bg-primary px-3.5 py-1.5 items-center justify-center"
            : "rounded-full border border-transparent bg-muted hover:bg-accent px-3.5 py-1.5 items-center justify-center active:opacity-75"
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
          <Scroll class="flex-1" contentClass="px-10 pb-16 items-center">
            {/* Invisible macOS Titlebar Drag Strip */}
            <View desktop={{ windowDrag: true }} class="w-full" style={{ height: 32 }} />

            <View class="w-full flex-col gap-6" style={{ maxWidth: 960 }}>
              {/* Unified Minimal Header + Global Search + Tab Strip */}
              <View class="flex-col gap-3.5 pb-4 border-b border-border">
                <View class="flex-row items-center justify-between gap-2">
                  <View class="flex-row items-center gap-2.5">
                    <If when={!sidebarVisible()}>
                      <View
                        onPress={() => sidebarVisible.set(true)}
                        role="button"
                        accessibilityLabel="展开边栏"
                        tooltip={<SipTooltip label="展开边栏" />}
                        style={{
                          cursor: "pointer",
                          height: SIP_LAYOUT.TOOLBAR_BTN_H,
                          width: SIP_LAYOUT.TOOLBAR_BTN_H,
                        }}
                        class="items-center justify-center rounded-md border border-border bg-card hover:bg-accent active:opacity-75"
                      >
                        <Ico icon={PanelLeftOpen} size={15} class="text-muted-foreground" />
                      </View>
                    </If>
                    <Text class="text-[24px] font-semibold tracking-tight text-foreground">探索发现</Text>
                    <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() !== "overview"}>
                      <View
                        testID="discover-back-overview-btn"
                        onPress={() => activeTab.set("overview")}
                        role="button"
                        style={{ cursor: "pointer" }}
                        class="flex-row items-center gap-1 rounded-full bg-muted px-2.5 py-1 hover:bg-accent active:opacity-75"
                      >
                        <Ico icon={ArrowLeft} size={12} class="text-muted-foreground" />
                        <Text class="text-[11.5px] text-muted-foreground">精选推荐</Text>
                      </View>
                    </If>
                  </View>
                  <SipButton
                    testID="discover-folder"
                    label="添加本地文件夹"
                    icon={Plus}
                    variant="secondary"
                    size="sm"
                    onPress={() => showFolderDialog()}
                  />
                </View>

                <View class="flex-row items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2">
                  <Ico
                    icon={isPastedLink() ? Link2 : Search}
                    size={15}
                    class={isPastedLink() ? SIP_ACCENT.text : "text-muted-foreground"}
                  />
                  <View class="flex-1 min-w-0">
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
                        if (isPastedLink()) handleLinkPreview();
                        else void runUnifiedSearch(query());
                      }}
                      class="w-full text-[13.5px] text-foreground"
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
                    <SipButton
                      size="xs"
                      variant="primary"
                      label="搜索"
                      loadingLabel="搜索中…"
                      loading={searching}
                      onPress={() => void runUnifiedSearch(query())}
                    />
                  </If>

                  <If when={isPastedLink()}>
                    <View class="flex-row items-center gap-1.5">
                      <If when={classifyClipboardUrl(trimmedQuery())?.kind === "single_post"}>
                        <SipButton
                          testID="discover-link-clip-btn"
                          size="xs"
                          variant="accent"
                          label="精读此条"
                          onPress={() => {
                            const url = trimmedQuery();
                            query.set("");
                            void openSingleUrlInReader(url);
                          }}
                        />
                      </If>
                      <SipButton
                        testID="discover-link-preview-btn"
                        size="xs"
                        variant="secondary"
                        label="预览"
                        onPress={handleLinkPreview}
                      />
                      <SipButton
                        testID="discover-link-subscribe-btn"
                        size="xs"
                        variant="primary"
                        label="订阅"
                        loadingLabel="订阅中…"
                        loading={linkBusy}
                        onPress={() => void handleLinkDirectSubscribe()}
                      />
                    </View>
                  </If>
                </View>

                <If when={trimmedQuery() === "" || isPastedLink()}>
                  <View class="flex-row flex-wrap items-center gap-2">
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
                      <Text class="text-[14px] font-semibold text-foreground">
                        {searching()
                          ? `正在搜索「${trimmedQuery()}」…`
                          : `视频与播客（${mediaSearchResults().length}）`}
                      </Text>
                      <If when={mediaSearchWarning()}>
                        <Text class="text-[11.5px] text-rose-600 dark:text-rose-400">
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
                      <DiscoverSectionHeader title={`乔木精选栏目（${matchingQiaomuSources().length}）`} />
                      <View class="flex-col gap-2.5">
                        <Each of={chunkRows(matchingQiaomuSources(), 2)}>
                          {(row) => (
                            <View class="flex-row gap-3">
                              <Each of={row()}>{(src) => <QiaomuSourceCard src={src()} />}</Each>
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
                      <DiscoverSectionHeader title={`社交创作者与圈子（${socialSearchResults().length}）`} />
                      <View class="flex-col gap-2.5">
                        <Each of={chunkRows(socialSearchResults(), 2)}>
                          {(row) => (
                            <View class="flex-row gap-3">
                              <Each of={row()}>{(p) => <SocialPersonCard p={p()} />}</Each>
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
                      <DiscoverSectionHeader title={`RSS 与独立博客（${rssSearchResults().length}）`} />
                      <View class="flex-col gap-2.5">
                        <Each of={chunkRows(rssSearchResults(), 2)}>
                          {(row) => (
                            <View class="flex-row gap-3">
                              <Each of={row()}>{(item) => <RssRowCard item={item()} />}</Each>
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

              {/* ── TAB: 发现图书 ──────────────────────────────────────────────── */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "books"}>
                <DiscoverBooksPanel />
              </If>

              {/* ── TAB 1: 精选推荐 ────────────────────────────────────────────── */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "overview"}>
                <View class="flex-col gap-8">
                  {/* 乔木精选推荐栏目 (4 Equal Editorial Shelves) */}
                  <View class="flex-col gap-3">
                    <DiscoverSectionHeader
                      title="乔木精选推荐栏目"
                      actionLabel="查看全部 →"
                      onAction={() => activeTab.set("qiaomu")}
                    />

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
                              (s) => s.divider === col().div && s.subscribed !== false,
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
                              class="flex-1 min-w-0 rounded-xl border border-border bg-card p-3.5 flex-col gap-2.5 hover:bg-accent active:opacity-80"
                            >
                              <View class="flex-row items-center justify-between gap-2">
                                <View
                                  class="items-center justify-center rounded-lg bg-sip-dot/10"
                                  style={{ width: 28, height: 28 }}
                                >
                                  <Ico icon={dividerIcon(col().div)} size={14} class={SIP_ACCENT.text} />
                                </View>
                                <Text class="text-[11px] text-muted-foreground">
                                  {totalCount() > 0 ? `已订 ${subCount()}/${totalCount()}` : "目录"}
                                </Text>
                              </View>
                              <View class="flex-col gap-0.5">
                                <Text class="line-clamp-1 text-[14px] font-semibold text-foreground">
                                  {col().div}
                                </Text>
                                <Text class="line-clamp-1 text-[12px] text-muted-foreground">
                                  {col().desc}
                                </Text>
                              </View>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </View>

                  {/* 视频与播客精选 (4-Column Artwork Grid) */}
                  <View class="flex-col gap-3.5">
                    <DiscoverSectionHeader
                      title="视频与播客精选"
                      actionLabel={`全部 ${mediaPicks().length} 档 →`}
                      onAction={() => activeTab.set("media")}
                    />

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
                      <DiscoverSectionHeader
                        title="X 高被引创作者（Readwise 热藏榜）"
                        subtitle="来自 Readwise 全球读者高频收藏与引用的 X 长推 / 单推榜单"
                        actionTestID="discover-open-readwise-btn"
                        actionAccent
                        actionLabel={`浏览完整榜单${readwiseCatalogTotal() > 0 ? ` (${readwiseCatalogTotal()})` : ""} →`}
                        onAction={() => {
                          socialPlatform.set("readwise_x");
                          activeTab.set("social");
                          void loadReadwiseLeaderboard(readwiseMode(), socialBrowseQuery(), readwiseLimit());
                        }}
                      />

                      <View class="flex-col gap-2.5">
                        <Each of={chunkRows(readwiseOverview(), 2)}>
                          {(row) => (
                            <View class="flex-row gap-3">
                              <Each of={row()}>{(p) => <SocialPersonCard p={p()} />}</Each>
                              <If when={row().length < 2}>
                                <View class="flex-1" />
                              </If>
                            </View>
                          )}
                        </Each>
                      </View>
                    </View>
                  </If>

                  {/* 中文精选博客 */}
                  <View class="flex-col gap-3">
                    <DiscoverSectionHeader
                      title="中文精选博客"
                      actionLabel={`全部 ${blogTotal() || 1342} 博客 →`}
                      onAction={() => activeTab.set("blogs")}
                    />

                    <View class="flex-col gap-2.5">
                      <Each of={chunkRows(featuredRss().slice(0, 6), 2)}>
                        {(row) => (
                          <View class="flex-row gap-3">
                            <Each of={row()}>{(item) => <RssRowCard item={item()} />}</Each>
                            <If when={row().length < 2}>
                              <View class="flex-1" />
                            </If>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>

                  {/* Quiet Footer Utilities (Local Media / OPML) */}
                  <If when={activeTasks().find((t) => t.id === localJob() && !t.done)}>
                    {(task) => <TranscriptionProgress task={task} />}
                  </If>
                  <View class="pt-4 border-t border-border flex-col gap-3">
                    <View class="flex-row flex-wrap items-center gap-2">
                      <SipButton
                        size="xs"
                        variant={localFileOpen() ? "secondary" : "ghost"}
                        icon={FileAudio}
                        label="导入本地音视频"
                        onPress={() => {
                          localFileOpen.update((v) => !v);
                          opmlOpen.set(false);
                        }}
                      />
                      <SipButton
                        size="xs"
                        variant={opmlOpen() ? "secondary" : "ghost"}
                        icon={Upload}
                        label="批量导入或导出 OPML"
                        onPress={() => {
                          opmlOpen.update((v) => !v);
                          localFileOpen.set(false);
                        }}
                      />
                    </View>

                    <If when={localFileOpen()}>
                      <View class="rounded-xl border border-border bg-sidebar p-3 flex-row items-center gap-2">
                        <View class="flex-1 rounded-lg border border-border bg-card px-3 py-1.5">
                          <Input
                            value={localFilePath()}
                            placeholder="粘贴音视频文件路径（可从 Finder 复制路径）"
                            onChange={(e) => localFilePath.set(e.value)}
                            onSubmit={() => void handleStartLocalFile()}
                            class="w-full text-[12.5px] text-foreground"
                          />
                        </View>
                        <SipButton
                          size="sm"
                          variant="primary"
                          label="导入并生成字幕"
                          loadingLabel="启动中…"
                          loading={localBusy}
                          onPress={() => void handleStartLocalFile()}
                        />
                      </View>
                    </If>

                    <If when={opmlOpen()}>
                      <View class="rounded-xl border border-border bg-sidebar p-3 flex-col gap-2">
                        <View class="flex-row items-center justify-between gap-2">
                          <Text class="text-[12px] text-muted-foreground">
                            粘贴标准 OPML XML 批量导入，或一键复制当前个人订阅备份
                          </Text>
                          <SipButton
                            size="xs"
                            variant="secondary"
                            icon={Download}
                            label="复制备份"
                            onPress={() => void handleExportOpml()}
                          />
                        </View>
                        <View class="flex-row items-center gap-2">
                          <View class="flex-1 rounded-lg border border-border bg-card px-3 py-1.5">
                            <Input
                              value={opmlText()}
                              placeholder="粘贴订阅备份内容…"
                              onChange={(e) => opmlText.set(e.value)}
                              class="w-full text-[12px] text-foreground"
                            />
                          </View>
                          <SipButton
                            size="sm"
                            variant="primary"
                            label="确认导入"
                            loadingLabel="导入中…"
                            loading={opmlBusy}
                            onPress={() => void handleImportOpml()}
                          />
                        </View>
                      </View>
                    </If>
                  </View>
                </View>
              </If>

              {/* ── TAB 2: 视频与播客 ──────────────────────────────────────────── */}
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
                  <View class="flex-col gap-3.5">
                    <View class="flex-row flex-wrap items-center justify-between gap-2">
                      <View class="flex-row flex-wrap items-center gap-1.5">
                        <Each of={[...MEDIA_TOPICS]}>
                          {(topic) => {
                            const on = () => mediaTopic() === topic();
                            return (
                              <View
                                onPress={() => mediaTopic.set(topic())}
                                role="button"
                                style={{ cursor: "pointer" }}
                                class={
                                  on()
                                    ? "rounded-full border border-transparent bg-primary px-3 py-1 items-center justify-center"
                                    : "rounded-full border border-border bg-card px-3 py-1 hover:bg-accent items-center justify-center active:opacity-75"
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
                      <Text class="text-[11.5px] text-muted-foreground">
                        {`${filteredMediaPicks().length} 档精选节目`}
                      </Text>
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
                </View>
              </If>

              {/* ── TAB 3: 社交动态 ────────────────────────────────────────────── */}
              <If
                when={
                  (trimmedQuery() === "" || isPastedLink()) &&
                  activeTab() === "social" &&
                  sipSettings().showSocial !== false
                }
              >
                <DiscoverSocialTab
                  socialBrowseQuery={socialBrowseQuery}
                  setSocialBrowseQuery={(q) => socialBrowseQuery.set(q)}
                  socialPlatform={socialPlatform}
                  setSocialPlatform={(p) => socialPlatform.set(p)}
                  morePlatformsOpen={morePlatformsOpen}
                  toggleMorePlatforms={() => morePlatformsOpen.update((v) => !v)}
                  socialBrowseItems={socialBrowseItems}
                  socialBrowseLoading={socialBrowseLoading}
                  xLiveAvailable={xLiveAvailable}
                  jikeLiveAvailable={jikeLiveAvailable}
                  setJikeLiveAvailable={(v) => jikeLiveAvailable.set(v)}
                  jikeAuthExpired={jikeAuthExpired}
                  setJikeAuthExpired={(v) => jikeAuthExpired.set(v)}
                  onOpenJikeFollows={() => jikeFollowsOpen.set(true)}
                  weiboLiveAvailable={weiboLiveAvailable}
                  setWeiboLiveAvailable={(v) => weiboLiveAvailable.set(v)}
                  weiboAuthExpired={weiboAuthExpired}
                  setWeiboAuthExpired={(v) => weiboAuthExpired.set(v)}
                  onOpenWeiboFollows={() => weiboFollowsOpen.set(true)}
                  zhihuLiveAvailable={zhihuLiveAvailable}
                  setZhihuLiveAvailable={(v) => zhihuLiveAvailable.set(v)}
                  zhihuAuthExpired={zhihuAuthExpired}
                  setZhihuAuthExpired={(v) => zhihuAuthExpired.set(v)}
                  onOpenZhihuFollows={() => zhihuFollowsOpen.set(true)}
                  readwiseMode={readwiseMode}
                  setReadwiseMode={(m) => readwiseMode.set(m)}
                  readwiseItems={readwiseItems}
                  readwiseTotal={readwiseTotal}
                  readwiseLimit={readwiseLimit}
                  setReadwiseLimit={(n) => readwiseLimit.set(n)}
                  readwiseLoading={readwiseLoading}
                  onSearchDirectory={(q, plat) => void loadSocialDirectory(q, plat)}
                  onLoadReadwise={(mode, q, limit) => void loadReadwiseLeaderboard(mode, q, limit)}
                  renderPersonCard={(p) => <SocialPersonCard p={p} />}
                />
              </If>

              {/* ── TAB 4: 乔木精选全部栏目 ────────────────────────────────────── */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "qiaomu"}>
                <View class="flex-col gap-4">
                  <View class="flex-row flex-wrap items-center justify-between gap-2.5">
                    <View class="flex-row flex-wrap items-center gap-1.5">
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
                                  : "rounded-full border border-border bg-card px-3 py-1 hover:bg-accent items-center justify-center active:opacity-75"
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

                    <View class="flex-row items-center gap-2">
                      <DiscoverFilterInput
                        testID="discover-qiaomu-filter-input"
                        value={qiaomuLocalQuery}
                        onChange={(v) => qiaomuLocalQuery.set(v)}
                        placeholder="筛选名称，例如 36氪、晚点…"
                        width={230}
                      />
                      <If when={qiaomuDivider() !== "全部"}>
                        <SipButton
                          size="sm"
                          variant="secondary"
                          label={`进入「${qiaomuDivider()}」阅读流`}
                          onPress={() =>
                            void selectChannel({
                              mode: "qiaomu",
                              divider: qiaomuDivider(),
                              label: qiaomuDivider(),
                            })
                          }
                        />
                      </If>
                    </View>
                  </View>

                  <View class="flex-col gap-2.5">
                    <Each of={chunkRows(filteredQiaomuBrowse(), 2)}>
                      {(row) => (
                        <View class="flex-row gap-3">
                          <Each of={row()}>{(src) => <QiaomuSourceCard src={src()} />}</Each>
                          <If when={row().length < 2}>
                            <View class="flex-1" />
                          </If>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>
              </If>

              {/* ── TAB 5: 微信公众号 ──────────────────────────────────────────── */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "wechat"}>
                <WechatCatalogPanel
                  items={() => wechatRss()}
                  dajialaConfigured={() => wechatDajialaConfigured()}
                  renderFreeCard={(item) => <RssRowCard item={item} tone="wechat" />}
                />
              </If>

              {/* ── TAB 6: 独立博客目录 ────────────────────────────────────────── */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "blogs"}>
                <View testID="discover-blogs-tab" class="flex-col gap-4">
                  <View class="flex-row flex-wrap items-center justify-between gap-2.5">
                    <Text class="text-[12.5px] text-muted-foreground">
                      {blogQuery().trim()
                        ? `匹配到 ${blogItems().length} 个独立博客`
                        : `收录 ${blogTotal() || blogItems().length} 个中文独立博客，支持实时检索与一键试读`}
                    </Text>
                    <DiscoverFilterInput
                      testID="discover-blogs-filter-input"
                      value={blogQuery}
                      onChange={(v) => {
                        blogQuery.set(v);
                        blogLimit.set(80);
                        if (blogTimer) clearTimeout(blogTimer);
                        blogTimer = setTimeout(() => {
                          void loadBlogs(v, 80);
                        }, 220);
                      }}
                      onSubmit={() => void loadBlogs(blogQuery(), blogLimit())}
                      placeholder="筛选独立博客名称、作者或话题…"
                      width={280}
                    />
                  </View>

                  <If
                    when={blogItems().length > 0}
                    else={
                      <View class="rounded-xl border border-border bg-card px-5 py-8 items-center">
                        <Text class="text-[12.5px] text-muted-foreground">
                          {blogLoading()
                            ? "正在检索独立博客…"
                            : `未找到与「${blogQuery().trim()}」相关的独立博客`}
                        </Text>
                      </View>
                    }
                  >
                    <View class="flex-col gap-2.5">
                      <Each of={chunkRows(blogItems(), 2)}>
                        {(row) => (
                          <View class="flex-row gap-3">
                            <Each of={row()}>{(item) => <RssRowCard item={item()} />}</Each>
                            <If when={row().length < 2}>
                              <View class="flex-1" />
                            </If>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>

                  <If when={!blogQuery().trim() && blogItems().length < blogTotal()}>
                    <View class="items-center pt-1">
                      <SipButton
                        size="sm"
                        variant="secondary"
                        loading={blogLoading}
                        label={`加载更多博客（已显示 ${blogItems().length} / ${blogTotal()}）`}
                        onPress={() => {
                          const next = blogLimit() + 80;
                          blogLimit.set(next);
                          void loadBlogs("", next);
                        }}
                      />
                    </View>
                  </If>
                </View>
              </If>

              {/* ── TAB 7: 已订阅管理 ──────────────────────────────────────────── */}
              <If when={(trimmedQuery() === "" || isPastedLink()) && activeTab() === "manage"}>
                <DiscoverManageTab />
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
