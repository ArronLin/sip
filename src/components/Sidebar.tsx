/**
 * [INPUT]: appStore 提供栏目开关和分组索引。FeedGroups 提供头像和弹窗入口。
 * [OUTPUT]: 探索发现和电子书架分列两组。电子书架隐藏角标。 Sidebar 提供书房、订阅与本地文件夹导航。语言决定字标。
 * [POS]: SipShell 左栏。订阅右键移组。书架接收文件拖入。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { SIP_ACCENT } from "../utils/tokens";
import { computed, effect, locale, openUrl, Scroll, signal, Text, View } from "nsh";
import { sipApi } from "../api/client";
import { resolveSocialMediaUrl } from "../utils/socialMeta";
import { groupDialogOpen, SubscriptionMark } from "./FeedGroups";
import { showFolderDialog } from "./SettingsObsidianPanel";
import { Input } from "nsh/base";
import { Menu, type MenuItem } from "nsh/desktop";
import {
  activeChannel,
  activeTasks,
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
  mediaShowGroups,
  notify,
  subscribedShows,
  moveMediaShowToFolder,
  obsidianSources,
  openDiscoverPage,
  openSettingsPage,
  personalFeeds,
  qiaomuSources,
  renameFeedFolder,
  rescanObsidianSource,
  rssPersonalFeeds,
  selectChannel,
  sidebarCollapsed,
  sidebarWidth,
  sipSettings,
  settingsSection,
  socialFeeds,
  updatePersonalFeedMeta,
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
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Rss,
  Search,
  Settings,
  Shuffle,
  Sun,
  Tv,
} from "./Icons";
import { SIP_BACKDROP, SIP_LAYOUT } from "../utils/tokens";
import { resolveFontFamily } from "../utils/fonts";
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
        onSelect: () => groupDialogOpen.set(true),
      },
    ];
    void Menu.popup(items, pos);
  }

  function openRssFeedContextMenu(
    feed: { id: string; title: string; groupName?: string },
    pos: { x: number; y: number }
  ) {
    const folders = feedFolders();
    const curGroup = (feed.groupName || "").trim();
    const moveItems: MenuItem[] = folders.map((folder) => ({
      label: `移至「${folder}」`,
      checked: curGroup === folder,
      onSelect: () => void updatePersonalFeedMeta(feed.id, feed.title, folder),
    }));
    if (curGroup) {
      moveItems.push({
        label: "移出分组（未分组）",
        onSelect: () => void updatePersonalFeedMeta(feed.id, feed.title, ""),
      });
    }
    const items: (MenuItem | false)[] = [
      ...moveItems,
      moveItems.length > 0 && { type: "separator" },
      {
        label: "管理分组…",
        onSelect: () => groupDialogOpen.set(true),
      },
      {
        label: "取消订阅",
        onSelect: () => void deletePersonalFeedById(feed.id),
      },
    ];
    void Menu.popup(items, pos);
  }

  function openShowContextMenu(
    show: { id: string; title: string },
    pos: { x: number; y: number }
  ) {
    const folders = feedFolders();
    const curGroup = (mediaShowGroups()[show.id] || "").trim();
    const moveItems: MenuItem[] = folders.map((folder) => ({
      label: `移至「${folder}」`,
      checked: curGroup === folder,
      onSelect: () => void moveMediaShowToFolder(show.id, folder),
    }));
    if (curGroup) {
      moveItems.push({
        label: "移出分组",
        onSelect: () => void moveMediaShowToFolder(show.id, ""),
      });
    }
    const items: (MenuItem | false)[] = [
      ...moveItems,
      moveItems.length > 0 && { type: "separator" },
      {
        label: "管理分组…",
        onSelect: () => groupDialogOpen.set(true),
      },
      {
        label: "取消订阅节目",
        onSelect: () => void deleteMediaShowById(show.id),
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
            ? "flex-row items-center justify-between gap-1.5 rounded-lg bg-black/[0.07] dark:bg-white/[0.11] border border-transparent pr-2.5 py-1"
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
                  : "text-[#75716B] dark:text-[#8E8A84]"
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
                ? "line-clamp-1 text-[13px] leading-[20px] font-medium text-[#181715] dark:text-[#F5F4F0] flex-1 min-w-0"
                : "line-clamp-1 text-[13px] leading-[20px] font-medium text-[#55524C] dark:text-[#B5B1AA] flex-1 min-w-0"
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
                ? "rounded-full bg-[#E96F1A]/10 dark:bg-[#FFA45C]/20 px-1.5 py-0.5"
                : "px-0.5"
            }
          >
            <Text
              class={
                props.accentBadge
                  ? "text-[10px] font-semibold text-[#AF490C] dark:text-[#FFA45C]"
                  : "text-[11px] text-[#94908A] dark:text-[#78746E]"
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
            ? "rounded-xl bg-white dark:bg-[#232220] border border-[#E6E4DF] dark:border-[#302E2B] items-center justify-center shadow-sm"
            : "rounded-xl border border-transparent hover:bg-[#EAE7E1] dark:hover:bg-[#1E1D1B] active:opacity-75 items-center justify-center"
        }
      >
        <Ico
          icon={props.icon}
          size={16}
          class={
            props.active()
              ? SIP_ACCENT.text
              : "text-[#6B6761] dark:text-[#96928B]"
          }
        />
      </View>
    );
  }

  return (
    <If
      when={!sidebarCollapsed()}
      else={
        /* 56px Compact Icon-Only Navigation Rail with Pure macOS Native Sidebar Vibrancy */
        <View
          macos={SIP_BACKDROP.sidebar}
          class="bg-white/[0.14] dark:bg-black/[0.22] flex-col items-center justify-between"
          style={{ width: 56, flexShrink: 0 }}
        >
          <View class="w-full items-center">
            <View desktop={{ windowDrag: true }} style={{ height: SIP_LAYOUT.TITLEBAR_SAFE_H }} />
            <View class="items-center gap-2 pb-3 border-b border-black/[0.06] dark:border-white/[0.08] w-full">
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

            <View class="items-center gap-1 py-3 w-full">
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
              <RailIconBtn
                icon={MessageCircle}
                active={() => activeChannel().mode === "x_bookmarks"}
                onPress={() => void selectChannel({ mode: "x_bookmarks", label: "X 书签" })}
              />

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
              <View class="w-6 my-1 border-t border-[#E6E4DF] dark:border-[#242320]" />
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
            </View>
          </View>

          <View class="w-full items-center py-2.5 border-t border-[#EAE8E3] dark:border-[#232220]">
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
                  class="text-[#211E19] dark:text-[#F5F3ED]">细品</Text>
              }>
                <Text testID="brand-en" style={{fontFamily:"Arial Rounded MT Bold",fontSize:19,fontWeight:"700"}}
                  class="text-[#211E19] dark:text-[#F5F3ED]">Sip</Text>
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
                <Ico icon={Search} size={13.5} class="text-[#78746E] dark:text-[#96928B]" />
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
                <Ico icon={PanelLeftClose} size={13.5} class="text-[#78746E] dark:text-[#96928B]" />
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
            <Text class="px-2.5 pb-1 text-[10.5px] font-medium tracking-wider text-[#8E8A84]">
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
                  ? "rounded-lg border border-[#E96F1A] bg-[#FFF3E6] dark:bg-[#322315]"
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
            <NavRow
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
              <Text class="text-[10px] font-semibold tracking-wider text-[#8A867E]">订阅</Text>
              <View class="flex-row items-center gap-0.5">
                <View
                  testID="sidebar-new-folder-btn"
                  accessibilityLabel="管理分组"
                  onPress={() => groupDialogOpen.set(true)}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class="w-5 h-5 items-center justify-center rounded hover:bg-[#EAE7DF] dark:hover:bg-[#25231F]"
                >
                  <Ico icon={FolderPlus} size={12} class="text-[#78746C] dark:text-[#9C978E]" />
                </View>
                <View
                  testID="sidebar-add-btn"
                  onPress={() => openDiscoverPage()}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class="w-5 h-5 items-center justify-center rounded hover:bg-[#EAE7DF] dark:hover:bg-[#25231F]"
                >
                  <Ico icon={Plus} size={12} class="text-[#78746C] dark:text-[#9C978E]" />
                </View>
              </View>
            </View>

            {/* Branch 1: 乔木精选 */}
            <View
              onPress={() => qiaomuTreeOpen.update((v) => !v)}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center justify-between rounded-lg px-2.5 py-1.5 hover:bg-[#ECEAE5]/75 dark:hover:bg-[#1C1B19]"
            >
              <View class="flex-row items-center gap-2">
                <Ico
                  icon={qiaomuTreeOpen() ? ChevronDown : ChevronRight}
                  size={12}
                  class="text-[#8A867E]"
                />
                <Text class="text-[13px] leading-[20px] text-[#4A4741] dark:text-[#B5B0A6]">
                  乔木精选
                </Text>
              </View>
              <Text class="text-[11px] text-[#8A867E]">{qiaomuSources().length || ""}</Text>
            </View>
            <If when={qiaomuTreeOpen()}>
              <View class="gap-0.5">
                <Each of={QIAOMU_DIVIDERS}>
                  {(div) => {
                    const isExpanded = () => expandedDivider() === div();
                    const subSources = computed(() =>
                      qiaomuSources().filter((s) => s.divider === div())
                    );
                    return (
                      <View class="gap-0.5">
                        <View class="flex-row items-center">
                          <View class="flex-1 min-w-0">
                            <NavRow
                              label={div()}
                              icon={dividerIcon(div())}
                              indent={1}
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
                                class="text-[#8A867E]"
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
                                  icon={Rss}
                                  indent={2}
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
                          </View>
                        </If>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>

            {/* Branch 2: 我的 RSS（含自定义文件夹分组） */}
            <View
              onPress={() => personalTreeOpen.update((v) => !v)}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center justify-between rounded-lg px-2.5 py-1.5 hover:bg-[#ECEAE5]/75 dark:hover:bg-[#1C1B19]"
            >
              <View class="flex-row items-center gap-2">
                <Ico
                  icon={personalTreeOpen() ? ChevronDown : ChevronRight}
                  size={12}
                  class="text-[#8A867E]"
                />
                <Text class="text-[13px] leading-[20px] text-[#4A4741] dark:text-[#B5B0A6]">
                  我的 RSS
                </Text>
              </View>
              <Text class="text-[11px] text-[#8A867E]">{rssPersonalFeeds().length || ""}</Text>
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

                {/* User-Created Folders (Two-Tier: Folder -> RSS Feeds & Shows) */}
                <Each of={feedFolders()}>
                  {(folder) => {
                    const members = () => groupIndex().get(folder());
                    const folderFeeds = () => members()?.feeds ?? [];
                    const folderShows = () => members()?.shows ?? [];
                    const folderUnread = computed(
                      () =>
                        folderFeeds().reduce((sum, f) => sum + (f.unreadCount || 0), 0) +
                        folderShows().reduce((sum, s) => sum + (s.unplayed || 0), 0)
                    );
                    const isFolderActive = () => {
                      const ch = activeChannel();
                      return ch.mode === "personal" && ch.groupName === folder();
                    };

                    return (
                      <View class="gap-0.5">
                        <If
                          when={renamingFolder() === folder()}
                          else={
                            <View
                              onContextMenu={(e) => openFolderContextMenu(folder(), e.pagePosition)}
                              style={{ minHeight: 34, paddingLeft: 18, cursor: "pointer" }}
                              class={
                                isFolderActive()
                                    ? "flex-row items-center justify-between gap-1.5 rounded-lg bg-white dark:bg-[#232220] border border-[#E6E4DF] dark:border-[#302E2B] pr-2.5 py-1.5"
                                    : "flex-row items-center justify-between gap-1.5 rounded-lg border border-transparent pr-2.5 py-1.5 hover:bg-[#ECEAE5]/75 dark:hover:bg-[#1C1B19]"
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
                                    class="text-[#8A867E]"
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
                                  class="flex-row items-center gap-1.5 flex-1 min-w-0"
                                >
                                  <Ico
                                    icon={Folder}
                                    size={13}
                                    class={
                                      isFolderActive()
                                        ? SIP_ACCENT.text
                                        : "text-[#8A867E]"
                                    }
                                  />
                                  <Text class="line-clamp-1 text-[13px] leading-[20px] font-medium text-[#3F3D39] dark:text-[#D5D1C8] flex-1 min-w-0">
                                    {folder()}
                                  </Text>
                                </View>
                              </View>
                              <If when={folderUnread() > 0}>
                                <Text class="text-[11px] text-[#94908A]" style={{ flexShrink: 0 }}>
                                  {folderUnread()}
                                </Text>
                              </If>
                            </View>
                          }
                        >
                          <View class="ml-4 mr-1.5 my-0.5 flex-row items-center gap-1 rounded-lg border border-[#E96F1A] bg-white dark:bg-[#1B1A18] px-2 py-1">
                            <Input
                              value={renameFolderInput()}
                              autoFocus
                              onChange={(e) => renameFolderInput.set(e.value)}
                              onSubmit={() => void commitRenameFolder()}
                              onBlur={() => void commitRenameFolder()}
                              class="flex-1 text-[12px] text-[#181715] dark:text-[#F5F4F0]"
                            />
                          </View>
                        </If>

                        <If when={isFolderExpanded(folder())}>
                          <View class="gap-0.5">
                            <Each of={folderFeeds()}>
                              {(feed) => (
                                <NavRow
                                  label={feed().title}
                                  icon={Rss}
                                  indent={2}
                                  subscription={feed()}
                                  onContextMenu={(e) =>
                                    openRssFeedContextMenu(feed(), e.pagePosition)
                                  }
                                  badge={() =>
                                    feed().unreadCount > 0 ? String(feed().unreadCount) : ""
                                  }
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
                            <Each of={folderShows()}>
                              {(show) => (
                                <NavRow
                                  label={show().title}
                                  icon={show().kind === "youtube" ? Tv : Headphones}
                                  indent={2}
                                  subscription={show()}
                                  onContextMenu={(e) =>
                                    openShowContextMenu(show(), e.pagePosition)
                                  }
                                  badge={() =>
                                    show().unplayed > 0 ? String(show().unplayed) : ""
                                  }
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
                            <If when={folderFeeds().length === 0 && folderShows().length === 0}>
                              <Text class="pl-9 py-1 text-[11px] text-[#A29E97]">
                                右键订阅可移入此组
                              </Text>
                            </If>
                          </View>
                        </If>
                      </View>
                    );
                  }}
                </Each>

                {/* Ungrouped RSS Feeds */}
                <If
                  when={personalFeeds().length > 0}
                  else={
                    <View
                      onPress={() => openDiscoverPage()}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="ml-5 mr-2 my-1 rounded-md border border-dashed border-[#DAD6CC] dark:border-[#2E2C28] px-2.5 py-1.5 hover:bg-[#ECE8E0]/60 dark:hover:bg-[#1E1D1A]"
                    >
                      <Text class="text-[11px] text-[#8A867E]">+ 添加 RSS 或导入 OPML</Text>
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
                        onContextMenu={(e) => openRssFeedContextMenu(feed(), e.pagePosition)}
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

            {/* Branch: 动态（X / 微博 / Bluesky / RSSHub · 可在设置开关） */}
            <If when={sipSettings().showSocial !== false}>
              <View
                testID="sidebar-social-branch"
                onPress={() => socialTreeOpen.update((v) => !v)}
                role="button"
                style={{ cursor: "pointer" }}
                class="flex-row items-center justify-between rounded-lg px-2.5 py-1.5 hover:bg-[#ECEAE5]/75 dark:hover:bg-[#1C1B19]"
              >
                <View class="flex-row items-center gap-2">
                  <Ico
                    icon={socialTreeOpen() ? ChevronDown : ChevronRight}
                    size={12}
                    class="text-[#8A867E]"
                  />
                  <Text class="text-[13px] leading-[20px] text-[#4A4741] dark:text-[#B5B0A6]">
                    动态
                  </Text>
                </View>
                <Text class="text-[11px] text-[#8A867E]">{socialFeeds().length || ""}</Text>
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
                      return ch.mode === "social" && !ch.feedId;
                    }}
                    onPress={() => void selectChannel({ mode: "social", label: "全部动态" })}
                  />
                  <Each of={socialFeeds()}>
                    {(feed) => (
                      <NavRow
                        label={feed().title}
                        icon={MessageCircle}
                        indent={1}
                        subscription={feed()}
                        onContextMenu={(e) =>
                          void Menu.popup(
                            [
                              {
                                label: "立即刷新",
                                onSelect: () => {
                                  void sipApi
                                    .refreshSocial(feed().id)
                                    .then(() => {
                                      if (activeChannel().mode === "social") {
                                        void loadCurrentStream(false);
                                      }
                                      notify("动态已刷新");
                                    })
                                    .catch((err) => notify(`刷新失败：${String(err)}`, "error"));
                                },
                              },
                              ...(feed().siteUrl || feed().url
                                ? [
                                    {
                                      label: "在浏览器打开主页",
                                      onSelect: () => void openUrl(feed().siteUrl || feed().url),
                                    },
                                  ]
                                : []),
                              { type: "separator" as const },
                              {
                                label: "取消订阅",
                                onSelect: () => void deletePersonalFeedById(feed().id),
                              },
                            ],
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
                </View>
              </If>
            </If>

            {/* Branch 3: 频道与播客 */}
            <View
              onPress={() => mediaTreeOpen.update((v) => !v)}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center justify-between rounded-lg px-2.5 py-1.5 hover:bg-[#ECEAE5]/75 dark:hover:bg-[#1C1B19]"
            >
              <View class="flex-row items-center gap-2">
                <Ico
                  icon={mediaTreeOpen() ? ChevronDown : ChevronRight}
                  size={12}
                  class="text-[#8A867E]"
                />
                <Text class="text-[13px] leading-[20px] text-[#4A4741] dark:text-[#B5B0A6]">
                  频道与播客
                </Text>
              </View>
              <Text class="text-[11px] text-[#8A867E]">{subscribedShows().length || ""}</Text>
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
                      onContextMenu={(e) => openShowContextMenu(show(), e.pagePosition)}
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
                  onContextMenu={e=>void Menu.popup([
                    {label:"重命名…",onSelect:()=>showFolderDialog(source())},
                    {label:"刷新",onSelect:()=>void rescanObsidianSource(source().id)},
                    {type:"separator"},
                    {label:"取消订阅…",onSelect:()=>showFolderDialog(source(),true)},
                  ],e.pagePosition)}
                />
              )}
            </Each>
          </View>
        </Scroll>

        {/* Global Model Download Indicator */}
        <If when={runningGlobalTask()}>
          {(task) => (
            <View class="mx-2.5 mb-1.5 px-2.5 py-1.5 rounded-lg bg-[#EAE7DF]/70 dark:bg-[#201E1B] gap-1">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="line-clamp-1 text-[11px] text-[#4A4741] dark:text-[#B5B0A6] flex-1">
                  {task().message}
                </Text>
                <Text class="text-[10px] font-mono text-[#AF490C] dark:text-[#FFA45C]">
                  {Math.round(task().progress * 100)}%
                </Text>
              </View>
              <View class="h-1 rounded-full bg-[#E5E3DE] dark:bg-[#2C2B28] overflow-hidden">
                <View
                  class="h-full rounded-full bg-[#E96F1A] dark:bg-[#FFA45C]"
                  style={{ width: `${Math.max(4, Math.round(task().progress * 100))}%` }}
                />
              </View>
            </View>
          )}
        </If>

        <View class="border-t border-black/[0.06] dark:border-white/[0.08] px-2.5 py-2">
          <NavRow label="设置" icon={Settings}
            active={()=>activeChannel().mode === "settings"}
            badge={()=>availableUpdate()?"有更新":""} accentBadge
            onPress={()=>openSettingsPage(availableUpdate() ? "about" : settingsSection())}/>
        </View>
      </View>
    </If>
  );
}
