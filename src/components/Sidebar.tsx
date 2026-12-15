/**
 * [INPUT]: appStore 提供栏目开关、跨模态分组索引与明暗/主题切换函数。FeedGroups 提供头像、分组管理与统一重命名/移组弹窗入口。SIP_THEMES 提供五套主题快捷菜单。
 * [OUTPUT]: 探索发现和电子书架分列两组。电子书架隐藏角标。Sidebar 提供书房、跨模态分组、订阅整理台直达入口（侧栏工具按钮/「动态 · 整理」/分支与订阅右键）与五类订阅统一右键管理（刷新/标已读/重命名/移组/打开/复制/退订）与左下角明暗切换。语言决定字标。
 * [POS]: SipShell 左栏。五类订阅共用统一右键契约。书架接收文件拖入。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { SIP_ACCENT, SIP_BACKDROP, SIP_LAYOUT, SIP_THEMES } from "../utils/tokens";
import { Clipboard, colorScheme, computed, effect, locale, openUrl, Scroll, signal, Text, View } from "nsh";
import { sipApi } from "../api/client";
import { resolveSocialMediaUrl } from "../utils/socialMeta";
import {
  openSubscriptionManager,
  subscriptionActionState,
  SubscriptionMark,
  type SubscriptionActionTarget,
} from "./FeedGroups";
import { showFolderDialog } from "./SettingsObsidianPanel";
import { Input } from "nsh/base";
import { Menu, type MenuItem } from "nsh/desktop";
import {
  activeChannel,
  activeColorMode,
  activeTasks,
  activeThemeId,
  availableUpdate,
  commandOpen,
  groupIndex,
  deleteFeedFolder,
  deleteMediaShowById,
  deletePersonalFeedById,
  escapeDismissTick,
  feedFolders,
  highlights,
  loadCurrentStream,
  markSourceAllRead,
  moveObsidianSourceToFolder,
  notify,
  subscribedShows,
  obsidianSources,
  openDiscoverPage,
  openSettingsPage,
  personalFeeds,
  subscribedQiaomuSources,
  qiaomuSources,
  refreshSingleSource,
  renameFeedFolder,
  rssPersonalFeeds,
  selectChannel,
  setAppColorMode,
  setAppTheme,
  sidebarCollapsed,
  sidebarWidth,
  sipSettings,
  settingsSection,
  socialFeeds,
  toggleAppColorMode,
  toggleMuteSocialFeed,
  updateMediaShowMeta,
  updatePersonalFeedMeta,
  updateQiaomuSourceMeta,
  updateSipTypography,
  vocabBook,
} from "../store/appStore";
import {
  calibreModalOpen,
  importBooksViaPicker,
  importDroppedBookUris,
  openBookReader,
  openBookshelf,
  readingBooks,
  restoreStarterLibrary,
} from "../store/bookStore";
import { xBookmarkCount } from "../store/xBookmarks";
import {
  BarChart3,
  BookOpen,
  Bookmark,
  ChevronDown,
  ChevronRight,
  CommandIcon,
  Compass,
  Folder,
  FolderPlus,
  FolderSync,
  Globe,
  GraduationCap,
  Headphones,
  Highlighter,
  Ico,
  Inbox,
  Mail,
  MessageCircle,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Rss,
  Search,
  Settings,
  Shuffle,
  SlidersHorizontal,
  Sun,
  Tv,
} from "./Icons";
import { resolveFontFamily } from "../utils/fonts";
import { PLATFORM_ORDER, platformBadgeMeta } from "../utils/socialMeta";
import { PlatformIcon } from "./PlatformIcon";
import { SipBrewLogo } from "./SipArt";

const QIAOMU_DIVIDERS = ["微信公众号", "播客", "Newsletter", "博客与资讯"] as const;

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

export function Sidebar() {
  const qiaomuTreeOpen = signal(false);
  const personalTreeOpen = signal(false);
  const socialTreeOpen = signal(false);
  const mediaTreeOpen = signal(false);
  const booksTreeOpen = signal(false);
  const expandedDivider = signal<string | null>(null);
  const expandedFolders = signal<Record<string, boolean>>({});

  const renamingFolder = signal<string | null>(null);
  const renameFolderInput = signal("");

  const bookFileDragOver = signal(false);
  let lastEscTick = escapeDismissTick();

  effect(() => {
    const t = escapeDismissTick();
    if (t !== lastEscTick) {
      lastEscTick = t;
      renamingFolder.set(null);
    }
  });

  const runningGlobalTask = computed(
    () =>
      activeChannel().mode !== "settings"
        ? activeTasks().find((t) => !t.done && t.kind === "model") ?? null
        : null
  );
  const dueVocabCount = computed(() => vocabBook()?.stats.dueCount ?? 0);
  const ungroupedRssFeeds = computed(() => groupIndex().get("")?.feeds ?? []);
  const expandedSocialBuckets = signal<Record<string, boolean>>({});
  const mutedSocialSet = computed(() => new Set(sipSettings().mutedSocialFeedIds ?? []));
  const socialSidebarView = computed<"people" | "platform" | "group">(
    () => sipSettings().socialSidebarView ?? "people"
  );
  const socialPlatformBuckets = computed(() => {
    const map = new Map<string, typeof socialFeeds extends () => (infer T)[] ? T[] : never[]>();
    for (const f of socialFeeds()) {
      const pid = (f.platform || "rsshub").toLowerCase();
      const arr = map.get(pid) ?? [];
      arr.push(f);
      map.set(pid, arr);
    }
    const order = [...PLATFORM_ORDER] as string[];
    const extra = [...map.keys()].filter((k) => !order.includes(k)).sort();
    return [...order, ...extra]
      .filter((pid) => (map.get(pid)?.length ?? 0) > 0)
      .map((pid) => {
        const feeds = map.get(pid)!;
        const unread = feeds.reduce(
          (acc, f) => acc + (mutedSocialSet().has(f.id) ? 0 : Math.max(0, f.unreadCount || 0)),
          0
        );
        return { pid, badge: platformBadgeMeta(pid), feeds, unread };
      });
  });
  const socialTopicBuckets = computed(() => {
    const map = new Map<string, ReturnType<typeof socialFeeds>>();
    for (const f of socialFeeds()) {
      const g = (f.groupName || "").trim() || "未分组";
      const arr = map.get(g) ?? [];
      arr.push(f);
      map.set(g, arr);
    }
    return [...map.entries()].map(([name, feeds]) => ({
      name,
      feeds,
      unread: feeds.reduce(
        (acc, f) => acc + (mutedSocialSet().has(f.id) ? 0 : Math.max(0, f.unreadCount || 0)),
        0
      ),
    }));
  });

  const isHnChannelActive = () => {
    const ch = activeChannel();
    return ch.mode === "social" && ch.platform === "hn" && !ch.feedId;
  };

  function isSocialBucketExpanded(key: string): boolean {
    return expandedSocialBuckets()[key] === true;
  }

  function toggleSocialBucket(key: string) {
    expandedSocialBuckets.update((m) => ({ ...m, [key]: !(m[key] === true) }));
  }

  function cycleSocialSidebarView() {
    const cur = socialSidebarView();
    const next = cur === "people" ? "platform" : cur === "platform" ? "group" : "people";
    void updateSipTypography({ socialSidebarView: next });
  }

  function isFolderExpanded(name: string): boolean {
    return expandedFolders()[name] !== false;
  }

  function toggleFolderExpanded(name: string) {
    expandedFolders.update((map) => ({ ...map, [name]: !(map[name] !== false) }));
  }

  async function commitRenameFolder() {
    const oldName = renamingFolder();
    const nextName = renameFolderInput().trim();
    renamingFolder.set(null);
    renameFolderInput.set("");
    if (!oldName || !nextName || oldName === nextName) return;
    await renameFeedFolder(oldName, nextName);
  }

  function openFolderContextMenu(folderName: string, pos: { x: number; y: number }) {
    const items: MenuItem[] = [
      {
        label: "重命名分组",
        onSelect: () => {
          renamingFolder.set(folderName);
          renameFolderInput.set(folderName);
        },
      },
      {
        label: "删除分组（保留订阅）",
        onSelect: () => void deleteFeedFolder(folderName, false),
      },
      { type: "separator" },
      {
        label: "管理分组…",
        onSelect: () => openSubscriptionManager({ tab: "groups" }),
      },
    ];
    void Menu.popup(items, pos);
  }

  function openSubscriptionContextMenu(
    input:
      | { kind: "qiaomu"; source: ReturnType<typeof subscribedQiaomuSources>[number] }
      | { kind: "rss"; feed: ReturnType<typeof personalFeeds>[number] }
      | { kind: "social"; feed: ReturnType<typeof personalFeeds>[number] }
      | { kind: "show"; show: ReturnType<typeof subscribedShows>[number] }
      | { kind: "obsidian"; source: ReturnType<typeof obsidianSources>[number] },
    pos: { x: number; y: number }
  ) {
    const folders = feedFolders();
    let target: SubscriptionActionTarget;
    let curGroup = "";
    let openLinkUrl = "";

    if (input.kind === "qiaomu") {
      const s = input.source;
      target = {
        kind: "qiaomu",
        id: s.id,
        title: s.name,
        originalName: s.originalName || s.name,
        groupName: s.groupName || "",
      };
      curGroup = (s.groupName || "").trim();
      openLinkUrl = (s.siteUrl || "").trim();
    } else if (input.kind === "rss" || input.kind === "social") {
      const f = input.feed;
      target = {
        kind: input.kind,
        id: f.id,
        title: f.title,
        groupName: f.groupName || "",
      };
      curGroup = (f.groupName || "").trim();
      openLinkUrl = (f.siteUrl || f.url || "").trim();
    } else if (input.kind === "show") {
      const sh = input.show;
      target = { kind: "show", id: sh.id, title: sh.title };
      curGroup = "";
      // Resolve current group from subscribed show membership
      for (const f of folders) {
        if (groupIndex().get(f)?.shows.some((s) => s.id === sh.id)) {
          curGroup = f;
          break;
        }
      }
      target.groupName = curGroup;
      openLinkUrl = (sh.link || sh.feedUrl || "").trim();
    } else {
      const obs = input.source;
      target = {
        kind: "obsidian",
        id: obs.id,
        title: obs.name,
        groupName: obs.groupName || "",
      };
      curGroup = (obs.groupName || "").trim();
    }

    async function moveTo(folder: string) {
      if (target.kind === "qiaomu") {
        await updateQiaomuSourceMeta(target.id, { group: folder });
      } else if (target.kind === "rss" || target.kind === "social") {
        await updatePersonalFeedMeta(target.id, target.title, folder);
      } else if (target.kind === "show") {
        await updateMediaShowMeta(target.id, { group: folder });
      } else if (target.kind === "obsidian") {
        await moveObsidianSourceToFolder(target.id, folder);
      }
    }

    const moveItems: MenuItem[] = folders.map((folder) => ({
      label: `移至「${folder}」`,
      checked: curGroup === folder,
      onSelect: () => void moveTo(folder),
    }));
    if (curGroup) {
      moveItems.push({
        label: "移出分组",
        onSelect: () => void moveTo(""),
      });
    }

    const items: (MenuItem | false)[] = [
      {
        label: "立即刷新",
        onSelect: () => void refreshSingleSource(target.kind, target.id, target.title),
      },
      target.kind !== "show" && {
        label: "全部标为已读",
        onSelect: () =>
          void markSourceAllRead(
            target.kind === "rss" ? "personal" : (target.kind as "qiaomu" | "social" | "obsidian"),
            target.id,
            target.title
          ),
      },
      {
        label: "重命名…",
        onSelect: () => {
          if (input.kind === "obsidian") {
            showFolderDialog(input.source);
          } else {
            subscriptionActionState.set({ mode: "rename", target });
          }
        },
      },
      { type: "separator" },
      ...moveItems,
      {
        label: "新建分组并移入…",
        onSelect: () => subscriptionActionState.set({ mode: "new-folder", target }),
      },
      {
        label: "管理分组…",
        onSelect: () => openSubscriptionManager({ tab: "groups" }),
      },
      {
        label: "批量管理订阅…",
        onSelect: () => openSubscriptionManager({ tab: "subscriptions", kind: input.kind }),
      },
      ...(input.kind === "social"
        ? [
            { type: "separator" as const },
            {
              label: mutedSocialSet().has(input.feed.id)
                ? "恢复未读红点"
                : "静默（不计未读）",
              onSelect: () => void toggleMuteSocialFeed(input.feed.id),
            },
          ]
        : []),
      ...(openLinkUrl
        ? [
            { type: "separator" as const },
            {
              label: "在浏览器打开主页",
              onSelect: () => void openUrl(openLinkUrl),
            },
            {
              label: "复制源链接",
              onSelect: () =>
                void Clipboard.write({ text: openLinkUrl }).then(() => notify("已复制链接")),
            },
          ]
        : []),
      { type: "separator" },
      {
        label: "取消订阅",
        onSelect: () => {
          if (input.kind === "qiaomu") {
            void updateQiaomuSourceMeta(input.source.id, { subscribed: false });
          } else if (input.kind === "rss" || input.kind === "social") {
            void deletePersonalFeedById(input.feed.id);
          } else if (input.kind === "show") {
            void deleteMediaShowById(input.show.id);
          } else {
            showFolderDialog(input.source, true);
          }
        },
      },
    ];
    void Menu.popup(items, pos);
  }

  function NavRow(props: {
    testID?: string;
    label: string | (()=>string);
    icon: string;
    active: () => boolean;
    badge?: () => string;
    accentBadge?: boolean;
    indent?: number;
    subscription?: { id: string; title: string; cover?: string | null; avatarUrl?: string | null };
    onContextMenu?: (e: { pagePosition: { x: number; y: number } }) => void;
    onPress: () => void;
  }) {
    return (
      <View
        testID={props.testID}
        onPress={props.onPress}
        onContextMenu={props.onContextMenu}
        role="button"
        style={{
          minHeight: 31,
          paddingLeft: 10 + (props.indent ?? 0) * 12,
          cursor: "pointer",
        }}
        class={
          props.active()
            ? "flex-row items-center justify-between gap-1.5 rounded-lg bg-muted border border-transparent pr-2.5 py-1"
            : "flex-row items-center justify-between gap-1.5 rounded-lg border border-transparent pr-2.5 py-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:bg-black/[0.08] dark:active:bg-white/[0.12]"
        }
      >
        <View class="flex-row items-center gap-2 flex-1 min-w-0">
          <If when={props.subscription} else={
          <View style={{ flexShrink: 0 }}>
            <Ico
              icon={props.icon}
              size={14}
              class={
                props.active()
                  ? SIP_ACCENT.text
                  : "text-muted-foreground"
              }
            />
          </View>
          }>{item => {
            const resolvedCover = () => {
              const raw = item().cover || item().avatarUrl || null;
              return raw ? resolveSocialMediaUrl(raw, "image") : null;
            };
            return <SubscriptionMark id={item().id} title={item().title} cover={resolvedCover()} />;
          }}</If>
          <Text
            class={
              props.active()
                ? "line-clamp-1 text-[13px] leading-[20px] font-medium text-foreground flex-1 min-w-0"
                : "line-clamp-1 text-[13px] leading-[20px] font-medium text-muted-foreground flex-1 min-w-0"
            }
          >
            {typeof props.label === "function" ? props.label() : props.label}
          </Text>
        </View>
        <If when={props.badge && props.badge() !== ""}>
          <View
            style={{ flexShrink: 0 }}
            class={
              props.accentBadge
                ? "rounded-full bg-sip-dot/12 px-1.5 py-0.5"
                : "px-0.5"
            }
          >
            <Text
              class={
                props.accentBadge
                  ? "text-[10px] font-semibold text-sip-accent"
                  : "text-[11px] text-muted-foreground"
              }
            >
              {props.badge?.()}
            </Text>
          </View>
        </If>
      </View>
    );
  }

  function RailIconBtn(props: {
    icon: string;
    active: () => boolean;
    onPress: () => void;
    testID?: string;
  }) {
    return (
      <View
        testID={props.testID}
        onPress={props.onPress}
        role="button"
        style={{ width: 36, height: 36, cursor: "pointer" }}
        class={
          props.active()
            ? "rounded-xl bg-card border border-border items-center justify-center shadow-sm"
            : "rounded-xl border border-transparent hover:bg-accent active:opacity-75 items-center justify-center"
        }
      >
        <Ico
          icon={props.icon}
          size={16}
          class={
            props.active()
              ? SIP_ACCENT.text
              : "text-muted-foreground"
          }
        />
      </View>
    );
  }

  return (
    <If
      when={!sidebarCollapsed()}
      else={
        /* 80px Compact Icon-Only Navigation Rail framing macOS traffic lights cleanly with Native Sidebar Vibrancy */
        <View
          macos={SIP_BACKDROP.sidebar}
          class="bg-white/[0.14] dark:bg-black/[0.22] border-r border-border flex-col items-center justify-between"
          style={{ width: SIP_LAYOUT.COLLAPSED_RAIL_W, flexShrink: 0 }}
        >
          <View class="w-full items-center">
            <View desktop={{ windowDrag: true }} class="w-full" style={{ height: SIP_LAYOUT.TITLEBAR_SAFE_H }} />
            <View class="items-center gap-2 pb-3 border-b border-border w-full">
              <View
                onPress={() => sidebarCollapsed.set(false)}
                role="button"
                style={{ cursor: "pointer" }}
                class="active:opacity-75"
              >
                <SipBrewLogo size={24} />
              </View>
              <RailIconBtn
                testID="sidebar-expand-btn"
                icon={PanelLeftOpen}
                active={() => false}
                onPress={() => sidebarCollapsed.set(false)}
              />
              <RailIconBtn
                icon={CommandIcon}
                active={() => commandOpen()}
                onPress={() => commandOpen.set(true)}
              />
            </View>
          </View>

          <Scroll class="flex-1 w-full" contentClass="items-center gap-1 py-3">
            <RailIconBtn
              icon={Inbox}
              active={() => {
                const ch = activeChannel();
                return ch.mode === "qiaomu" && !ch.divider && !ch.sourceId;
              }}
              onPress={() => void selectChannel({ mode: "qiaomu", label: "今日精选" })}
            />
            <RailIconBtn
              icon={Sun}
              active={() => activeChannel().mode === "recommend"}
              onPress={() => void selectChannel({ mode: "recommend", label: "为你推荐" })}
            />
            <RailIconBtn
              icon={Shuffle}
              active={() => activeChannel().mode === "walk"}
              onPress={() => void selectChannel({ mode: "walk", label: "随机漫步" })}
            />
            <RailIconBtn
              icon={Compass}
              active={() => activeChannel().mode === "discover"}
              onPress={() => openDiscoverPage()}
            />
            <RailIconBtn
              icon={BookOpen}
              active={() =>
                activeChannel().mode === "books" || activeChannel().mode === "book-reader"
              }
              onPress={() => openBookshelf("all")}
            />
            <RailIconBtn
              icon={Bookmark}
              active={() => activeChannel().mode === "bookmarks"}
              onPress={() => void selectChannel({ mode: "bookmarks", label: "收藏夹" })}
            />
            <If when={sipSettings().showXBookmarks !== false}>
              <RailIconBtn
                icon={MessageCircle}
                active={() => activeChannel().mode === "x_bookmarks"}
                onPress={() => void selectChannel({ mode: "x_bookmarks", label: "X 书签" })}
              />
            </If>

            <If when={sipSettings().showVocab}>
              <RailIconBtn
                icon={GraduationCap}
                active={() => activeChannel().mode === "vocab"}
                onPress={() => void selectChannel({ mode: "vocab", label: "生词与闪卡" })}
              />
            </If>
            <If when={sipSettings().showHighlights}>
              <RailIconBtn
                icon={Highlighter}
                active={() => activeChannel().mode === "highlights"}
                onPress={() => void selectChannel({ mode: "highlights", label: "金句与海报" })}
              />
            </If>
            <If when={sipSettings().showStats !== false}>
              <RailIconBtn
                icon={BarChart3}
                active={() => activeChannel().mode === "stats"}
                onPress={() => void selectChannel({ mode: "stats", label: "学习统计" })}
              />
            </If>
            <View class="w-6 my-1 border-t border-border" />
            <RailIconBtn
              icon={Folder}
              active={() => activeChannel().mode === "personal"}
              onPress={() => {
                sidebarCollapsed.set(false);
                personalTreeOpen.set(true);
              }}
            />
            <If when={sipSettings().showSocial !== false}>
              <RailIconBtn
                icon={MessageCircle}
                active={() => activeChannel().mode === "social"}
                onPress={() => void selectChannel({ mode: "social", label: "全部动态" })}
              />
            </If>
            <RailIconBtn
              icon={Tv}
              active={() => activeChannel().mode === "media"}
              onPress={() => void selectChannel({ mode: "media", label: "全部音视频" })}
            />
          </Scroll>

          <View class="w-full items-center gap-1 py-2.5 border-t border-border">
            <RailIconBtn
              testID="sidebar-collapsed-color-mode-btn"
              icon={colorScheme() === "dark" ? Sun : Moon}
              active={() => false}
              onPress={() => void toggleAppColorMode()}
            />
            <RailIconBtn
              icon={Settings}
              active={() => activeChannel().mode === "settings"}
              onPress={() => openSettingsPage(availableUpdate() ? "about" : settingsSection())}
            />
          </View>
        </View>
      }
    >
      <View
        macos={SIP_BACKDROP.sidebar}
        class="bg-white/[0.14] dark:bg-black/[0.22] flex-col relative"
        style={{ width: sidebarWidth(), flexShrink: 0 }}
      >
        {/* Traffic-Light Safe Drag Strip aligned to titleBar.height (36px) */}
        <View desktop={{ windowDrag: true }} style={{ height: SIP_LAYOUT.TITLEBAR_SAFE_H }} />

        {/* Serene Brand Header: Logo + Sip on left, only 2 quiet icons (Search / Collapse) on right */}
        <View class="px-3.5 pb-2.5">
          <View class="flex-row items-center justify-between" style={{ height: 30 }}>
            <View class="flex-row items-center gap-2">
              <SipBrewLogo size={22} />
              <If when={/^en(?:[-_]|$)/i.test(locale())} else={
                <Text testID="brand-zh" style={{fontFamily:resolveFontFamily("Zhuque Fangsong"),fontSize:18.5,fontWeight:"600",position:"relative",top:-1.5}}
                  class="text-foreground">细品</Text>
              }>
                <Text testID="brand-en" style={{fontFamily:"Arial Rounded MT Bold",fontSize:19,fontWeight:"700"}}
                  class="text-foreground">Sip</Text>
              </If>
            </View>
            <View class="flex-row items-center gap-0.5">
              <View
                testID="sidebar-cmd-btn"
                onPress={() => commandOpen.set(true)}
                role="button"
                style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
                class="items-center justify-center rounded-md hover:bg-black/[0.055] dark:hover:bg-white/[0.08] active:opacity-75"
              >
                <Ico icon={Search} size={13.5} class="text-muted-foreground" />
              </View>
              <View
                testID="sidebar-collapse-btn"
                onPress={() => {
                  sidebarCollapsed.set(true);
                }}
                role="button"
                style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
                class="items-center justify-center rounded-md hover:bg-black/[0.055] dark:hover:bg-white/[0.08] active:opacity-75"
              >
                <Ico icon={PanelLeftClose} size={13.5} class="text-muted-foreground" />
              </View>
            </View>
          </View>
        </View>

        {/* Scrollable Calmly Grouped Rail (Things 3 / Apple Books rhythm) */}
        <Scroll class="flex-1" contentClass="px-2.5 pt-1 pb-3 gap-4">
          {/* Group 1: 每日阅读与随机漫步 */}
          <View class="gap-0.5">
            <NavRow
              label="今日精选"
              icon={Inbox}
              active={() => {
                const ch = activeChannel();
                return ch.mode === "qiaomu" && !ch.divider && !ch.sourceId;
              }}
              onPress={() => void selectChannel({ mode: "qiaomu", label: "今日精选" })}
            />
            <NavRow
              label="为你推荐"
              icon={Sun}
              active={() => activeChannel().mode === "recommend"}
              onPress={() => void selectChannel({ mode: "recommend", label: "为你推荐" })}
            />
            <NavRow
              label="随机漫步"
              icon={Shuffle}
              active={() => activeChannel().mode === "walk"}
              onPress={() => void selectChannel({ mode: "walk", label: "随机漫步" })}
            />
            <NavRow label="探索发现" icon={Compass} active={()=>activeChannel().mode === "discover"}
              onPress={()=>openDiscoverPage()}/>
          </View>

          {/* 书房 */}
          <View class="gap-0.5">
            <Text class="px-2.5 pb-1 text-[10.5px] font-medium tracking-wider text-muted-foreground">
              书房
            </Text>
            <View
              onFileDragEnter={() => bookFileDragOver.set(true)}
              onFileDragLeave={() => bookFileDragOver.set(false)}
              onFileDrop={(e) => {
                bookFileDragOver.set(false);
                void (async () => {
                  const imported = await importDroppedBookUris(e.uris);
                  if (imported.added === 1 && imported.firstBook) {
                    await openBookReader(imported.firstBook.id);
                  } else if (imported.added > 1) {
                    openBookshelf("all");
                  }
                })();
              }}
              class={
                bookFileDragOver()
                  ? "rounded-lg border border-sip-dot bg-sip-dot/10"
                  : "rounded-lg border border-transparent"
              }
            >
              <NavRow
                label={bookFileDragOver() ? "松开导入电子书架" : "电子书架"}
                icon={BookOpen}
                active={() => {
                  const ch = activeChannel();
                  return (
                    (ch.mode === "books" && (!ch.filter || ch.filter === "all")) ||
                    ch.mode === "book-reader"
                  );
                }}
                onContextMenu={(e) => {
                  const items: MenuItem[] = [
                    { label: "导入本地书籍…", onSelect: () => void importBooksViaPicker() },
                    { label: "从 Calibre 书库添加…", onSelect: () => calibreModalOpen.set(true) },
                    { label: "发现图书（Hacker Books / Gutenberg）", onSelect: () => openDiscoverPage("books") },
                    { type: "separator" },
                    {
                      label: booksTreeOpen() ? "收起「在读」快捷列表" : "展开「在读」快捷列表",
                      onSelect: () => booksTreeOpen.update((v) => !v),
                    },
                    { label: "恢复 6 本公版示例书", onSelect: () => void restoreStarterLibrary() },
                  ];
                  void Menu.popup(items, e.pagePosition);
                }}
                onPress={() => openBookshelf("all")}
              />
            </View>
            {/* Opt-in collapsible Currently Reading list (hidden by default to keep Sidebar calm) */}
            <If when={booksTreeOpen() && readingBooks().length > 0}>
              <View class="gap-0.5 pl-1">
                <Each of={readingBooks().slice(0, 3)}>
                  {(bk) => (
                    <NavRow
                      label={bk().title}
                      icon={BookOpen}
                      indent={1}
                      badge={() => `${Math.round((bk().progressFraction || 0) * 100)}%`}
                      active={() => {
                        const ch = activeChannel();
                        return ch.mode === "book-reader" && ch.bookId === bk().id;
                      }}
                      onPress={() => void openBookReader(bk().id)}
                    />
                  )}
                </Each>
              </View>
            </If>
            <NavRow
              label="收藏夹"
              icon={Bookmark}
              active={() => activeChannel().mode === "bookmarks"}
              onPress={() => void selectChannel({ mode: "bookmarks", label: "收藏夹" })}
            />
            <If when={sipSettings().showXBookmarks !== false}>
              <NavRow
                testID="sidebar-x-bookmarks-btn"
                label="X 书签"
                icon={MessageCircle}
                badge={() => (xBookmarkCount() > 0 ? String(xBookmarkCount()) : "")}
                active={() => activeChannel().mode === "x_bookmarks"}
                onContextMenu={(e) => {
                  const items: MenuItem[] = [
                    {
                      label: "X 书签同步设置…",
                      onSelect: () => openSettingsPage("x_bookmarks"),
                    },
                  ];
                  void Menu.popup(items, e.pagePosition);
                }}
                onPress={() => void selectChannel({ mode: "x_bookmarks", label: "X 书签" })}
              />
            </If>
              <If when={sipSettings().showVocab}>
                <NavRow
                  label="生词本"
                  icon={GraduationCap}
                  badge={() => (dueVocabCount() > 0 ? `${dueVocabCount()} 待复习` : "")}
                  accentBadge={dueVocabCount() > 0}
                  active={() => activeChannel().mode === "vocab"}
                  onPress={() => void selectChannel({ mode: "vocab", label: "生词与闪卡" })}
                />
              </If>
              <If when={sipSettings().showHighlights}>
                <NavRow
                  label="金句"
                  icon={Highlighter}
                  badge={() => (highlights().length > 0 ? String(highlights().length) : "")}
                  active={() => activeChannel().mode === "highlights"}
                  onPress={() => void selectChannel({ mode: "highlights", label: "金句与海报" })}
                />
              </If>
              <If when={sipSettings().showStats !== false}>
                <NavRow
                  testID="sidebar-stats-btn"
                  label="学习统计"
                  icon={BarChart3}
                  active={() => activeChannel().mode === "stats"}
                  onPress={() => void selectChannel({ mode: "stats", label: "学习统计" })}
                />
              </If>
          </View>

          {/* 订阅 */}
          <View class="gap-0.5">
            <View class="flex-row items-center justify-between px-2.5 pb-1">
              <Text class="text-[10px] font-semibold tracking-wider text-muted-foreground">订阅</Text>
              <View class="flex-row items-center gap-0.5">
                <View
                  testID="sidebar-manage-subs-btn"
                  accessibilityLabel="批量管理订阅"
                  onPress={() => openSubscriptionManager({ tab: "subscriptions", kind: "all" })}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class="w-5 h-5 items-center justify-center rounded hover:bg-accent"
                >
                  <Ico icon={SlidersHorizontal} size={12} class="text-muted-foreground dark:text-muted-foreground" />
                </View>
                <View
                  testID="sidebar-new-folder-btn"
                  accessibilityLabel="管理分组"
                  onPress={() => openSubscriptionManager({ tab: "groups" })}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class="w-5 h-5 items-center justify-center rounded hover:bg-accent"
                >
                  <Ico icon={FolderPlus} size={12} class="text-muted-foreground dark:text-muted-foreground" />
                </View>
                <View
                  testID="sidebar-add-btn"
                  onPress={() => openDiscoverPage()}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class="w-5 h-5 items-center justify-center rounded hover:bg-accent"
                >
                  <Ico icon={Plus} size={12} class="text-muted-foreground dark:text-muted-foreground" />
                </View>
              </View>
            </View>

            {/* Cross-Modal Custom Folders (contains Qiaomu, RSS, Social, Shows, Obsidian) */}
            <Each of={feedFolders()}>
              {(folder) => {
                const members = () => groupIndex().get(folder());
                const folderFeeds = () => members()?.feeds ?? [];
                const folderSocials = () => members()?.socials ?? [];
                const folderQiaomu = () => members()?.qiaomu ?? [];
                const folderShows = () => members()?.shows ?? [];
                const folderObsidian = () => members()?.obsidian ?? [];
                const folderUnread = computed(
                  () =>
                    folderFeeds().reduce((sum, f) => sum + (f.unreadCount || 0), 0) +
                    folderSocials().reduce(
                      (sum, f) =>
                        sum + (mutedSocialSet().has(f.id) ? 0 : Math.max(0, f.unreadCount || 0)),
                      0
                    ) +
                    folderShows().reduce((sum, s) => sum + (s.unplayed || 0), 0) +
                    folderObsidian().reduce((sum, o) => sum + (o.unreadCount || 0), 0)
                );
                const isFolderActive = () => {
                  const ch = activeChannel();
                  return ch.mode === "personal" && ch.groupName === folder();
                };
                const totalMembers = () =>
                  folderFeeds().length +
                  folderSocials().length +
                  folderQiaomu().length +
                  folderShows().length +
                  folderObsidian().length;

                return (
                  <View class="gap-0.5">
                    <If
                      when={renamingFolder() === folder()}
                      else={
                        <View
                          onContextMenu={(e) => openFolderContextMenu(folder(), e.pagePosition)}
                          style={{ minHeight: 31, paddingLeft: 10, cursor: "pointer" }}
                          class={
                            isFolderActive()
                              ? "flex-row items-center justify-between gap-1.5 rounded-lg bg-muted border border-transparent pr-2.5 py-1"
                              : "flex-row items-center justify-between gap-1.5 rounded-lg border border-transparent pr-2.5 py-1 hover:bg-accent"
                          }
                        >
                          <View class="flex-row items-center gap-1.5 flex-1 min-w-0">
                            <View
                              onPress={() => toggleFolderExpanded(folder())}
                              role="button"
                              style={{ cursor: "pointer", flexShrink: 0 }}
                              class="p-0.5"
                            >
                              <Ico
                                icon={isFolderExpanded(folder()) ? ChevronDown : ChevronRight}
                                size={11}
                                class="text-muted-foreground"
                              />
                            </View>
                            <View
                              onPress={() =>
                                void selectChannel({
                                  mode: "personal",
                                  groupName: folder(),
                                  label: folder(),
                                })
                              }
                              role="button"
                              class="flex-row items-center gap-2 flex-1 min-w-0"
                            >
                              <Ico
                                icon={Folder}
                                size={13.5}
                                class={
                                  isFolderActive()
                                    ? SIP_ACCENT.text
                                    : "text-muted-foreground"
                                }
                              />
                              <Text
                                class={
                                  isFolderActive()
                                    ? "line-clamp-1 text-[13px] leading-[20px] font-medium text-foreground flex-1 min-w-0"
                                    : "line-clamp-1 text-[13px] leading-[20px] font-medium text-muted-foreground flex-1 min-w-0"
                                }
                              >
                                {folder()}
                              </Text>
                            </View>
                          </View>
                          <If when={folderUnread() > 0 || totalMembers() > 0}>
                            <Text class="text-[11px] text-muted-foreground" style={{ flexShrink: 0 }}>
                              {folderUnread() > 0 ? folderUnread() : totalMembers()}
                            </Text>
                          </If>
                        </View>
                      }
                    >
                      <View class="ml-2.5 mr-1.5 my-0.5 flex-row items-center gap-1 rounded-lg border border-sip-dot bg-card px-2 py-1">
                        <Input
                          value={renameFolderInput()}
                          autoFocus
                          onChange={(e) => renameFolderInput.set(e.value)}
                          onSubmit={() => void commitRenameFolder()}
                          onBlur={() => void commitRenameFolder()}
                          class="flex-1 text-[12px] text-foreground"
                        />
                      </View>
                    </If>

                    <If when={isFolderExpanded(folder())}>
                      <View class="gap-0.5">
                        <Each of={folderQiaomu()}>
                          {(src) => (
                            <NavRow
                              label={src().name}
                              icon={dividerIcon(src().divider)}
                              indent={1}
                              onContextMenu={(e) =>
                                openSubscriptionContextMenu({ kind: "qiaomu", source: src() }, e.pagePosition)
                              }
                              active={() => {
                                const ch = activeChannel();
                                return ch.mode === "qiaomu" && ch.sourceId === src().id;
                              }}
                              onPress={() =>
                                void selectChannel({
                                  mode: "qiaomu",
                                  sourceId: src().id,
                                  label: src().name,
                                })
                              }
                            />
                          )}
                        </Each>
                        <Each of={folderFeeds()}>
                          {(feed) => (
                            <NavRow
                              label={feed().title}
                              icon={Rss}
                              indent={1}
                              subscription={feed()}
                              onContextMenu={(e) =>
                                openSubscriptionContextMenu({ kind: "rss", feed: feed() }, e.pagePosition)
                              }
                              badge={() => (feed().unreadCount > 0 ? String(feed().unreadCount) : "")}
                              active={() => {
                                const ch = activeChannel();
                                return ch.mode === "personal" && ch.feedId === feed().id;
                              }}
                              onPress={() =>
                                void selectChannel({
                                  mode: "personal",
                                  feedId: feed().id,
                                  label: feed().title,
                                })
                              }
                            />
                          )}
                        </Each>
                        <Each of={folderSocials()}>
                          {(feed) => (
                            <NavRow
                              label={feed().title}
                              icon={MessageCircle}
                              indent={1}
                              subscription={feed()}
                              onContextMenu={(e) =>
                                openSubscriptionContextMenu({ kind: "social", feed: feed() }, e.pagePosition)
                              }
                              badge={() =>
                                !mutedSocialSet().has(feed().id) && feed().unreadCount > 0
                                  ? String(feed().unreadCount)
                                  : ""
                              }
                              active={() => {
                                const ch = activeChannel();
                                return ch.mode === "social" && ch.feedId === feed().id;
                              }}
                              onPress={() =>
                                void selectChannel({
                                  mode: "social",
                                  feedId: feed().id,
                                  label: feed().title,
                                })
                              }
                            />
                          )}
                        </Each>
                        <Each of={folderShows()}>
                          {(show) => (
                            <NavRow
                              label={show().title}
                              icon={show().kind === "youtube" ? Tv : Headphones}
                              indent={1}
                              subscription={show()}
                              onContextMenu={(e) =>
                                openSubscriptionContextMenu({ kind: "show", show: show() }, e.pagePosition)
                              }
                              badge={() => (show().unplayed > 0 ? String(show().unplayed) : "")}
                              active={() => {
                                const ch = activeChannel();
                                return ch.mode === "media" && ch.showId === show().id;
                              }}
                              onPress={() =>
                                void selectChannel({
                                  mode: "media",
                                  showId: show().id,
                                  label: show().title,
                                })
                              }
                            />
                          )}
                        </Each>
                        <Each of={folderObsidian()}>
                          {(source) => (
                            <NavRow
                              label={() => source().name}
                              icon={FolderSync}
                              indent={1}
                              badge={() => (source().unreadCount > 0 ? String(source().unreadCount) : "")}
                              onContextMenu={(e) =>
                                openSubscriptionContextMenu(
                                  { kind: "obsidian", source: source() },
                                  e.pagePosition
                                )
                              }
                              active={() => {
                                const ch = activeChannel();
                                return ch.mode === "obsidian" && ch.sourceId === source().id;
                              }}
                              onPress={() =>
                                void selectChannel({
                                  mode: "obsidian",
                                  sourceId: source().id,
                                  label: source().name,
                                })
                              }
                            />
                          )}
                        </Each>
                        <If when={totalMembers() === 0}>
                          <Text class="pl-7 py-1 text-[11px] text-muted-foreground">
                            右键任意订阅可移入此组
                          </Text>
                        </If>
                      </View>
                    </If>
                  </View>
                );
              }}
            </Each>

            {/* Branch 1: 乔木精选 */}
            <View
              onPress={() => qiaomuTreeOpen.update((v) => !v)}
              onContextMenu={(e) =>
                void Menu.popup(
                  [
                    {
                      label: "批量管理「乔木精选」订阅…",
                      onSelect: () => openSubscriptionManager({ tab: "subscriptions", kind: "qiaomu" }),
                    },
                  ],
                  e.pagePosition
                )
              }
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center justify-between rounded-lg px-2.5 py-1.5 hover:bg-accent"
            >
              <View class="flex-row items-center gap-2">
                <Ico
                  icon={qiaomuTreeOpen() ? ChevronDown : ChevronRight}
                  size={12}
                  class="text-muted-foreground"
                />
                <Text class="text-[13px] leading-[20px] text-muted-foreground">
                  乔木精选
                </Text>
              </View>
              <Text class="text-[11px] text-muted-foreground">{subscribedQiaomuSources().length || ""}</Text>
            </View>
            <If when={qiaomuTreeOpen()}>
              <View class="gap-0.5">
                <Each of={QIAOMU_DIVIDERS}>
                  {(div) => {
                    const isExpanded = () => expandedDivider() === div();
                    const subSources = computed(() =>
                      subscribedQiaomuSources().filter((s) => s.divider === div())
                    );
                    const totalCatalogCount = computed(
                      () => qiaomuSources().filter((s) => s.divider === div()).length
                    );
                    return (
                      <View class="gap-0.5">
                        <View class="flex-row items-center">
                          <View class="flex-1 min-w-0">
                            <NavRow
                              label={div()}
                              icon={dividerIcon(div())}
                              indent={1}
                              onContextMenu={(e) => {
                                const divName = div();
                                void Menu.popup(
                                  [
                                    {
                                      label: `立即刷新「${divName}」`,
                                      onSelect: () => {
                                        void sipApi
                                          .syncQiaomu({ divider: divName, limit: 80 })
                                          .then((res) => {
                                            if (res.sources.length > 0) qiaomuSources.set(res.sources);
                                            if (activeChannel().mode === "qiaomu") {
                                              void loadCurrentStream(false);
                                            }
                                            notify(`已同步「${divName}」${res.sync.count} 篇内容`);
                                          })
                                          .catch((err) => notify(`同步失败：${String(err)}`, "error"));
                                      },
                                    },
                                    {
                                      label: `管理「${divName}」精选源…`,
                                      onSelect: () => openDiscoverPage("qiaomu", divName),
                                    },
                                  ],
                                  e.pagePosition
                                );
                              }}
                              active={() => {
                                const ch = activeChannel();
                                return ch.mode === "qiaomu" && ch.divider === div() && !ch.sourceId;
                              }}
                              badge={() =>
                                subSources().length > 0 ? String(subSources().length) : ""
                              }
                              onPress={() =>
                                void selectChannel({
                                  mode: "qiaomu",
                                  divider: div(),
                                  label: div(),
                                })
                              }
                            />
                          </View>
                          <If when={subSources().length > 0}>
                            <View
                              onPress={() =>
                                expandedDivider.set(isExpanded() ? null : div())
                              }
                              role="button"
                              style={{ cursor: "pointer" }}
                              class="px-1 py-1.5"
                            >
                              <Ico
                                icon={isExpanded() ? ChevronDown : ChevronRight}
                                size={11}
                                class="text-muted-foreground"
                              />
                            </View>
                          </If>
                        </View>
                        <If when={isExpanded()}>
                          <View class="gap-0.5">
                            <Each of={subSources()}>
                              {(src) => (
                                <NavRow
                                  label={src().name}
                                  icon={dividerIcon(src().divider)}
                                  indent={2}
                                  onContextMenu={(e) =>
                                    openSubscriptionContextMenu(
                                      { kind: "qiaomu", source: src() },
                                      e.pagePosition
                                    )
                                  }
                                  active={() => {
                                    const ch = activeChannel();
                                    return ch.mode === "qiaomu" && ch.sourceId === src().id;
                                  }}
                                  onPress={() =>
                                    void selectChannel({
                                      mode: "qiaomu",
                                      sourceId: src().id,
                                      label: src().name,
                                    })
                                  }
                                />
                              )}
                            </Each>
                            <If when={totalCatalogCount() > subSources().length}>
                              <View
                                onPress={() => openDiscoverPage("qiaomu", div())}
                                role="button"
                                style={{ cursor: "pointer", paddingLeft: 34 }}
                                class="pr-2.5 py-1 rounded-lg hover:bg-accent"
                              >
                                <Text class="text-[11px] text-muted-foreground">
                                  + 更多（目录共 {totalCatalogCount()} 个）
                                </Text>
                              </View>
                            </If>
                          </View>
                        </If>
                      </View>
                    );
                  }}
                </Each>
                {/* Built-in zero-subscription Hacker News entry */}
                <View
                  testID="sidebar-qiaomu-hn"
                  role="button"
                  style={{ minHeight: 31, paddingLeft: 22, cursor: "pointer" }}
                  onPress={() =>
                    void selectChannel({
                      mode: "social",
                      platform: "hn",
                      label: "Hacker News 速读",
                    })
                  }
                  class={
                    isHnChannelActive()
                      ? "flex-row items-center justify-between gap-1.5 rounded-lg bg-muted border border-transparent pr-2.5 py-1"
                      : "flex-row items-center justify-between gap-1.5 rounded-lg border border-transparent pr-2.5 py-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:bg-black/[0.08] dark:active:bg-white/[0.12]"
                  }
                >
                  <View class="flex-row items-center gap-2 flex-1 min-w-0">
                    <PlatformIcon platform="hn" size={14} variant="badge" />
                    <Text
                      class={
                        isHnChannelActive()
                          ? "line-clamp-1 text-[12.5px] font-medium text-foreground"
                          : "line-clamp-1 text-[12.5px] text-muted-foreground"
                      }
                    >
                      Hacker News 速读
                    </Text>
                  </View>
                </View>
              </View>
            </If>

            {/* Branch 2: 我的 RSS */}
            <View
              onPress={() => personalTreeOpen.update((v) => !v)}
              onContextMenu={(e) =>
                void Menu.popup(
                  [
                    {
                      label: "批量管理「我的 RSS」订阅…",
                      onSelect: () => openSubscriptionManager({ tab: "subscriptions", kind: "rss" }),
                    },
                  ],
                  e.pagePosition
                )
              }
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center justify-between rounded-lg px-2.5 py-1.5 hover:bg-accent"
            >
              <View class="flex-row items-center gap-2">
                <Ico
                  icon={personalTreeOpen() ? ChevronDown : ChevronRight}
                  size={12}
                  class="text-muted-foreground"
                />
                <Text class="text-[13px] leading-[20px] text-muted-foreground">
                  我的 RSS
                </Text>
              </View>
              <Text class="text-[11px] text-muted-foreground">{rssPersonalFeeds().length || ""}</Text>
            </View>
            <If when={personalTreeOpen()}>
              <View class="gap-0.5">
                <NavRow
                  label="全部个人订阅"
                  icon={Rss}
                  indent={1}
                  active={() => {
                    const ch = activeChannel();
                    return ch.mode === "personal" && !ch.feedId && !ch.groupName;
                  }}
                  onPress={() =>
                    void selectChannel({ mode: "personal", label: "全部个人订阅" })
                  }
                />

                {/* Ungrouped RSS Feeds */}
                <If
                  when={rssPersonalFeeds().length > 0}
                  else={
                    <View
                      onPress={() => openDiscoverPage()}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="ml-5 mr-2 my-1 rounded-md border border-dashed border-border px-2.5 py-1.5 hover:bg-accent"
                    >
                      <Text class="text-[11px] text-muted-foreground">+ 添加 RSS 或导入 OPML</Text>
                    </View>
                  }
                >
                  <Each of={ungroupedRssFeeds()}>
                    {(feed) => (
                      <NavRow
                        label={feed().title}
                        icon={Rss}
                        indent={1}
                        subscription={feed()}
                        onContextMenu={(e) =>
                          openSubscriptionContextMenu({ kind: "rss", feed: feed() }, e.pagePosition)
                        }
                        badge={() => (feed().unreadCount > 0 ? String(feed().unreadCount) : "")}
                        active={() => {
                          const ch = activeChannel();
                          return ch.mode === "personal" && ch.feedId === feed().id;
                        }}
                        onPress={() =>
                          void selectChannel({
                            mode: "personal",
                            feedId: feed().id,
                            label: feed().title,
                          })
                        }
                      />
                    )}
                  </Each>
                </If>
              </View>
            </If>

            {/* Branch: 动态（支持按人物 / 按平台 / 按主题分组自由切换） */}
            <If when={sipSettings().showSocial !== false}>
              <View
                onContextMenu={(e) =>
                  void Menu.popup(
                    [
                      {
                        label: "批量管理「动态」订阅…",
                        onSelect: () => openSubscriptionManager({ tab: "subscriptions", kind: "social" }),
                      },
                    ],
                    e.pagePosition
                  )
                }
                class="flex-row items-center justify-between gap-1 rounded-lg px-2.5 py-1.5 hover:bg-[#ECEAE5]/75 dark:hover:bg-[#1C1B19]"
              >
                <View
                  testID="sidebar-social-branch"
                  onPress={() => socialTreeOpen.update((v) => !v)}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class="flex-1 flex-row items-center gap-2 min-w-0"
                >
                  <Ico
                    icon={socialTreeOpen() ? ChevronDown : ChevronRight}
                    size={12}
                    class="text-muted-foreground"
                  />
                  <Text class="text-[13px] leading-[20px] text-muted-foreground">
                    动态
                  </Text>
                </View>
                <View class="flex-row items-center gap-1" style={{ flexShrink: 0 }}>
                  <View
                    testID="sidebar-social-manage-btn"
                    accessibilityLabel="批量管理动态订阅"
                    onPress={() => openSubscriptionManager({ tab: "subscriptions", kind: "social" })}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded px-1.5 py-0.5 bg-muted/70 hover:bg-accent active:opacity-75"
                  >
                    <Text class="text-[10px] font-medium text-muted-foreground">整理</Text>
                  </View>
                  <View
                    testID="sidebar-social-groupby-btn"
                    onPress={cycleSocialSidebarView}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded px-1.5 py-0.5 bg-muted/70 hover:bg-accent active:opacity-75"
                  >
                    <Text class="text-[10px] font-medium text-muted-foreground">
                      {socialSidebarView() === "platform"
                        ? "按平台"
                        : socialSidebarView() === "group"
                          ? "按主题"
                          : "按人物"}
                    </Text>
                  </View>
                  <Text class="text-[11px] text-muted-foreground">{socialFeeds().length || ""}</Text>
                </View>
              </View>
              <If when={socialTreeOpen()}>
                <View class="gap-0.5">
                  <NavRow
                    testID="sidebar-social-all"
                    label="全部动态"
                    icon={MessageCircle}
                    indent={1}
                    active={() => {
                      const ch = activeChannel();
                      return ch.mode === "social" && !ch.feedId && !ch.platform;
                    }}
                    onPress={() => void selectChannel({ mode: "social", label: "全部动态" })}
                  />
                  <If
                    when={
                      !(
                        socialSidebarView() === "platform" &&
                        socialPlatformBuckets().some((b) => b.pid === "hn")
                      )
                    }
                  >
                    <View
                      testID="sidebar-social-hn"
                      role="button"
                      style={{ minHeight: 31, paddingLeft: 22, cursor: "pointer" }}
                      onPress={() =>
                        void selectChannel({
                          mode: "social",
                          platform: "hn",
                          label: "Hacker News",
                        })
                      }
                      class={
                        isHnChannelActive()
                          ? "flex-row items-center justify-between gap-1.5 rounded-lg bg-muted border border-transparent pr-2.5 py-1"
                          : "flex-row items-center justify-between gap-1.5 rounded-lg border border-transparent pr-2.5 py-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:bg-black/[0.08] dark:active:bg-white/[0.12]"
                      }
                    >
                      <View class="flex-row items-center gap-2 flex-1 min-w-0">
                        <PlatformIcon platform="hn" size={14} variant="badge" />
                        <Text
                          class={
                            isHnChannelActive()
                              ? "line-clamp-1 text-[12.5px] font-medium text-foreground"
                              : "line-clamp-1 text-[12.5px] text-muted-foreground"
                          }
                        >
                          Hacker News
                        </Text>
                      </View>
                    </View>
                  </If>

                  <If when={socialSidebarView() === "platform"}>
                    <Each of={socialPlatformBuckets()}>
                      {(bucket) => {
                        const key = () => `plat:${bucket().pid}`;
                        const activePlat = () => {
                          const ch = activeChannel();
                          return ch.mode === "social" && ch.platform === bucket().pid && !ch.feedId;
                        };
                        return (
                          <View class="gap-0.5">
                            <View class="flex-row items-center gap-1 pl-4 pr-2.5 py-1 rounded-lg hover:bg-[#ECEAE5]/75 dark:hover:bg-[#1C1B19]">
                              <View
                                onPress={() => toggleSocialBucket(key())}
                                role="button"
                                style={{ cursor: "pointer" }}
                                class="p-0.5 rounded hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                              >
                                <Ico
                                  icon={isSocialBucketExpanded(key()) ? ChevronDown : ChevronRight}
                                  size={11}
                                  class="text-muted-foreground"
                                />
                              </View>
                              <View
                                testID={`sidebar-social-platform-${bucket().pid}`}
                                onPress={() =>
                                  void selectChannel({
                                    mode: "social",
                                    platform: bucket().pid,
                                    label: bucket().badge.label,
                                  })
                                }
                                role="button"
                                style={{ cursor: "pointer" }}
                                class={
                                  activePlat()
                                    ? "flex-1 flex-row items-center justify-between gap-2 rounded-md bg-accent px-1.5 py-1"
                                    : "flex-1 flex-row items-center justify-between gap-2 rounded-md px-1.5 py-1"
                                }
                              >
                                <View class="flex-row items-center gap-2 min-w-0 flex-1">
                                  <PlatformIcon platform={bucket().pid} size={14} variant="badge" />
                                  <Text
                                    class={
                                      activePlat()
                                        ? "text-[12.5px] font-medium text-foreground line-clamp-1"
                                        : "text-[12.5px] text-muted-foreground line-clamp-1"
                                    }
                                  >
                                    {bucket().badge.label}
                                  </Text>
                                </View>
                                <Text class="text-[11px] text-muted-foreground">
                                  {bucket().unread > 0
                                    ? String(bucket().unread)
                                    : String(bucket().feeds.length)}
                                </Text>
                              </View>
                            </View>
                            <If when={isSocialBucketExpanded(key())}>
                              <Each of={bucket().feeds}>
                                {(feed) => (
                                  <NavRow
                                    label={feed().title}
                                    icon={MessageCircle}
                                    indent={2}
                                    badge={() =>
                                      !mutedSocialSet().has(feed().id) && feed().unreadCount > 0
                                        ? String(feed().unreadCount)
                                        : ""
                                    }
                                    subscription={feed()}
                                    onContextMenu={(e) =>
                                      openSubscriptionContextMenu(
                                        { kind: "social", feed: feed() },
                                        e.pagePosition
                                      )
                                    }
                                    active={() => {
                                      const ch = activeChannel();
                                      return ch.mode === "social" && ch.feedId === feed().id;
                                    }}
                                    onPress={() =>
                                      void selectChannel({
                                        mode: "social",
                                        feedId: feed().id,
                                        label: feed().title,
                                      })
                                    }
                                  />
                                )}
                              </Each>
                            </If>
                          </View>
                        );
                      }}
                    </Each>
                  </If>

                  <If when={socialSidebarView() === "group"}>
                    <Each of={socialTopicBuckets()}>
                      {(bucket) => {
                        const key = () => `grp:${bucket().name}`;
                        return (
                          <View class="gap-0.5">
                            <View
                              onPress={() => toggleSocialBucket(key())}
                              role="button"
                              style={{ cursor: "pointer" }}
                              class="flex-row items-center justify-between gap-2 pl-5 pr-2.5 py-1.5 rounded-lg hover:bg-[#ECEAE5]/75 dark:hover:bg-[#1C1B19]"
                            >
                              <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
                                <Ico
                                  icon={isSocialBucketExpanded(key()) ? ChevronDown : ChevronRight}
                                  size={11}
                                  class="text-muted-foreground"
                                />
                                <Ico icon={Folder} size={13} class="text-muted-foreground" />
                                <Text class="text-[12.5px] text-muted-foreground line-clamp-1">
                                  {bucket().name}
                                </Text>
                              </View>
                              <Text class="text-[11px] text-muted-foreground">
                                {bucket().unread > 0
                                  ? String(bucket().unread)
                                  : String(bucket().feeds.length)}
                              </Text>
                            </View>
                            <If when={isSocialBucketExpanded(key())}>
                              <Each of={bucket().feeds}>
                                {(feed) => (
                                  <NavRow
                                    label={feed().title}
                                    icon={MessageCircle}
                                    indent={2}
                                    badge={() =>
                                      !mutedSocialSet().has(feed().id) && feed().unreadCount > 0
                                        ? String(feed().unreadCount)
                                        : ""
                                    }
                                    subscription={feed()}
                                    onContextMenu={(e) =>
                                      openSubscriptionContextMenu(
                                        { kind: "social", feed: feed() },
                                        e.pagePosition
                                      )
                                    }
                                    active={() => {
                                      const ch = activeChannel();
                                      return ch.mode === "social" && ch.feedId === feed().id;
                                    }}
                                    onPress={() =>
                                      void selectChannel({
                                        mode: "social",
                                        feedId: feed().id,
                                        label: feed().title,
                                      })
                                    }
                                  />
                                )}
                              </Each>
                            </If>
                          </View>
                        );
                      }}
                    </Each>
                  </If>

                  <If when={socialSidebarView() === "people"}>
                    <Each of={socialFeeds()}>
                      {(feed) => (
                        <NavRow
                          label={feed().title}
                          icon={MessageCircle}
                          indent={1}
                          badge={() =>
                            !mutedSocialSet().has(feed().id) && feed().unreadCount > 0
                              ? String(feed().unreadCount)
                              : ""
                          }
                          subscription={feed()}
                          onContextMenu={(e) =>
                            openSubscriptionContextMenu(
                              { kind: "social", feed: feed() },
                              e.pagePosition
                            )
                          }
                          active={() => {
                            const ch = activeChannel();
                            return ch.mode === "social" && ch.feedId === feed().id;
                          }}
                          onPress={() =>
                            void selectChannel({
                              mode: "social",
                              feedId: feed().id,
                              label: feed().title,
                            })
                          }
                        />
                      )}
                    </Each>
                  </If>
                </View>
              </If>
            </If>

            {/* Branch 3: 频道与播客 */}
            <View
              onPress={() => mediaTreeOpen.update((v) => !v)}
              onContextMenu={(e) =>
                void Menu.popup(
                  [
                    {
                      label: "批量管理「频道与播客」订阅…",
                      onSelect: () => openSubscriptionManager({ tab: "subscriptions", kind: "show" }),
                    },
                  ],
                  e.pagePosition
                )
              }
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center justify-between rounded-lg px-2.5 py-1.5 hover:bg-[#ECEAE5]/75 dark:hover:bg-[#1C1B19]"
            >
              <View class="flex-row items-center gap-2">
                <Ico
                  icon={mediaTreeOpen() ? ChevronDown : ChevronRight}
                  size={12}
                  class="text-muted-foreground"
                />
                <Text class="text-[13px] leading-[20px] text-muted-foreground">
                  频道与播客
                </Text>
              </View>
              <Text class="text-[11px] text-muted-foreground">{subscribedShows().length || ""}</Text>
            </View>
            <If when={mediaTreeOpen()}>
              <View class="gap-0.5">
                <NavRow
                  label="全部音视频"
                  indent={1} icon={Tv}
                  active={() => {
                    const ch = activeChannel();
                    return ch.mode === "media" && !ch.showId;
                  }}
                  onPress={() => void selectChannel({ mode: "media", label: "全部音视频" })}
                />
                <Each of={subscribedShows()}>
                  {(show) => (
                    <NavRow
                      label={show().title}
                      icon={show().kind === "youtube" ? Tv : Headphones}
                      indent={1}
                      subscription={show()}
                      onContextMenu={(e) =>
                        openSubscriptionContextMenu({ kind: "show", show: show() }, e.pagePosition)
                      }
                      badge={() => (show().unplayed > 0 ? String(show().unplayed) : "")}
                      active={() => {
                        const ch = activeChannel();
                        return ch.mode === "media" && ch.showId === show().id;
                      }}
                      onPress={() =>
                        void selectChannel({
                          mode: "media",
                          showId: show().id,
                          label: show().title,
                        })
                      }
                    />
                  )}
                </Each>
              </View>
            </If>

            <Each of={obsidianSources()}>
              {(source) => (
                <NavRow label={()=>source().name} icon={FolderSync}
                  badge={()=>source().unreadCount > 0 ? String(source().unreadCount) : ""}
                  active={()=>{
                    const ch=activeChannel();
                    return ch.mode === "obsidian" && ch.sourceId === source().id;
                  }}
                  onPress={()=>void selectChannel({mode:"obsidian",sourceId:source().id,label:source().name})}
                  onContextMenu={(e) =>
                    openSubscriptionContextMenu({ kind: "obsidian", source: source() }, e.pagePosition)
                  }
                />
              )}
            </Each>
          </View>
        </Scroll>

        {/* Global Model Download Indicator */}
        <If when={runningGlobalTask()}>
          {(task) => (
            <View class="mx-2.5 mb-1.5 px-2.5 py-1.5 rounded-lg bg-muted gap-1">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="line-clamp-1 text-[11px] text-muted-foreground flex-1">
                  {task().message}
                </Text>
                <Text class="text-[10px] font-mono text-sip-accent">
                  {Math.round(task().progress * 100)}%
                </Text>
              </View>
              <View class="h-1 rounded-full bg-muted overflow-hidden">
                <View
                  class="h-full rounded-full bg-sip-dot"
                  style={{ width: `${Math.max(4, Math.round(task().progress * 100))}%` }}
                />
              </View>
            </View>
          )}
        </If>

        <View class="border-t border-border px-2.5 py-2 flex-row items-center gap-1">
          <View class="flex-1 min-w-0">
            <NavRow label="设置" icon={Settings}
              active={()=>activeChannel().mode === "settings"}
              badge={()=>availableUpdate()?"有更新":""} accentBadge
              onPress={()=>openSettingsPage(availableUpdate() ? "about" : settingsSection())}/>
          </View>
          <View
            testID="sidebar-color-mode-btn"
            onPress={() => void toggleAppColorMode()}
            onContextMenu={(e) => {
              const items: MenuItem[] = [
                {
                  label: "浅色外观",
                  checked: activeColorMode() === "light",
                  onSelect: () => void setAppColorMode("light"),
                },
                {
                  label: "深色外观",
                  checked: activeColorMode() === "dark",
                  onSelect: () => void setAppColorMode("dark"),
                },
                {
                  label: "跟随系统",
                  checked: activeColorMode() === "system",
                  onSelect: () => void setAppColorMode("system"),
                },
                { type: "separator" },
                ...SIP_THEMES.map((t) => ({
                  label: `${t.name}${t.isDefault ? "（默认）" : ""}`,
                  checked: activeThemeId() === t.id,
                  onSelect: () => void setAppTheme(t.id),
                })),
              ];
              void Menu.popup(items, e.pagePosition);
            }}
            role="button"
            style={{ width: 28, height: 28, cursor: "pointer", flexShrink: 0 }}
            class="rounded-lg border border-transparent hover:bg-accent active:opacity-75 items-center justify-center"
          >
            <Ico
              icon={colorScheme() === "dark" ? Sun : Moon}
              size={14}
              class="text-muted-foreground"
            />
          </View>
        </View>
      </View>
    </If>
  );
}
