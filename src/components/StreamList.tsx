/**
 * [INPUT]: study 保存待播队列。Popup 在根层显示菜单。SipTooltip 提供自定义图标悬停提示。SIP_ACCENT 提供品牌橙。PlatformIcon、SocialAvatar、extractArticleThumbnail、extractArticleMediaFlags 与 dedupeSocialSummary 渲染统一平台品牌图标、媒体微标、摘要去重与多级缩略图。depends on nsh primitives, Input from "nsh/base", appStore signals/actions, formatters, Lucide icons, SipEmptyState, SipSpinner
 * [OUTPUT]: 文章/动态/收藏/X书签与音视频节目列表统一采用原生虚拟 `<List>` 按视口绘制，滚到底部无感加载下一页（`loadOlderArticles` / `loadOlderEpisodes`），动态条目以矢量品牌图标、媒体微标、去重摘要、兼容紧凑/舒适模式的缩略图与轻文本附件呈现，仅在聚合「全部动态」顶栏轻量化展示发现博主按钮；Hacker News 频道展示点数/评论热度排序。exports StreamList quiet Readwise-style triage column with custom icon tooltips, self-evident view customization drawer, and conditional filter bar
 * [POS]: Middle column of SipShell providing calm scannable reading/listening triage with progressive disclosure
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {enqueue,upNext} from "../store/study";
import { Popup, popupAnchor } from "./Popup";
import { SIP_ACCENT } from "../utils/tokens";
import { cleanup, computed, effect, Image, List, openUrl, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Menu, type MenuItem } from "nsh/desktop";
import {
  activeChannel,
  articles,
  episodes,
  escapeDismissTick,
  feedbackStreamArticle,
  groupIndex,
  isEffectiveMediaView,
  isUnifiedStreamChannel,
  loadCurrentStream,
  loadOlderArticles,
  markCurrentAllRead,
  moreArticles,
  muteSourceForRecommendation,
  openArticle,
  openDiscoverPage,
  openEpisode, loadOlderEpisodes, moreEpisodes, pagingArticles, pagingEpisodes,
  openSettingsPage,
  queueArticleImpressions,
  rerankRecommendedStream,
  searchOpen,
  searchQuery,
  selectChannel,
  selectedArticleId,
  selectedEpisodeId,
  setStreamModality,
  setStreamSortMode,
  sidebarVisible,
  sipSettings,
  socialFeeds,
  socialPlatformFilter,
  streamError,
  streamFilter,
  streamLoading,
  streamModality,
  streamSortMode,
  streamWidth,
  subscribedShows,
  supportsRecommendedSort,
  translatedTitles,
  updateSipTypography,
} from "../store/appStore";
import type { StreamModality } from "../types";
import { formatDuration, formatRelativeTime, isEpisodeWatched } from "../utils/format";
import {
  dedupeSocialSummary,
  extractArticleMediaFlags,
  extractArticleThumbnail,
  extractSocialPlainText,
  parseSocialMeta,
  PLATFORM_ORDER,
  platformBadgeMeta,
  stripLegacyQuotedTail,
} from "../utils/socialMeta";
import { PlatformIcon } from "./PlatformIcon";
import { SocialAvatar } from "./SocialAvatar";
import { SipTooltip } from "./SipTooltip";
import { SIP_BACKDROP, SIP_LAYOUT } from "../utils/tokens";
import {
  Bookmark,
  Check,
  CheckCircle2,
  ChevronUp,
  Ellipsis,
  ExternalLink,
  Feather,
  FolderSync,
  Headphones,
  Highlighter,
  Ico,
  ImageIcon,
  Layers,
  Link2,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Search,
  Subtitles,
  Tv,
  X,
} from "./Icons";
import { SipListSkeleton, SipSpinner } from "./SipArt";
import { SipEmptyState } from "./SipEmptyState";
import { xBookmarkCount, xDeleteDialogTarget, xFolders } from "../store/xBookmarks";

export function StreamList() {
  const menuOpenAnchor = popupAnchor();
  const menuOpen = signal(false);
  const hnSort = signal<"default" | "points" | "comments">("default");
  let lastEscTick = escapeDismissTick();

  effect(() => {
    const t = escapeDismissTick();
    if (t !== lastEscTick) {
      lastEscTick = t;
      menuOpen.set(false);
    }
  });

  const isMedia = computed(() => isEffectiveMediaView());
  const isSocial = computed(() => {
    const ch = activeChannel();
    return ch.mode === "social" || (isUnifiedStreamChannel(ch) && streamModality() === "social");
  });
  const isSocialAggregate = computed(() => {
    const ch = activeChannel();
    return (
      (ch.mode === "social" && !ch.feedId && !ch.platform) ||
      (ch.mode === "all" && streamModality() === "social")
    );
  });
  const availableModalities = computed<{ id: StreamModality; label: string }[]>(() => {
    const ch = activeChannel();
    if (!isUnifiedStreamChannel(ch)) return [];
    const specific: { id: StreamModality; label: string }[] = [];
    if (ch.mode === "all") {
      specific.push({ id: "article", label: "文章" });
      if (sipSettings().showSocial !== false && socialFeeds().length > 0) {
        specific.push({ id: "social", label: "动态" });
      }
      if (subscribedShows().length > 0) {
        specific.push({ id: "media", label: "视听" });
      }
    } else if (ch.mode === "personal" && ch.groupName) {
      const m = groupIndex().get(ch.groupName);
      if (!m) return [];
      if (m.qiaomu.length + m.feeds.length + m.obsidian.length > 0) {
        specific.push({ id: "article", label: "文章" });
      }
      if (sipSettings().showSocial !== false && m.socials.length > 0) {
        specific.push({ id: "social", label: "动态" });
      }
      if (m.shows.length > 0) {
        specific.push({ id: "media", label: "视听" });
      }
    }
    if (specific.length < 2) return [];
    return [{ id: "all", label: "全部" }, ...specific];
  });
  const isCompact = computed(() => sipSettings().listDensity === "compact");

  const activeHnFeed = computed(() => {
    const ch = activeChannel();
    if (ch.mode !== "social") return null;
    if (ch.feedId) {
      const f = socialFeeds().find((p) => p.id === ch.feedId);
      if (f?.platform === "hn") return f;
    }
    if (ch.platform === "hn") return { id: undefined, url: "", title: ch.label };
    return null;
  });
  const isHnView = computed(
    () => Boolean(activeHnFeed()) || (isSocial() && socialPlatformFilter() === "hn")
  );

  let lastChannelKey = "";
  effect(() => {
    const ch = activeChannel();
    const key = `${ch.mode}:${"feedId" in ch ? ch.feedId ?? "" : ""}:${"platform" in ch ? ch.platform ?? "" : ""}`;
    if (key !== lastChannelKey) {
      lastChannelKey = key;
      hnSort.set("default");
    }
  });

  let streamSearchTimer: ReturnType<typeof setTimeout> | null = null;
  cleanup(() => {
    if (streamSearchTimer) {
      clearTimeout(streamSearchTimer);
      streamSearchTimer = null;
    }
  });

  const subscribedPlatforms = computed(() => {
    const present = new Set<string>();
    for (const f of socialFeeds()) {
      if (f.platform) present.add(f.platform.toLowerCase());
    }
    return PLATFORM_ORDER.filter((p) => present.has(p));
  });

  const platformUnreadMap = computed(() => {
    const map: Record<string, number> = {};
    for (const art of articles()) {
      if (art.isRead) continue;
      const p = parseSocialMeta(art.socialMetaJson)?.platform;
      if (p) map[p] = (map[p] ?? 0) + 1;
    }
    return map;
  });

  const visibleArticles = computed(() => {
    const list = articles();
    if (!isSocial()) return list;
    const ch = activeChannel();
    const channelPlat = ch.mode === "social" && !ch.feedId ? ch.platform : undefined;
    const pf = channelPlat || socialPlatformFilter();
    const originalOnly = Boolean(sipSettings().socialOriginalOnly);
    const filtered = list.filter((a) => {
      const m = parseSocialMeta(a.socialMetaJson);
      if (pf && pf !== "all" && m?.platform !== pf) return false;
      if (originalOnly && m?.isRepost) return false;
      return true;
    });
    if (isHnView() && hnSort() !== "default") {
      const sortBy = hnSort();
      return [...filtered].sort((a, b) => {
        const ma = parseSocialMeta(a.socialMetaJson);
        const mb = parseSocialMeta(b.socialMetaJson);
        if (sortBy === "points") return (mb?.likes ?? 0) - (ma?.likes ?? 0);
        return (mb?.replies ?? 0) - (ma?.replies ?? 0);
      });
    }
    return filtered;
  });

  const showFilterRow = computed(() => {
    if (searchOpen()) return false;
    const m = activeChannel().mode;
    return m !== "bookmarks";
  });

  const canRecommendSort = computed(
    () =>
      !isMedia() &&
      !isHnView() &&
      !searchOpen() &&
      !searchQuery().trim() &&
      supportsRecommendedSort(activeChannel())
  );

  const reranking = signal(false);

  function SortModeSegmented() {
    return (
      <View class="flex-row items-center gap-1">
        <View class="flex-row items-center rounded-md bg-muted/75 p-0.5 border border-border/60">
          <View
            testID="stream-sort-latest"
            role="button"
            style={{ cursor: "pointer" }}
            onPress={() => void setStreamSortMode("latest")}
            class={
              streamSortMode() === "latest"
                ? "rounded px-1.5 py-0.5 bg-card border border-border/80"
                : "rounded px-1.5 py-0.5 border border-transparent hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:opacity-75"
            }
          >
            <Text
              class={
                streamSortMode() === "latest"
                  ? "text-[10.5px] font-medium text-foreground"
                  : "text-[10.5px] text-muted-foreground"
              }
            >
              最新
            </Text>
          </View>
          <View
            testID="stream-sort-recommended"
            role="button"
            style={{ cursor: "pointer" }}
            onPress={() => void setStreamSortMode("recommended")}
            class={
              streamSortMode() === "recommended"
                ? "rounded px-1.5 py-0.5 bg-card border border-border/80"
                : "rounded px-1.5 py-0.5 border border-transparent hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:opacity-75"
            }
          >
            <Text
              class={
                streamSortMode() === "recommended"
                  ? "text-[10.5px] font-medium text-sip-accent"
                  : "text-[10.5px] text-muted-foreground"
              }
            >
              推荐
            </Text>
          </View>
        </View>
        <If when={streamSortMode() === "recommended"}>
          <View
            testID="stream-sort-rerank"
            role="button"
            tooltip={<SipTooltip label="换一批推荐（已曝光内容自动沉底）" placement="bottom" />}
            style={{ cursor: reranking() ? "default" : "pointer" }}
            onPress={() => {
              if (reranking()) return;
              reranking.set(true);
              void rerankRecommendedStream().finally(() => reranking.set(false));
            }}
            class={
              reranking()
                ? "rounded-md p-1 opacity-50"
                : "rounded-md p-1 hover:bg-accent active:opacity-75"
            }
          >
            <Ico icon={RefreshCw} size={11} class="text-muted-foreground" />
          </View>
        </If>
      </View>
    );
  }

  const unreadArticleCount = computed(
    () => articles().filter((a) => !a.isRead).length
  );

  const filteredEpisodes = computed(() => {
    const q = searchQuery().trim().toLowerCase();
    const f = streamFilter();
    return episodes().filter((ep) => {
      if (f === "transcribed" && !ep.hasTranscript) return false;
      if (f === "unread" && isEpisodeWatched(ep)) return false;
      if (q) {
        const hay = `${ep.title} ${translatedTitles()[ep.id] ?? ""} ${ep.showTitle ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  function FilterPill(props: { id: "all" | "unread" | "bookmarked" | "transcribed" | "highlighted"; label: string }) {
    const active = () => streamFilter() === props.id;
    return (
      <View
        onPress={() => {
          streamFilter.set(props.id);
          if (!isMedia()) void loadCurrentStream(false);
        }}
        role="button"
        class={
          active()
            ? "rounded-md bg-card border border-border px-2.5 py-0.5"
            : "rounded-md border border-transparent px-2.5 py-0.5 hover:bg-accent"
        }
      >
        <Text
          class={
            active()
              ? "text-[11px] font-medium text-foreground"
              : "text-[11px] text-muted-foreground"
          }
        >
          {props.label}
        </Text>
      </View>
    );
  }

  return (
    <View
      class="bg-sidebar flex-col relative"
      style={{ width: streamWidth(), flexShrink: 0 }}
    >
      {/* Stream Header: Unified 48px baseline + Traffic-Light Safe Inset + Native Header Vibrancy */}
      <View
        macos={SIP_BACKDROP.header}
        desktop={{ windowDrag: true }}
        class="bg-sidebar/90 flex-col justify-center"
      >
        <View
          class="flex-row items-center justify-between gap-2 pr-3 border-b border-border"
          style={{
            height: SIP_LAYOUT.TOP_BAR_H,
            paddingLeft: sidebarVisible() ? 14 : SIP_LAYOUT.TRAFFIC_LIGHT_SAFE_LEFT,
          }}
        >
          <Text class="line-clamp-1 text-[14.5px] font-semibold tracking-tight text-foreground flex-1">
            {activeChannel().label}
          </Text>
          <View class="flex-row items-center gap-0.5">
            <If when={isSocialAggregate()}>
              <View
                testID="social-add-btn"
                onPress={() => openDiscoverPage("social")}
                role="button"
                tooltip={<SipTooltip label="发现与订阅博主" />}
                style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
                class="items-center justify-center rounded-md hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:opacity-75"
              >
                <Ico icon={Plus} size={14} class="text-muted-foreground" />
              </View>
            </If>
            <If when={isSocial()}>
              <View
                testID="social-view-cards-btn"
                onPress={() => {
                  void updateSipTypography({ socialViewMode: "cards" });
                  if (activeChannel().mode !== "social") {
                    void selectChannel({ mode: "social", label: "全部动态" });
                  }
                }}
                role="button"
                tooltip={<SipTooltip label="切换卡片速览" />}
                style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
                class="items-center justify-center rounded-md hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:opacity-75"
              >
                <Ico icon={Layers} size={14} class="text-muted-foreground" />
              </View>
            </If>
            <View
              onPress={() => {
                menuOpen.set(false);
                searchOpen.update((v) => !v);
                if (!searchOpen()) {
                  searchQuery.set("");
                  if (!isMedia()) void loadCurrentStream(false);
                }
              }}
              role="button"
              tooltip={<SipTooltip label={() => (searchOpen() ? "关闭搜索" : "搜索当前列表")} />}
              style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
              class="items-center justify-center rounded-md hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:opacity-75"
            >
              <Ico
                icon={searchOpen() ? X : Search}
                size={14}
                class="text-muted-foreground"
              />
            </View>
            <View
              onPress={() => {
                if (streamLoading()) return;
                void loadCurrentStream(true);
              }}
              role="button"
              tooltip={<SipTooltip label={() => (streamLoading() ? "正在刷新…" : "刷新当前列表")} />}
              style={{ cursor: streamLoading() ? "default" : "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
              class="items-center justify-center rounded-md hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:opacity-75"
            >
              <If
                when={streamLoading()}
                else={<Ico icon={RefreshCw} size={14} class="text-muted-foreground" />}
              >
                <SipSpinner size={13} color={SIP_ACCENT.mark} trackColor="rgba(233,111,26,0.22)" />
              </If>
            </View>
            <View ref={menuOpenAnchor.ref} testID="stream-options"
              onPress={() => menuOpen.update((v) => !v)}
              role="button"
              tooltip={<SipTooltip label="列表视图与批量操作" disabled={menuOpen} />}
              style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
              class={
                menuOpen()
                  ? "items-center justify-center rounded-md bg-black/[0.07] dark:bg-white/[0.12]"
                  : "items-center justify-center rounded-md hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:opacity-75"
              }
            >
              <Ico icon={Ellipsis} size={14} class="text-muted-foreground" />
            </View>
          </View>
        </View>

        {/* Floating List View Customization & Bulk Actions Menu (Zero Layout Shift!) */}
        <If when={menuOpen()}>
          <Popup anchor={menuOpenAnchor} close={()=>menuOpen.set(false)}>
            <View
              class="rounded-xl border border-border bg-card p-2.5 gap-2 shadow-lg"
              style={{ width: 244 }}
            >
              <View class="flex-row items-center justify-between">
                <Text class="text-[11px] text-muted-foreground">列表密度</Text>
                <View class="flex-row items-center gap-1 rounded-md bg-muted p-0.5">
                  <View
                    onPress={() => void updateSipTypography({ listDensity: "comfortable" })}
                    role="button"
                    class={
                      !isCompact()
                        ? "rounded bg-background px-2 py-0.5"
                        : "rounded px-2 py-0.5"
                    }
                  >
                    <Text class="text-[11px] text-foreground">舒适</Text>
                  </View>
                  <View
                    onPress={() => void updateSipTypography({ listDensity: "compact" })}
                    role="button"
                    class={
                      isCompact()
                        ? "rounded bg-background px-2 py-0.5"
                        : "rounded px-2 py-0.5"
                    }
                  >
                    <Text class="text-[11px] text-foreground">紧凑</Text>
                  </View>
                </View>
              </View>

              <View class="flex-row items-center justify-between gap-2">
                <View
                  onPress={() =>
                    void updateSipTypography({ showThumbnails: !sipSettings().showThumbnails })
                  }
                  role="button"
                  class="flex-1 flex-row items-center justify-between rounded-md border border-border px-2.5 py-1"
                >
                  <Text class="text-[11px] text-muted-foreground">封面缩略图</Text>
                  <If when={sipSettings().showThumbnails}>
                    <Ico icon={Check} size={11} class={SIP_ACCENT.icon} />
                  </If>
                </View>
                <View
                  onPress={() =>
                    void updateSipTypography({ showSummary: !sipSettings().showSummary })
                  }
                  role="button"
                  class="flex-1 flex-row items-center justify-between rounded-md border border-border px-2.5 py-1"
                >
                  <Text class="text-[11px] text-muted-foreground">文章摘要</Text>
                  <If when={sipSettings().showSummary}>
                    <Ico icon={Check} size={11} class={SIP_ACCENT.icon} />
                  </If>
                </View>
              </View>

              <View class="border-t border-border pt-1.5 gap-0.5">
                <If when={!isMedia() && activeChannel().mode !== "bookmarks"}>
                  <View
                    onPress={() => {
                      menuOpen.set(false);
                      void markCurrentAllRead();
                    }}
                    role="button"
                    class="flex-row items-center gap-2 rounded-md px-2 py-1.5 active:bg-muted"
                  >
                    <Ico icon={CheckCircle2} size={13} class="text-muted-foreground" />
                    <Text class="text-[12px] text-foreground">
                      将当前 {unreadArticleCount()} 篇未读标为已读
                    </Text>
                  </View>
                </If>
                <View
                  onPress={() => {
                    menuOpen.set(false);
                    openDiscoverPage(isSocial() ? "social" : undefined);
                  }}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class="flex-row items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent active:bg-muted"
                >
                  <Ico icon={Plus} size={13} class="text-muted-foreground" />
                  <Text class="text-[12px] text-foreground">
                    {isSocial() ? "发现更多博主…" : "添加新订阅源或视频频道"}
                  </Text>
                </View>
              </View>
            </View>
          </Popup>
        </If>

        {/* Unified Modality Filter Bar (全部 | 文章 | 动态 | 视听) for 全部订阅 & Multi-Modal Folders */}
        <If when={availableModalities().length > 0}>
          <View class="px-3 py-1.5 border-b border-border bg-sidebar/50">
            <View class="flex-row items-center gap-0.5 rounded-lg bg-muted/75 p-0.5 border border-border/60">
              <Each of={availableModalities()}>
                {(tab) => {
                  const active = () => streamModality() === tab().id;
                  return (
                    <View
                      testID={`stream-modality-${tab().id}`}
                      onPress={() => void setStreamModality(tab().id)}
                      role="button"
                      style={{ cursor: "pointer", minHeight: 24 }}
                      class={
                        active()
                          ? "flex-1 flex-row items-center justify-center rounded-md bg-card border border-border/80 px-2 py-0.5 shadow-xs"
                          : "flex-1 flex-row items-center justify-center rounded-md border border-transparent px-2 py-0.5 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:opacity-75"
                      }
                    >
                      <Text
                        class={
                          active()
                            ? "text-[11.5px] font-medium text-foreground"
                            : "text-[11.5px] text-muted-foreground"
                        }
                      >
                        {tab().label}
                      </Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </View>
        </If>

        {/* Saved Hub Tabs (站内收藏 | X 书签) */}
        <If when={(activeChannel().mode === "bookmarks" || activeChannel().mode === "x_bookmarks") && sipSettings().showXBookmarks !== false}>
          <View class="px-3 py-1.5 border-b border-border bg-sidebar/50">
            <View class="flex-row items-center gap-0.5 rounded-lg bg-muted/75 p-0.5 border border-border/60">
              <View
                testID="saved-tab-bookmarks"
                onPress={() => void selectChannel({ mode: "bookmarks", label: "收藏" })}
                role="button"
                style={{ cursor: "pointer", minHeight: 25 }}
                class={
                  activeChannel().mode === "bookmarks"
                    ? "flex-1 flex-row items-center justify-center gap-1 rounded-md bg-card border border-border/80 px-2 py-0.5 shadow-xs"
                    : "flex-1 flex-row items-center justify-center gap-1 rounded-md border border-transparent px-2 py-0.5 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:opacity-75"
                }
              >
                <Text
                  class={
                    activeChannel().mode === "bookmarks"
                      ? "text-[11.5px] font-medium text-foreground"
                      : "text-[11.5px] text-muted-foreground"
                  }
                >
                  站内收藏
                </Text>
              </View>
              <View
                testID="saved-tab-x-bookmarks"
                onPress={() => void selectChannel({ mode: "x_bookmarks", label: "X 书签" })}
                role="button"
                style={{ cursor: "pointer", minHeight: 25 }}
                class={
                  activeChannel().mode === "x_bookmarks"
                    ? "flex-1 flex-row items-center justify-center gap-1 rounded-md bg-card border border-border/80 px-2 py-0.5 shadow-xs"
                    : "flex-1 flex-row items-center justify-center gap-1 rounded-md border border-transparent px-2 py-0.5 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:opacity-75"
                }
              >
                <Text
                  class={
                    activeChannel().mode === "x_bookmarks"
                      ? "text-[11.5px] font-medium text-foreground"
                      : "text-[11.5px] text-muted-foreground"
                  }
                >
                  X 书签
                </Text>
                <If when={xBookmarkCount() > 0}>
                  <Text class="text-[10.5px] text-muted-foreground/80">
                    {String(xBookmarkCount())}
                  </Text>
                </If>
              </View>
            </View>
          </View>
        </If>

        {/* 按需展开搜索框 */}
        <If when={searchOpen()}>
          <View class="px-3.5 py-2 border-b border-border gap-1.5">
            <View class="flex-row items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5">
              <Input
                value={searchQuery()}
                placeholder={
                  isMedia()
                    ? "搜索节目单集…"
                    : "搜索标题或摘要…"
                }
                autoFocus
                onChange={(e) => {
                  searchQuery.set(e.value);
                  if (!isMedia()) {
                    if (streamSearchTimer) clearTimeout(streamSearchTimer);
                    streamSearchTimer = setTimeout(() => {
                      streamSearchTimer = null;
                      void loadCurrentStream(false);
                    }, 160);
                  }
                }}
                class="flex-1 text-[12px] text-foreground"
              />
            </View>
          </View>
        </If>

        {/* Conditional Filter Row (hidden during search or inside Bookmarks) */}
        <If when={showFilterRow()}>
          <View class="flex-row items-center gap-1 px-3.5 py-1.5 border-b border-border">
            <FilterPill id="all" label="全部" />
            <FilterPill id="unread" label="未读" />
            <If when={activeChannel().mode === "obsidian"}>
              <FilterPill id="highlighted" label="有划线" />
            </If>
            <If when={isMedia()} else={<FilterPill id="bookmarked" label="收藏" />}>
              <FilterPill id="transcribed" label="有字幕" />
            </If>
            <If when={isSocial()}>
              <View
                testID="social-original-only-btn"
                onPress={() =>
                  void updateSipTypography({
                    socialOriginalOnly: !sipSettings().socialOriginalOnly,
                  })
                }
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  sipSettings().socialOriginalOnly
                    ? "rounded-md bg-card border border-border px-2 py-0.5 ml-0.5"
                    : "rounded-md border border-transparent px-2 py-0.5 hover:bg-accent ml-0.5"
                }
              >
                <Text
                  class={
                    sipSettings().socialOriginalOnly
                      ? "text-[11px] font-medium text-foreground"
                      : "text-[11px] text-muted-foreground"
                  }
                >
                  仅原创
                </Text>
              </View>
            </If>
            <View class="flex-1" />
            <If when={canRecommendSort()}>
              <SortModeSegmented />
            </If>
            <Text class="text-[11px] text-muted-foreground ml-1">
              {streamLoading()
                ? "同步中…"
                : isMedia()
                  ? `${filteredEpisodes().length} 集`
                  : `${visibleArticles().length} ${isSocial() ? "条" : "篇"}`}
            </Text>
          </View>
        </If>
        <If when={!showFilterRow() && canRecommendSort()}>
          <View class="flex-row items-center justify-between px-3.5 py-1.5 border-b border-border">
            <SortModeSegmented />
            <Text class="text-[11px] text-muted-foreground">
              {streamLoading() ? "同步中…" : `${visibleArticles().length} 篇`}
            </Text>
          </View>
        </If>
        {/* Dynamic Platform Filter Chips in Social Mode (only shows platforms actually subscribed!) */}
        <If when={(() => { const ch = activeChannel(); return ((ch.mode === "social" && !ch.feedId && !ch.platform) || (ch.mode === "all" && streamModality() === "social")) && subscribedPlatforms().length >= 2; })()}>
          <View class="flex-row items-center flex-wrap gap-1 px-3.5 py-1.5 border-b border-border">
            <View
              role="button"
              style={{ cursor: "pointer" }}
              onPress={() => socialPlatformFilter.set("all")}
              class={
                socialPlatformFilter() === "all"
                  ? "rounded-md bg-card border border-border px-2 py-0.5"
                  : "rounded-md border border-transparent px-2 py-0.5 hover:bg-accent"
              }
            >
              <Text class="text-[11px] text-muted-foreground">全部平台</Text>
            </View>
            <Each of={subscribedPlatforms()}>
              {(pid) => {
                const badge = () => platformBadgeMeta(pid());
                const on = () => socialPlatformFilter() === pid();
                const unread = () => platformUnreadMap()[pid()] ?? 0;
                return (
                  <View
                    role="button"
                    style={{ cursor: "pointer" }}
                    onPress={() => socialPlatformFilter.set(pid())}
                    class={
                      on()
                        ? "rounded-md bg-card border border-border px-2 py-0.5 flex-row items-center gap-1"
                        : "rounded-md border border-transparent px-2 py-0.5 hover:bg-accent flex-row items-center gap-1"
                    }
                  >
                    <PlatformIcon
                      platform={pid()}
                      size={11}
                      variant="glyph"
                      class={on() ? "text-foreground" : "text-muted-foreground"}
                    />
                    <Text class="text-[11px] text-muted-foreground">
                      {unread() > 0 ? `${badge().label} ${unread()}` : badge().label}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
        {/* Hacker News Sort Bar */}
        <If when={isHnView()}>
          <View class="flex-row items-center justify-between px-3.5 py-1.5 border-b border-border">
            <Text class="text-[10.5px] text-muted-foreground">排序</Text>
            <View class="flex-row items-center gap-1">
              <Each of={[{ id: "default", label: "默认" }, { id: "points", label: "高分" }, { id: "comments", label: "热议" }] as const}>
                {(s) => {
                  const active = () => hnSort() === s().id;
                  return (
                    <View
                      role="button"
                      style={{ cursor: "pointer" }}
                      onPress={() => hnSort.set(s().id)}
                      class={
                        active()
                          ? "rounded bg-card border border-border px-1.5 py-0.5"
                          : "rounded border border-transparent px-1.5 py-0.5 hover:bg-accent"
                      }
                    >
                      <Text class={active() ? "text-[10.5px] font-medium text-foreground" : "text-[10.5px] text-muted-foreground"}>
                        {s().label}
                      </Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </View>
        </If>
        {/* X Bookmarks Folder Filter Chips */}
        <If when={activeChannel().mode === "x_bookmarks" && xFolders().length > 0}>
          <View class="flex-row items-center flex-wrap gap-1 px-3.5 py-1.5 border-b border-border">
            <View
              role="button"
              style={{ cursor: "pointer" }}
              onPress={() => void selectChannel({ mode: "x_bookmarks", label: "X 书签" })}
              class={
                activeChannel().mode === "x_bookmarks" && !(activeChannel() as { folder?: string }).folder
                  ? "rounded-md bg-card border border-border px-2 py-0.5"
                  : "rounded-md border border-transparent px-2 py-0.5 hover:bg-accent"
              }
            >
              <Text class="text-[11px] text-muted-foreground">全部文件夹</Text>
            </View>
            <Each of={xFolders().slice(0, 8)}>
              {(f) => {
                const active = () =>
                  activeChannel().mode === "x_bookmarks" &&
                  (activeChannel() as { folder?: string }).folder === f().name;
                return (
                  <View
                    role="button"
                    style={{ cursor: "pointer" }}
                    onPress={() =>
                      void selectChannel({
                        mode: "x_bookmarks",
                        folder: f().name,
                        label: `X 书签 · ${f().name}`,
                      })
                    }
                    class={
                      active()
                        ? "rounded-md bg-card border border-border px-2 py-0.5"
                        : "rounded-md border border-transparent px-2 py-0.5 hover:bg-accent"
                    }
                  >
                    <Text class="text-[11px] text-muted-foreground">
                      {f().name} ({f().count})
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>

      {/* Error Strip */}
      <If when={streamError()}>
        {(err) => (
          <View class="bg-red-50 dark:bg-red-950/50 border-b border-red-200 dark:border-red-900 px-3 py-2">
            <Text class="text-[12px] text-red-700 dark:text-red-300">{err()}</Text>
          </View>
        )}
      </If>

      {/* Feed / Episode Rows (Airy floating cards — zero left vertical bar!) */}
      <If when={isMedia()} else={
          <If
            when={visibleArticles().length > 0}
            else={
              <Scroll class="flex-1" contentClass="py-1.5 pb-10">
                <If
                  when={streamLoading()}
                  else={
                    <SipEmptyState
                      compact
                      kind={activeChannel().mode === "bookmarks" ? "bookmarks" : "inbox"}
                      title={
                        activeChannel().mode === "x_bookmarks"
                          ? "尚未同步 X 书签"
                          : activeChannel().mode === "social"
                            ? "还没有动态"
                            : activeChannel().mode === "bookmarks"
                              ? "收藏夹为空"
                              : "暂无内容"
                      }
                      hint={
                        activeChannel().mode === "x_bookmarks"
                          ? "连接乔木剪藏扩展、本机 CLI 或 X API v2 自动导入"
                          : activeChannel().mode === "social"
                            ? "feedId" in activeChannel() && (activeChannel() as { feedId?: string }).feedId
                              ? "该博主暂时还没有可显示的动态"
                              : "前往「探索发现」订阅 X / 微博 / Bluesky / 即刻"
                            : activeChannel().mode === "bookmarks"
                              ? "阅读时按 S 收藏好文"
                              : "换个筛选或去「探索发现」订阅"
                      }
                    >
                      <If when={activeChannel().mode === "x_bookmarks"}>
                        <View
                          onPress={() => openSettingsPage("x_bookmarks")}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="rounded-lg bg-primary hover:opacity-90 active:opacity-75 px-3.5 py-1.5"
                        >
                          <Text class="text-[12px] font-medium text-primary-foreground">
                            配置 X 书签同步
                          </Text>
                        </View>
                      </If>
                    </SipEmptyState>
                  }
                >
                  <SipListSkeleton rows={6} />
                </If>
              </Scroll>
            }
          >
            <List
              class="flex-1"
              testID="article-stream-list"
              contentClass="py-1.5 pb-10"
              each={visibleArticles()}
              keyExtractor={(a) => a.id}
              estimatedItemSize={isCompact() ? 76 : 104}
              onLoadMore={() => void loadOlderArticles()}
              footer={
                <If when={moreArticles()}>
                  <View
                    testID="article-load-more-btn"
                    role="button"
                    style={{ cursor: pagingArticles() ? "default" : "pointer" }}
                    class="py-4 items-center flex-row justify-center gap-1.5 hover:opacity-85 active:opacity-75"
                    onPress={() => void loadOlderArticles()}
                  >
                    <If when={pagingArticles()}>
                      <SipSpinner size={12} color={SIP_ACCENT.mark} />
                    </If>
                    <Text class="text-[12px] text-muted-foreground">
                      {pagingArticles() ? "加载中…" : "加载更多"}
                    </Text>
                  </View>
                </If>
              }
            >
              {(item) => {
                  const selected = () => selectedArticleId() === item().id;
                  const sMeta = computed(() => parseSocialMeta(item().socialMetaJson));
                  const isSingleSocialAuthor = () => {
                    const ch = activeChannel();
                    return ch.mode === "social" && Boolean(ch.feedId);
                  };
                  const cleanSummary = computed(() => {
                    const m = sMeta();
                    if (m) {
                      if (
                        m.platform === "hn" &&
                        (item().summary || "").includes("中文翻译暂未准备")
                      ) {
                        return "";
                      }
                      const rawPlain = extractSocialPlainText(
                        stripLegacyQuotedTail(item().summary || item().contentHtml || "", Boolean(m.quoted))
                      );
                      const deduped = dedupeSocialSummary(item().title, rawPlain);
                      const zhTitle = item().titleZh || translatedTitles()[item().id];
                      return zhTitle && zhTitle !== item().title
                        ? dedupeSocialSummary(zhTitle, deduped)
                        : deduped;
                    }
                    return item().origin === "obsidian"
                      ? item().summary.replace(/\[([^\]]+)\]\([^)]*(?:\)|$)/g, "$1").replace(/<\/?mark\b[^>]*>/gi, "")
                      : item().summary;
                  });
                  const thumbInfo = computed(() => extractArticleThumbnail(item(), sMeta()));
                  const mediaFlags = computed(() => extractArticleMediaFlags(item(), sMeta()));
                  const linkDomain = () => sMeta()?.linkCard?.domain || sMeta()?.links?.[0]?.domain || "";
                  const durationLabel = () => {
                    const ms = mediaFlags().videoDurationMs;
                    if (!ms || ms <= 0) return "";
                    return formatDuration(Math.round(ms / 1000));
                  };
                  // Real viewport dwell impression (800ms) for virtualized <List> rows in recommended mode
                  effect(() => {
                    if (streamSortMode() !== "recommended" || !canRecommendSort()) return;
                    const art = item();
                    if (!art.id) return;
                    const timer = setTimeout(() => {
                      queueArticleImpressions([{ id: art.id, sourceId: art.sourceId }]);
                    }, 800);
                    cleanup(() => clearTimeout(timer));
                  });
                  return (
                    <View class="px-2 py-0.5">
                      <View
                        onPress={() => void openArticle(item().id)}
                        onContextMenu={(e) => {
                          const art = item();
                          if (art.origin === "x_bookmark") {
                            const items: MenuItem[] = [
                              {
                                label: "在 X 查看原帖",
                                onSelect: () => {
                                  if (art.link) void openUrl(art.link);
                                },
                              },
                              { type: "separator" },
                              {
                                label: "移除 / 取消 X 书签…",
                                onSelect: () => xDeleteDialogTarget.set(art),
                              },
                              { type: "separator" },
                              {
                                label: "X 书签同步设置…",
                                onSelect: () => openSettingsPage("x_bookmarks"),
                              },
                            ];
                            void Menu.popup(items, e.pagePosition);
                            return;
                          }
                          const items: MenuItem[] = [
                            {
                              label: "多看这类内容",
                              onSelect: () => void feedbackStreamArticle(art, "more_like"),
                            },
                            {
                              label: "少看这类 / 隐藏此条",
                              onSelect: () => void feedbackStreamArticle(art, "not_interested"),
                            },
                            {
                              label: `暂不看「${art.sourceName}」`,
                              onSelect: () => void muteSourceForRecommendation(art),
                            },
                          ];
                          if (art.link) {
                            items.push(
                              { type: "separator" },
                              {
                                label: "在浏览器打开原文",
                                onSelect: () => void openUrl(art.link),
                              }
                            );
                          }
                          void Menu.popup(items, e.pagePosition);
                        }}
                        role="button"
                        class={
                          selected()
                            ? "rounded-xl bg-card border border-border px-3 active:opacity-85"
                            : "rounded-xl border border-transparent hover:bg-accent active:opacity-80 px-3"
                        }
                        style={{
                          cursor: "pointer",
                          paddingTop: isCompact() ? 8 : 11,
                          paddingBottom: isCompact() ? 8 : 11,
                        }}
                      >
                        <View class="gap-1">
                          {/* Quiet Meta Line: Social rows anchor cleanly on SocialAvatar; RSS rows align on unread dot + source */}
                          <View class="flex-row items-center justify-between gap-2">
                            <If
                              when={Boolean(sMeta())}
                              else={
                                <View class="flex-row items-center gap-1.5 flex-1 min-w-0">
                                  <If when={!item().isRead}>
                                    <View
                                      class="rounded-full bg-sip-dot"
                                      style={{ width: 5, height: 5, flexShrink: 0 }}
                                    />
                                  </If>
                                  <Text
                                    class={
                                      selected()
                                        ? "line-clamp-1 text-[11px] font-medium text-sip-accent flex-1 min-w-0"
                                        : "line-clamp-1 text-[11px] font-medium text-muted-foreground flex-1 min-w-0"
                                    }
                                  >
                                    {item().sourceName}
                                  </Text>
                                </View>
                              }
                            >
                              <View class="flex-row items-center gap-1.5 flex-1 min-w-0">
                                <If
                                  when={!isSingleSocialAuthor()}
                                  else={
                                    <View testID="stream-single-author-badge">
                                      <PlatformIcon
                                        platform={sMeta()?.platform ?? "rss"}
                                        size={15}
                                        variant="badge"
                                      />
                                    </View>
                                  }
                                >
                                  <SocialAvatar
                                    avatar={sMeta()?.avatar}
                                    author={sMeta()?.author || item().sourceName}
                                    platform={sMeta()?.platform ?? "rss"}
                                    size={20}
                                    ringBgClass={
                                      selected()
                                        ? "border-white dark:border-[#232220]"
                                        : "border-[#FAF9F7] dark:border-[#141413]"
                                    }
                                  />
                                </If>
                                <If when={!isSingleSocialAuthor() || Boolean(sMeta()?.isRepost)}>
                                  <Text
                                    class={
                                      selected()
                                        ? "line-clamp-1 text-[11.5px] font-medium text-sip-accent flex-1 min-w-0"
                                        : "line-clamp-1 text-[11.5px] font-medium text-muted-foreground flex-1 min-w-0"
                                    }
                                  >
                                    {isSingleSocialAuthor()
                                      ? "转发"
                                      : sMeta()?.author || item().sourceName}
                                  </Text>
                                </If>
                              </View>
                            </If>
                            <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                              <If when={Boolean(sMeta()) && !item().isRead}>
                                <View
                                  class="rounded-full bg-sip-dot"
                                  style={{ width: 5, height: 5 }}
                                />
                              </If>
                              <If when={mediaFlags().hasVideo}>
                                <View class="flex-row items-center gap-0.5">
                                  <Ico icon={Play} size={9.5} class="text-muted-foreground" />
                                  <If when={Boolean(durationLabel())}>
                                    <Text class="text-[10px] text-muted-foreground font-mono">
                                      {durationLabel()}
                                    </Text>
                                  </If>
                                </View>
                              </If>
                              <If when={mediaFlags().imageCount > 0}>
                                <View class="flex-row items-center gap-0.5">
                                  <Ico icon={ImageIcon} size={10} class="text-muted-foreground" />
                                  <If when={mediaFlags().imageCount > 1}>
                                    <Text class="text-[10px] text-muted-foreground font-mono">
                                      {`${mediaFlags().imageCount}`}
                                    </Text>
                                  </If>
                                </View>
                              </If>
                              <If when={mediaFlags().hasAudio}>
                                <Ico icon={Headphones} size={10} class="text-muted-foreground" />
                              </If>
                              <If when={item().isBookmarked}>
                                <Ico
                                  icon={Bookmark}
                                  size={10}
                                  class={SIP_ACCENT.text}
                                />
                              </If>
                              <Text class="text-[11px] text-muted-foreground">
                                {formatRelativeTime(item().publishedTs)}
                              </Text>
                            </View>
                          </View>

                          {/* Title + Optional Summary + Crisp Framed Thumbnail */}
                          <View class="flex-row gap-2.5 items-start">
                            <View class="flex-1 min-w-0 gap-1">
                              <Text
                                class={
                                  item().isRead && !selected()
                                    ? "line-clamp-2 text-[13.5px] leading-[19.5px] text-[#6B6862] dark:text-muted-foreground"
                                    : "line-clamp-2 text-[13.5px] leading-[19.5px] font-semibold text-foreground"
                                }
                              >
                                {item().titleZh || translatedTitles()[item().id] || item().title}
                              </Text>
                              <If
                                when={
                                  Boolean(item().titleZh || translatedTitles()[item().id]) &&
                                  (item().titleZh || translatedTitles()[item().id]) !== item().title
                                }
                              >
                                <Text class="line-clamp-1 text-[11px] leading-[15px] text-muted-foreground">
                                  {item().title}
                                </Text>
                              </If>
                              <If
                                when={
                                  !isCompact() &&
                                  sipSettings().showSummary &&
                                  cleanSummary() !== "" &&
                                  cleanSummary() !== item().title
                                }
                              >
                                <Text class="line-clamp-2 text-[12px] leading-[17px] text-muted-foreground">
                                  {cleanSummary()}
                                </Text>
                              </If>
                              <If when={Boolean(sMeta()?.quoted) || Boolean(linkDomain()) || sMeta()?.platform === "hn"}>
                                <View class="flex-row items-center justify-between gap-1.5 pt-0.5 min-w-0">
                                  <View class="flex-row items-center gap-1.5 flex-wrap flex-1 min-w-0">
                                    <If when={Boolean(sMeta()?.quoted)}>
                                      <Text class="line-clamp-1 text-[11px] text-muted-foreground">
                                        {`↳ ${sMeta()?.quoted?.author || sMeta()?.quoted?.handle || ""}`}
                                      </Text>
                                    </If>
                                    <If when={Boolean(linkDomain())}>
                                      <View class="flex-row items-center gap-0.5 min-w-0">
                                        <Ico icon={Link2} size={10} class="text-muted-foreground" />
                                        <Text class="line-clamp-1 text-[11px] text-muted-foreground">
                                          {linkDomain()}
                                        </Text>
                                      </View>
                                    </If>
                                    <If when={sMeta()?.platform === "hn"}>
                                      <View class="flex-row items-center gap-2">
                                        <View class="flex-row items-center gap-0.5">
                                          <Ico icon={ChevronUp} size={11.5} class="text-muted-foreground" />
                                          <Text class="text-[11px] tabular-nums text-muted-foreground">
                                            {`${sMeta()?.likes ?? 0}`}
                                          </Text>
                                        </View>
                                        <View class="flex-row items-center gap-1">
                                          <Ico icon={MessageSquare} size={10} class="text-muted-foreground" />
                                          <Text class="text-[11px] tabular-nums text-muted-foreground">
                                            {`${sMeta()?.replies ?? 0}`}
                                          </Text>
                                        </View>
                                      </View>
                                      <If when={Boolean(sMeta()?.hn?.articleReady)}>
                                        <View class="rounded bg-[#FFF3EB] dark:bg-[#2F2117] px-1.5 py-0.5">
                                          <Text class="text-[10px] font-medium text-[#C85A17] dark:text-[#FFA266]">
                                            速读
                                          </Text>
                                        </View>
                                      </If>
                                      <If when={Boolean(sMeta()?.hn?.reason)}>
                                        <View class="rounded bg-muted px-1.5 py-0.5">
                                          <Text class="text-[10px] text-muted-foreground">
                                            {sMeta()?.hn?.reason ?? ""}
                                          </Text>
                                        </View>
                                      </If>
                                    </If>
                                  </View>
                                  <If when={sMeta()?.platform === "hn" && Boolean(item().link)}>
                                    <View
                                      role="button"
                                      tooltip={<SipTooltip label="在浏览器打开原文" placement="top" />}
                                      style={{ cursor: "pointer", flexShrink: 0 }}
                                      onPress={() => {
                                        void openUrl(item().link);
                                      }}
                                      class="rounded-md p-1 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] active:opacity-75"
                                    >
                                      <Ico icon={ExternalLink} size={11} class="text-muted-foreground" />
                                    </View>
                                  </If>
                                </View>
                              </If>
                              <If
                                when={
                                  Boolean(streamSortMode() === "recommended" && item().recommendReason) ||
                                  item().origin === "obsidian" ||
                                  (item().highlightCount ?? 0) > 0 ||
                                  (item().origin !== "social" && (item().labels?.length ?? 0) > 0)
                                }
                              >
                                <View class="flex-row items-center flex-wrap gap-1.5 pt-0.5">
                                  <If when={streamSortMode() === "recommended" && Boolean(item().recommendReason)}>
                                    <View
                                      testID="stream-recommend-reason"
                                      class="rounded bg-[#FFF3EB] dark:bg-[#2F2117] px-1.5 py-0.5"
                                    >
                                      <Text class="text-[10px] font-medium text-[#C85A17] dark:text-[#FFA266]">
                                        {item().recommendReason ?? ""}
                                      </Text>
                                    </View>
                                  </If>
                                  <If when={item().origin === "obsidian"}>
                                    <View class="flex-row items-center gap-1 rounded bg-muted px-1.5 py-0.5">
                                      <Ico icon={FolderSync} size={9.5} class="text-muted-foreground" />
                                      <Text class="text-[10px] text-muted-foreground">
                                        本地
                                        {(item().readingMinutes ?? 0) > 0
                                          ? ` · ${item().readingMinutes}m`
                                          : ""}
                                      </Text>
                                    </View>
                                  </If>
                                  <If when={(item().highlightCount ?? 0) > 0}>
                                    <View class="flex-row items-center gap-0.5 rounded bg-muted px-1.5 py-0.5">
                                      <Ico
                                        icon={Highlighter}
                                        size={9.5}
                                        class="text-muted-foreground"
                                      />
                                      <Text class="text-[10px] font-medium text-muted-foreground">
                                        {item().highlightCount}
                                      </Text>
                                    </View>
                                  </If>
                                  <If when={item().origin !== "social"}>
                                    <Each of={(item().labels ?? []).slice(0, 3)}>
                                      {(lb) => (
                                        <View class="rounded bg-muted px-1.5 py-0.5">
                                          <Text class="text-[10px] text-muted-foreground">
                                            #{lb()}
                                          </Text>
                                        </View>
                                      )}
                                    </Each>
                                  </If>
                                </View>
                              </If>
                            </View>
                            <If
                              when={
                                sipSettings().showThumbnails &&
                                Boolean(thumbInfo())
                              }
                            >
                              {(() => {
                                const isVisual =
                                  Boolean(sMeta()) &&
                                  platformBadgeMeta(sMeta()?.platform ?? "rss").displayHint === "visual";
                                const thumbSide = isCompact() ? 42 : isVisual ? 64 : 56;
                                return (
                                  <View
                                    testID="stream-entry-thumb"
                                    class="rounded-lg overflow-hidden border border-border bg-muted relative"
                                    style={{ width: thumbSide, height: thumbSide, flexShrink: 0 }}
                                  >
                                    <Image
                                      src={thumbInfo()?.url ?? ""}
                                      class="object-cover"
                                      style={{ width: thumbSide, height: thumbSide }}
                                    />
                                    <If when={thumbInfo()?.kind === "video"}>
                                      <View
                                        class="absolute inset-0 items-center justify-center"
                                        style={{ backgroundColor: "rgba(18, 17, 15, 0.28)" }}
                                      >
                                        <View
                                          class="rounded-full items-center justify-center"
                                          style={{
                                            width: isCompact() ? 18 : 22,
                                            height: isCompact() ? 18 : 22,
                                            backgroundColor: "rgba(24, 23, 21, 0.72)",
                                          }}
                                        >
                                          <Ico icon={Play} size={isCompact() ? 9 : 11} class="text-white" />
                                        </View>
                                      </View>
                                    </If>
                                    <If when={thumbInfo()?.kind === "image" && (thumbInfo()?.extraCount ?? 0) > 0}>
                                      <View class="absolute right-0.5 bottom-0.5 rounded bg-black/65 px-1">
                                        <Text class="text-[9px] text-white font-medium">{`+${thumbInfo()?.extraCount ?? 0}`}</Text>
                                      </View>
                                    </If>
                                    <If when={thumbInfo()?.kind === "quoted"}>
                                      <View class="absolute right-0.5 bottom-0.5 rounded bg-black/65 px-1">
                                        <Text class="text-[9px] text-white font-medium">
                                          {(thumbInfo()?.extraCount ?? 0) > 0 ? `↳ +${thumbInfo()?.extraCount ?? 0}` : "↳"}
                                        </Text>
                                      </View>
                                    </If>
                                  </View>
                                );
                              })()}
                            </If>
                          </View>
                        </View>
                      </View>
                    </View>
                  );
                }}
            </List>
          </If>
      }>
          {/* Media Episode List (Floating rounded cards — zero left vertical bar!) */}
          <If
            when={filteredEpisodes().length > 0}
            else={
              <If
                when={streamLoading()}
                else={
                  <SipEmptyState
                    compact
                    kind="media"
                    title="暂无节目单集"
                    hint="去「探索发现」订阅 YouTube 或播客"
                  >
                    <View
                      onPress={() => openDiscoverPage()}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded-lg bg-primary hover:opacity-90 active:opacity-75 px-3.5 py-1.5"
                    >
                      <Text class="text-[12px] font-medium text-primary-foreground">
                        探索发现
                      </Text>
                    </View>
                  </SipEmptyState>
                }
              >
                <SipListSkeleton rows={5} />
              </If>
            }
          >
            <List class="flex-1" each={filteredEpisodes()} keyExtractor={ep=>ep.id}
              estimatedItemSize={108} onLoadMore={()=>void loadOlderEpisodes()}
              footer={<If when={moreEpisodes()}><View role="button" style={{ cursor: pagingEpisodes() ? "default" : "pointer" }} class="py-4 items-center flex-row justify-center gap-1.5 hover:opacity-85 active:opacity-75" onPress={()=>void loadOlderEpisodes()}>
                <If when={pagingEpisodes()}><SipSpinner size={12} color={SIP_ACCENT.mark} /></If>
                <Text class="text-[12px] text-muted-foreground">{pagingEpisodes()?"加载中…":"加载更多"}</Text>
              </View></If>}>
              {(ep) => {
                const selected = () => selectedEpisodeId() === ep().id;
                return (
                  <View class="px-2 py-0.5">
                    <View
                      onPress={() => void openEpisode(ep().id)}
                      role="button"
                      class={
                        selected()
                          ? "rounded-xl bg-card border border-border px-3 active:opacity-85"
                          : "rounded-xl border border-transparent hover:bg-accent active:opacity-80 px-3"
                      }
                      style={{
                        cursor: "pointer",
                        paddingTop: isCompact() ? 8 : 11,
                        paddingBottom: isCompact() ? 8 : 11,
                      }}
                    >
                      <View class="gap-1">
                        <View class="flex-row items-center justify-between gap-2">
                          <View class="flex-row items-center gap-1.5 flex-1 overflow-hidden">
                            <Ico
                              icon={ep().videoId ? Tv : Headphones}
                              size={11}
                              class={
                                selected()
                                  ? SIP_ACCENT.text
                                  : "text-muted-foreground"
                              }
                            />
                            <Text
                              class={
                                selected()
                                  ? "line-clamp-1 text-[11px] font-medium text-sip-accent flex-1"
                                  : "line-clamp-1 text-[11px] font-medium text-muted-foreground flex-1"
                              }
                            >
                              {ep().showTitle || "单集"}
                            </Text>
                          </View>
                          <If when={!selected()}>
                            <View testID={"queue-"+ep().id} role="button" accessibilityLabel="下一集播放" style={{ cursor: "pointer" }} class="px-1.5 py-0.5 hover:bg-muted active:opacity-75 rounded" onPress={()=>{
                              const item=ep();
                              if(upNext().some(e=>e.id===item.id))upNext.set(upNext().filter(e=>e.id!==item.id));
                              else enqueue({id:item.id,title:item.title},true);
                            }}>
                              <Text class="text-[11px] text-muted-foreground">{upNext().some(e=>e.id===ep().id)?"已排队":"＋待播"}</Text>
                            </View>
                          </If>
                          <Text class="text-[11px] text-muted-foreground">
                            {formatRelativeTime(ep().published)}
                          </Text>
                        </View>

                        <View class="flex-row gap-2.5 items-start">
                          <View class="flex-1 min-w-0 gap-1">
                            <Text class="line-clamp-2 text-[13.5px] leading-[19.5px] font-semibold text-foreground">
                              {translatedTitles()[ep().id] || ep().title}
                            </Text>
                            <If
                              when={
                                Boolean(translatedTitles()[ep().id]) &&
                                translatedTitles()[ep().id] !== ep().title
                              }
                            >
                              <Text class="line-clamp-1 text-[11px] leading-[15px] text-muted-foreground">
                                {ep().title}
                              </Text>
                            </If>
                            <View class="flex-row items-center gap-2">
                              <If when={Boolean(ep().duration)}>
                                <Text class="text-[11px] font-mono text-muted-foreground">
                                  {formatDuration(ep().duration)}
                                </Text>
                              </If>
                              <If when={ep().hasTranscript}>
                                <Ico icon={Subtitles} size={11} class="text-muted-foreground" />
                              </If>
                              <If when={ep().deep}>
                                <Ico
                                  icon={Feather}
                                  size={11}
                                  class={SIP_ACCENT.text}
                                />
                              </If>
                            </View>
                          </View>
                          <If
                            when={
                              sipSettings().showThumbnails &&
                              Boolean(ep().cover)
                            }
                          >
                            <View class="rounded-lg overflow-hidden border border-border bg-muted" style={{ flexShrink: 0 }}>
                              <Image
                                src={ep().cover!}
                                class="object-cover"
                                style={{ width: isCompact() ? 48 : 62, height: isCompact() ? 36 : 46 }}
                              />
                            </View>
                          </If>
                        </View>
                      </View>
                    </View>
                  </View>
                );
              }}
            </List>
          </If>
          <If when={!filteredEpisodes().length && moreEpisodes()}>
            <View onPress={()=>void loadOlderEpisodes()} class="py-4 items-center" role="button"><Text>{pagingEpisodes()?"加载中…":"查看更早的节目"}</Text></View>
          </If>
        </If>
    </View>
  );
}
