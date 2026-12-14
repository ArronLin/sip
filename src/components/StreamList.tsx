/**
 * [INPUT]: study 保存待播队列。Popup 在根层显示菜单。SIP_ACCENT 提供品牌橙。SocialAvatar 与 extractSocialThumbnail 渲染统一社交头像角标与四级缩略图。depends on nsh primitives, Input from "nsh/base", appStore signals/actions, formatters, Lucide icons, SipEmptyState
 * [OUTPUT]: 节目列表按需绘制，滚到底部加载下一页，动态条目以头像角标、4级缩略图与轻文本附件呈现。exports StreamList quiet Readwise-style triage column with 3-button header, self-evident view customization drawer, and conditional filter bar
 * [POS]: Middle column of SipShell providing calm scannable reading/listening triage with progressive disclosure
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {enqueue,upNext} from "../store/study";
import { Popup, popupAnchor } from "./Popup";
import { SIP_ACCENT } from "../utils/tokens";
import { computed, effect, Image, List, openUrl, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Menu, type MenuItem } from "nsh/desktop";
import {
  activeChannel,
  articles,
  episodes,
  escapeDismissTick,
  loadCurrentStream,
  markCurrentAllRead,
  openArticle,
  openDiscoverPage,
  openEpisode, loadOlderEpisodes, moreEpisodes, pagingEpisodes,
  openSettingsPage,
  searchOpen,
  searchQuery,
  selectChannel,
  selectedArticleId,
  selectedEpisodeId,
  sidebarVisible,
  sipSettings,
  socialFeeds,
  socialPlatformFilter,
  streamError,
  streamFilter,
  streamLoading,
  streamWidth,
  translatedTitles,
  updateSipTypography,
} from "../store/appStore";
import { formatDuration, formatRelativeTime } from "../utils/format";
import {
  extractSocialPlainText,
  extractSocialThumbnail,
  parseSocialMeta,
  PLATFORM_ORDER,
  platformBadgeMeta,
  stripLegacyQuotedTail,
} from "../utils/socialMeta";
import { SocialAvatar } from "./SocialAvatar";
import { SIP_BACKDROP, SIP_LAYOUT } from "../utils/tokens";
import {
  Bookmark,
  Check,
  CheckCircle2,
  Ellipsis,
  Feather,
  FolderSync,
  Headphones,
  Highlighter,
  Ico,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Search,
  Subtitles,
  Tv,
  X,
} from "./Icons";
import { SipListSkeleton } from "./SipArt";
import { SipEmptyState } from "./SipEmptyState";
import { xDeleteDialogTarget, xFolders } from "../store/xBookmarks";

export function StreamList() {
  const menuOpenAnchor = popupAnchor();
  const menuOpen = signal(false);
  let lastEscTick = escapeDismissTick();

  effect(() => {
    const t = escapeDismissTick();
    if (t !== lastEscTick) {
      lastEscTick = t;
      menuOpen.set(false);
    }
  });

  const isMedia = computed(() => activeChannel().mode === "media");
  const isSocial = computed(() => activeChannel().mode === "social");
  const isCompact = computed(() => sipSettings().listDensity === "compact");

  const subscribedPlatforms = computed(() => {
    const present = new Set<string>();
    for (const f of socialFeeds()) {
      if (f.platform) present.add(f.platform.toLowerCase());
    }
    return PLATFORM_ORDER.filter((p) => present.has(p));
  });

  const visibleArticles = computed(() => {
    const list = articles();
    if (!isSocial()) return list;
    const pf = socialPlatformFilter();
    if (!pf || pf === "all") return list;
    return list.filter((a) => parseSocialMeta(a.socialMetaJson)?.platform === pf);
  });

  const showFilterRow = computed(() => {
    if (searchOpen()) return false;
    const m = activeChannel().mode;
    return m !== "bookmarks";
  });

  const unreadArticleCount = computed(
    () => articles().filter((a) => !a.isRead).length
  );

  const filteredEpisodes = computed(() => {
    const q = searchQuery().trim().toLowerCase();
    const f = streamFilter();
    return episodes().filter((ep) => {
      if (f === "transcribed" && !ep.hasTranscript) return false;
      if (f === "unread" && ep.watchedOverride === "done") return false;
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
            ? "rounded-md bg-white dark:bg-[#252421] border border-[#E6E4DF] dark:border-[#32302C] px-2.5 py-0.5"
            : "rounded-md border border-transparent px-2.5 py-0.5 hover:bg-[#EFECE7] dark:hover:bg-[#21201D]"
        }
      >
        <Text
          class={
            active()
              ? "text-[11px] font-medium text-[#181715] dark:text-[#F5F4F0]"
              : "text-[11px] text-[#7A7670] dark:text-[#8E8A84]"
          }
        >
          {props.label}
        </Text>
      </View>
    );
  }

  return (
    <View
      class="bg-[#F8F7F4] dark:bg-[#161615] flex-col relative"
      style={{ width: streamWidth(), flexShrink: 0 }}
    >
      {/* Stream Header: Unified 48px baseline + Traffic-Light Safe Inset + Native Header Vibrancy */}
      <View
        macos={SIP_BACKDROP.header}
        desktop={{ windowDrag: true }}
        class="bg-[#F8F7F4]/88 dark:bg-[#161615]/88 flex-col justify-center"
      >
        <View
          class="flex-row items-center justify-between gap-2 pr-3 border-b border-black/[0.06] dark:border-white/[0.07]"
          style={{
            height: SIP_LAYOUT.TOP_BAR_H,
            paddingLeft: sidebarVisible() ? 14 : SIP_LAYOUT.TRAFFIC_LIGHT_SAFE_LEFT,
          }}
        >
          <Text class="line-clamp-1 text-[14.5px] font-semibold tracking-tight text-[#181715] dark:text-[#F5F4F0] flex-1">
            {activeChannel().label}
          </Text>
          <View class="flex-row items-center gap-0.5">
            <If when={isSocial()}>
              <View
                testID="social-add-btn"
                onPress={() => openDiscoverPage("social")}
                role="button"
                style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H }}
                class="flex-row items-center gap-1 rounded-md bg-[#181715] dark:bg-[#F5F4F0] hover:opacity-90 active:opacity-75 px-2 mr-1"
              >
                <Ico icon={Plus} size={12} class="text-white dark:text-[#181715]" />
                <Text class="text-[11px] font-medium text-white dark:text-[#181715]">找博主</Text>
              </View>
              <View
                testID="social-view-cards-btn"
                onPress={() => void updateSipTypography({ socialViewMode: "cards" })}
                role="button"
                style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
                class="items-center justify-center rounded-md hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:opacity-75"
              >
                <Ico icon={Layers} size={14} class="text-[#6E6B65] dark:text-[#9C978E]" />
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
              style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
              class="items-center justify-center rounded-md hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:opacity-75"
            >
              <Ico
                icon={searchOpen() ? X : Search}
                size={14}
                class="text-[#6E6B65] dark:text-[#9C978E]"
              />
            </View>
            <View
              onPress={() => void loadCurrentStream(true)}
              role="button"
              style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
              class="items-center justify-center rounded-md hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:opacity-75"
            >
              <Ico icon={RefreshCw} size={14} class="text-[#6E6B65] dark:text-[#9C978E]" />
            </View>
            <View ref={menuOpenAnchor.ref} testID="stream-options"
              onPress={() => menuOpen.update((v) => !v)}
              role="button"
              style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
              class={
                menuOpen()
                  ? "items-center justify-center rounded-md bg-black/[0.07] dark:bg-white/[0.12]"
                  : "items-center justify-center rounded-md hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:opacity-75"
              }
            >
              <Ico icon={Ellipsis} size={14} class="text-[#6E6B65] dark:text-[#9C978E]" />
            </View>
          </View>
        </View>

        {/* Floating List View Customization & Bulk Actions Menu (Zero Layout Shift!) */}
        <If when={menuOpen()}>
          <Popup anchor={menuOpenAnchor} close={()=>menuOpen.set(false)}>
            <View
              class="rounded-xl border border-black/[0.08] dark:border-white/[0.10] bg-white dark:bg-[#1C1B18] p-2.5 gap-2 shadow-lg"
              style={{ width: 244 }}
            >
              <View class="flex-row items-center justify-between">
                <Text class="text-[11px] text-[#8A867E]">列表密度</Text>
                <View class="flex-row items-center gap-1 rounded-md bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
                  <View
                    onPress={() => void updateSipTypography({ listDensity: "comfortable" })}
                    role="button"
                    class={
                      !isCompact()
                        ? "rounded bg-white dark:bg-[#171614] px-2 py-0.5"
                        : "rounded px-2 py-0.5"
                    }
                  >
                    <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">舒适</Text>
                  </View>
                  <View
                    onPress={() => void updateSipTypography({ listDensity: "compact" })}
                    role="button"
                    class={
                      isCompact()
                        ? "rounded bg-white dark:bg-[#171614] px-2 py-0.5"
                        : "rounded px-2 py-0.5"
                    }
                  >
                    <Text class="text-[11px] text-[#1C1B18] dark:text-[#F0EDE6]">紧凑</Text>
                  </View>
                </View>
              </View>

              <View class="flex-row items-center justify-between gap-2">
                <View
                  onPress={() =>
                    void updateSipTypography({ showThumbnails: !sipSettings().showThumbnails })
                  }
                  role="button"
                  class="flex-1 flex-row items-center justify-between rounded-md border border-[#E7E5DF] dark:border-[#2E2C28] px-2.5 py-1"
                >
                  <Text class="text-[11px] text-[#4A4741] dark:text-[#B5B0A6]">封面缩略图</Text>
                  <If when={sipSettings().showThumbnails}>
                    <Ico icon={Check} size={11} class={SIP_ACCENT.icon} />
                  </If>
                </View>
                <View
                  onPress={() =>
                    void updateSipTypography({ showSummary: !sipSettings().showSummary })
                  }
                  role="button"
                  class="flex-1 flex-row items-center justify-between rounded-md border border-[#E7E5DF] dark:border-[#2E2C28] px-2.5 py-1"
                >
                  <Text class="text-[11px] text-[#4A4741] dark:text-[#B5B0A6]">文章摘要</Text>
                  <If when={sipSettings().showSummary}>
                    <Ico icon={Check} size={11} class={SIP_ACCENT.icon} />
                  </If>
                </View>
              </View>

              <View class="border-t border-[#ECEAE3] dark:border-[#2A2825] pt-1.5 gap-0.5">
                <If when={!isMedia() && activeChannel().mode !== "bookmarks"}>
                  <View
                    onPress={() => {
                      menuOpen.set(false);
                      void markCurrentAllRead();
                    }}
                    role="button"
                    class="flex-row items-center gap-2 rounded-md px-2 py-1.5 active:bg-[#F2EFE8] dark:active:bg-[#25231F]"
                  >
                    <Ico icon={CheckCircle2} size={13} class="text-[#6E6B65]" />
                    <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">
                      将当前 {unreadArticleCount()} 篇未读标为已读
                    </Text>
                  </View>
                </If>
                <View
                  onPress={() => {
                    menuOpen.set(false);
                    openDiscoverPage();
                  }}
                  role="button"
                  class="flex-row items-center gap-2 rounded-md px-2 py-1.5 active:bg-[#F2EFE8] dark:active:bg-[#25231F]"
                >
                  <Ico icon={Plus} size={13} class="text-[#6E6B65]" />
                  <Text class="text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]">
                    添加新订阅源或视频频道
                  </Text>
                </View>
              </View>
            </View>
          </Popup>
        </If>

        {/* 按需展开搜索框 */}
        <If when={searchOpen()}>
          <View class="px-3.5 py-2 border-b border-black/[0.045] dark:border-white/[0.06] gap-1.5">
            <View class="flex-row items-center gap-1.5 rounded-lg border border-[#DCD8CE] dark:border-[#33312C] bg-white dark:bg-[#1C1B18] px-2.5 py-1.5">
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
                  if (!isMedia()) void loadCurrentStream(false);
                }}
                class="flex-1 text-[12px] text-[#1C1B18] dark:text-[#F0EDE6]"
              />
            </View>
          </View>
        </If>

        {/* Conditional Filter Row (hidden during search or inside Bookmarks) */}
        <If when={showFilterRow()}>
          <View class="flex-row items-center gap-1 px-3.5 py-1.5 border-b border-black/[0.045] dark:border-white/[0.05]">
            <FilterPill id="all" label="全部" />
            <FilterPill id="unread" label="未读" />
            <If when={activeChannel().mode === "obsidian"}>
              <FilterPill id="highlighted" label="有划线" />
            </If>
            <If when={isMedia()} else={<FilterPill id="bookmarked" label="收藏" />}>
              <FilterPill id="transcribed" label="有字幕" />
            </If>
            <View class="flex-1" />
            <Text class="text-[11px] text-[#8A867E]">
              {streamLoading()
                ? "同步中…"
                : isMedia()
                  ? `${filteredEpisodes().length} 集`
                  : `${visibleArticles().length} ${isSocial() ? "条" : "篇"}`}
            </Text>
          </View>
        </If>
        {/* Dynamic Platform Filter Chips in Social Mode (only shows platforms actually subscribed!) */}
        <If when={(() => { const ch = activeChannel(); return ch.mode === "social" && !ch.feedId && subscribedPlatforms().length >= 2; })()}>
          <View class="flex-row items-center flex-wrap gap-1 px-3.5 py-1.5 border-b border-black/[0.045] dark:border-white/[0.05]">
            <View
              role="button"
              style={{ cursor: "pointer" }}
              onPress={() => socialPlatformFilter.set("all")}
              class={
                socialPlatformFilter() === "all"
                  ? "rounded-md bg-white dark:bg-[#252421] border border-[#E6E4DF] dark:border-[#32302C] px-2 py-0.5"
                  : "rounded-md border border-transparent px-2 py-0.5 hover:bg-[#EFECE7] dark:hover:bg-[#21201D]"
              }
            >
              <Text class="text-[11px] text-[#55524C] dark:text-[#C5C0B6]">全部平台</Text>
            </View>
            <Each of={subscribedPlatforms()}>
              {(pid) => {
                const badge = () => platformBadgeMeta(pid());
                const on = () => socialPlatformFilter() === pid();
                return (
                  <View
                    role="button"
                    style={{ cursor: "pointer" }}
                    onPress={() => socialPlatformFilter.set(pid())}
                    class={
                      on()
                        ? "rounded-md bg-white dark:bg-[#252421] border border-[#E6E4DF] dark:border-[#32302C] px-2 py-0.5"
                        : "rounded-md border border-transparent px-2 py-0.5 hover:bg-[#EFECE7] dark:hover:bg-[#21201D]"
                    }
                  >
                    <Text class="text-[11px] text-[#55524C] dark:text-[#C5C0B6]">
                      {badge().label}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
        {/* X Bookmarks Folder Filter Chips */}
        <If when={activeChannel().mode === "x_bookmarks" && xFolders().length > 0}>
          <View class="flex-row items-center flex-wrap gap-1 px-3.5 py-1.5 border-b border-black/[0.045] dark:border-white/[0.05]">
            <View
              role="button"
              style={{ cursor: "pointer" }}
              onPress={() => void selectChannel({ mode: "x_bookmarks", label: "X 书签" })}
              class={
                activeChannel().mode === "x_bookmarks" && !(activeChannel() as { folder?: string }).folder
                  ? "rounded-md bg-white dark:bg-[#252421] border border-[#E6E4DF] dark:border-[#32302C] px-2 py-0.5"
                  : "rounded-md border border-transparent px-2 py-0.5 hover:bg-[#EFECE7] dark:hover:bg-[#21201D]"
              }
            >
              <Text class="text-[11px] text-[#55524C] dark:text-[#C5C0B6]">全部文件夹</Text>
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
                        ? "rounded-md bg-white dark:bg-[#252421] border border-[#E6E4DF] dark:border-[#32302C] px-2 py-0.5"
                        : "rounded-md border border-transparent px-2 py-0.5 hover:bg-[#EFECE7] dark:hover:bg-[#21201D]"
                    }
                  >
                    <Text class="text-[11px] text-[#55524C] dark:text-[#C5C0B6]">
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
        <Scroll class="flex-1" contentClass="py-1.5 pb-10">
            <If
              when={visibleArticles().length > 0}
              else={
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
                            ? "点击右上角「找博主」订阅 X / 微博 / Bluesky / 即刻"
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
                          class="rounded-lg bg-[#181715] dark:bg-[#F5F4F0] hover:opacity-90 active:opacity-75 px-3.5 py-1.5"
                        >
                          <Text class="text-[12px] font-medium text-white dark:text-[#181715]">
                            配置 X 书签同步
                          </Text>
                        </View>
                      </If>
                    </SipEmptyState>
                  }
                >
                  <SipListSkeleton rows={6} />
                </If>
              }
            >
              <Each of={visibleArticles()}>
                {(item) => {
                  const selected = () => selectedArticleId() === item().id;
                  const sMeta = () => parseSocialMeta(item().socialMetaJson);
                  const isSingleSocialAuthor = () => {
                    const ch = activeChannel();
                    return ch.mode === "social" && Boolean(ch.feedId);
                  };
                  const cleanSummary = () => {
                    const m = sMeta();
                    if (m) {
                      return extractSocialPlainText(
                        stripLegacyQuotedTail(item().summary || item().contentHtml || "", Boolean(m.quoted))
                      );
                    }
                    return item().origin === "obsidian"
                      ? item().summary.replace(/\[([^\]]+)\]\([^)]*(?:\)|$)/g, "$1").replace(/<\/?mark\b[^>]*>/gi, "")
                      : item().summary;
                  };
                  const thumbInfo = () => {
                    const m = sMeta();
                    if (m) return extractSocialThumbnail(item(), m);
                    return item().image ? { url: item().image!, kind: "image" as const, extraCount: 0 } : null;
                  };
                  const linkDomain = () => sMeta()?.linkCard?.domain || sMeta()?.links?.[0]?.domain || "";
                  const hasVideo = () => Boolean(sMeta()?.video || item().videoUrl);
                  return (
                    <View class="px-2 py-0.5">
                      <View
                        onPress={() => void openArticle(item().id)}
                        onContextMenu={(e) => {
                          if (item().origin !== "x_bookmark") return;
                          const art = item();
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
                        }}
                        role="button"
                        class={
                          selected()
                            ? "rounded-xl bg-white dark:bg-[#232220] border border-[#E6E4DF] dark:border-[#32302C] px-3"
                            : "rounded-xl border border-transparent hover:bg-[#F2F1ED] dark:hover:bg-[#1E1D1B] px-3"
                        }
                        style={{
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
                                      class="rounded-full bg-[#E96F1A] dark:bg-[#FFA45C]"
                                      style={{ width: 5, height: 5, flexShrink: 0 }}
                                    />
                                  </If>
                                  <Text
                                    class={
                                      selected()
                                        ? "line-clamp-1 text-[11px] font-medium text-[#AF490C] dark:text-[#FFA45C] flex-1 min-w-0"
                                        : "line-clamp-1 text-[11px] font-medium text-[#7E7A74] dark:text-[#96928B] flex-1 min-w-0"
                                    }
                                  >
                                    {item().sourceName}
                                  </Text>
                                </View>
                              }
                            >
                              <View class="flex-row items-center gap-2 flex-1 min-w-0">
                                <If when={!isSingleSocialAuthor()}>
                                  <SocialAvatar
                                    avatar={sMeta()!.avatar}
                                    author={sMeta()!.author || item().sourceName}
                                    platform={sMeta()!.platform}
                                    size={20}
                                    ringBgClass={
                                      selected()
                                        ? "border-white dark:border-[#232220]"
                                        : "border-[#FAF9F7] dark:border-[#141413]"
                                    }
                                  />
                                </If>
                                <Text
                                  class={
                                    selected()
                                      ? "line-clamp-1 text-[11.5px] font-medium text-[#AF490C] dark:text-[#FFA45C] flex-1 min-w-0"
                                      : "line-clamp-1 text-[11.5px] font-medium text-[#6B6761] dark:text-[#ABA69E] flex-1 min-w-0"
                                  }
                                >
                                  {isSingleSocialAuthor()
                                    ? `${platformBadgeMeta(sMeta()!.platform).label}${sMeta()!.isRepost ? " · 转发" : ""}`
                                    : sMeta()!.author || item().sourceName}
                                </Text>
                              </View>
                            </If>
                            <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                              <If when={Boolean(sMeta()) && !item().isRead}>
                                <View
                                  class="rounded-full bg-[#E96F1A] dark:bg-[#FFA45C]"
                                  style={{ width: 5, height: 5 }}
                                />
                              </If>
                              <If when={item().isBookmarked}>
                                <Ico
                                  icon={Bookmark}
                                  size={10}
                                  class={SIP_ACCENT.text}
                                />
                              </If>
                              <Text class="text-[11px] text-[#A29E97]">
                                {formatRelativeTime(item().publishedTs)}
                              </Text>
                            </View>
                          </View>

                          {/* Title + Optional Summary + Crisp Framed Thumbnail */}
                          <View class="flex-row gap-2.5 items-start">
                            <View class="flex-1 gap-1">
                              <Text
                                class={
                                  item().isRead && !selected()
                                    ? "line-clamp-2 text-[13.5px] leading-[19.5px] text-[#6B6862] dark:text-[#9A968F]"
                                    : "line-clamp-2 text-[13.5px] leading-[19.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]"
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
                                <Text class="line-clamp-1 text-[11px] leading-[15px] text-[#9A968F] dark:text-[#78746E]">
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
                                <Text class="line-clamp-2 text-[12px] leading-[17px] text-[#8E8A84] dark:text-[#7F7B75]">
                                  {cleanSummary()}
                                </Text>
                              </If>
                              <If when={Boolean(sMeta()?.quoted) || Boolean(linkDomain()) || (hasVideo() && !thumbInfo())}>
                                <Text class="line-clamp-1 text-[11px] text-[#9A968F] dark:text-[#78746E] pt-0.5">
                                  {[
                                    sMeta()?.quoted
                                      ? `↳ ${sMeta()!.quoted!.author || sMeta()!.quoted!.handle}`
                                      : "",
                                    linkDomain(),
                                    hasVideo() && !thumbInfo() ? "▶ 视频" : "",
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </Text>
                              </If>
                              <If
                                when={
                                  item().origin === "obsidian" ||
                                  (item().highlightCount ?? 0) > 0 ||
                                  (item().origin !== "social" && (item().labels?.length ?? 0) > 0)
                                }
                              >
                                <View class="flex-row items-center flex-wrap gap-1.5 pt-0.5">
                                  <If when={item().origin === "obsidian"}>
                                    <View class="flex-row items-center gap-1 rounded bg-[#F1EFEA] dark:bg-[#252420] px-1.5 py-0.5">
                                      <Ico icon={FolderSync} size={9.5} class="text-[#7E7A74]" />
                                      <Text class="text-[10px] text-[#6E6B65] dark:text-[#9C978E]">
                                        本地
                                        {(item().readingMinutes ?? 0) > 0
                                          ? ` · ${item().readingMinutes}m`
                                          : ""}
                                      </Text>
                                    </View>
                                  </If>
                                  <If when={(item().highlightCount ?? 0) > 0}>
                                    <View class="flex-row items-center gap-0.5 rounded bg-[#FEF3C7] dark:bg-[#3A2E14] px-1.5 py-0.5">
                                      <Ico
                                        icon={Highlighter}
                                        size={9.5}
                                        class="text-[#B45309] dark:text-[#FBBF24]"
                                      />
                                      <Text class="text-[10px] font-medium text-[#B45309] dark:text-[#FBBF24]">
                                        {item().highlightCount}
                                      </Text>
                                    </View>
                                  </If>
                                  <If when={item().origin !== "social"}>
                                    <Each of={(item().labels ?? []).slice(0, 3)}>
                                      {(lb) => (
                                        <View class="rounded bg-[#EFECE5] dark:bg-[#252420] px-1.5 py-0.5">
                                          <Text class="text-[10px] text-[#6E6B65] dark:text-[#A39E95]">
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
                                !isCompact() &&
                                sipSettings().showThumbnails &&
                                Boolean(thumbInfo())
                              }
                            >
                              <View
                                class="rounded-lg overflow-hidden border border-[#EAE8E3] dark:border-[#2E2D2A] bg-[#F2F1ED] dark:bg-[#232220] relative"
                                style={{ width: 56, height: 56, flexShrink: 0 }}
                              >
                                <Image
                                  src={thumbInfo()!.url}
                                  class="object-cover"
                                  style={{ width: 56, height: 56 }}
                                />
                                <If when={thumbInfo()!.kind === "video"}>
                                  <View
                                    class="absolute inset-0 items-center justify-center"
                                    style={{ backgroundColor: "rgba(18, 17, 15, 0.28)" }}
                                  >
                                    <View
                                      class="rounded-full items-center justify-center"
                                      style={{ width: 22, height: 22, backgroundColor: "rgba(24, 23, 21, 0.72)" }}
                                    >
                                      <Ico icon={Play} size={11} class="text-white" />
                                    </View>
                                  </View>
                                </If>
                                <If when={thumbInfo()!.kind === "image" && thumbInfo()!.extraCount > 0}>
                                  <View class="absolute right-0.5 bottom-0.5 rounded bg-black/65 px-1">
                                    <Text class="text-[9px] text-white font-medium">{`+${thumbInfo()!.extraCount}`}</Text>
                                  </View>
                                </If>
                                <If when={thumbInfo()!.kind === "quoted"}>
                                  <View class="absolute right-0.5 bottom-0.5 rounded bg-black/65 px-1">
                                    <Text class="text-[9px] text-white font-medium">↳</Text>
                                  </View>
                                </If>
                              </View>
                            </If>
                          </View>
                        </View>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </If>
        </Scroll>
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
                      class="rounded-lg bg-[#181715] dark:bg-[#F5F4F0] hover:opacity-90 active:opacity-75 px-3.5 py-1.5"
                    >
                      <Text class="text-[12px] font-medium text-white dark:text-[#181715]">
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
              footer={<If when={moreEpisodes()}><View role="button" class="py-4 items-center" onPress={()=>void loadOlderEpisodes()}>
                <Text class="text-[12px] text-[#827C75]">{pagingEpisodes()?"加载中…":"加载更多"}</Text>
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
                          ? "rounded-xl bg-white dark:bg-[#232220] border border-[#E6E4DF] dark:border-[#32302C] px-3"
                          : "rounded-xl border border-transparent hover:bg-[#F2F1ED] dark:hover:bg-[#1E1D1B] px-3"
                      }
                      style={{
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
                                  : "text-[#8E8A84]"
                              }
                            />
                            <Text
                              class={
                                selected()
                                  ? "line-clamp-1 text-[11px] font-medium text-[#AF490C] dark:text-[#FFA45C] flex-1"
                                  : "line-clamp-1 text-[11px] font-medium text-[#7E7A74] dark:text-[#96928B] flex-1"
                              }
                            >
                              {ep().showTitle || "单集"}
                            </Text>
                          </View>
                          <If when={!selected()}>
                            <View testID={"queue-"+ep().id} role="button" accessibilityLabel="下一集播放" class="px-1 hover:bg-black/[0.06] rounded" onPress={()=>{
                              const item=ep();
                              if(upNext().some(e=>e.id===item.id))upNext.set(upNext().filter(e=>e.id!==item.id));
                              else enqueue({id:item.id,title:item.title},true);
                            }}>
                              <Text class="text-[11px] text-[#82796D] dark:text-[#C4BFB4]">{upNext().some(e=>e.id===ep().id)?"已排队":"＋待播"}</Text>
                            </View>
                          </If>
                          <Text class="text-[11px] text-[#A29E97]">
                            {formatRelativeTime(ep().published)}
                          </Text>
                        </View>

                        <View class="flex-row gap-2.5 items-start">
                          <View class="flex-1 gap-1">
                            <Text class="line-clamp-2 text-[13.5px] leading-[19.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                              {translatedTitles()[ep().id] || ep().title}
                            </Text>
                            <If
                              when={
                                Boolean(translatedTitles()[ep().id]) &&
                                translatedTitles()[ep().id] !== ep().title
                              }
                            >
                              <Text class="line-clamp-1 text-[11px] leading-[15px] text-[#9A968F] dark:text-[#78746E]">
                                {ep().title}
                              </Text>
                            </If>
                            <View class="flex-row items-center gap-2">
                              <If when={Boolean(ep().duration)}>
                                <Text class="text-[11px] font-mono text-[#8E8A84]">
                                  {formatDuration(ep().duration)}
                                </Text>
                              </If>
                              <If when={ep().hasTranscript}>
                                <Ico icon={Subtitles} size={11} class="text-[#7E7A74]" />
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
                              !isCompact() &&
                              sipSettings().showThumbnails &&
                              Boolean(ep().cover)
                            }
                          >
                            <View class="rounded-lg overflow-hidden border border-[#EAE8E3] dark:border-[#2E2D2A] bg-[#F2F1ED] dark:bg-[#232220]">
                              <Image
                                src={ep().cover!}
                                class="object-cover"
                                style={{ width: 62, height: 46 }}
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
