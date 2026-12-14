/**
 * [INPUT]: depends on nsh primitives, Dialog/Input/Clipboard from "nsh/base" and "nsh", appStore, sipApi, Icons, SIP_THEMES, looksLikeLink
 * [OUTPUT]: 提供关键词回车直搜本地内容/探索发现、混合全文检索直达以及频道/主题/导航命令面板。exports CommandModal (Cmd+K global Spotlight & command palette)
 * [POS]: Readwise/Linear-style Spotlight launcher mounted inside SipShell
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Clipboard, computed, effect, Scroll, signal, Text, View } from "nsh";
import { Dialog, Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  commandOpen,
  inspectorVisible,
  loadCurrentStream,
  markCurrentAllRead,
  mediaShows,
  notify,
  openArticleFromCommand,
  openDiscoverPage,
  openSettingsPage,
  openSingleUrlInReader,
  personalFeeds,
  searchLibraryFromCommand,
  subscribedQiaomuSources,
  selectChannel,
  setAppColorMode,
  setAppTheme,
  sidebarVisible,
  sipSettings,
  socialFeeds,
  toggleAppColorMode,
} from "../store/appStore";
import type { BrainSearchHit } from "../types";
import { looksLikeLink } from "../utils/format";
import { PLATFORM_ORDER, platformBadgeMeta } from "../utils/socialMeta";
import {
  books,
  calibreModalOpen,
  importBooksViaPicker,
  kindleModalBookId,
  openBookReader,
  openBookshelf,
  reloadBooks,
  syncWebDavNow,
  webDavBrowserOpen,
  webDavModalOpen,
  webDavStatus,
} from "../store/bookStore";
import {
  ArrowLeftRight,
  BarChart3,
  BookMarked,
  BookOpen,
  Bookmark,
  Cloud,
  CommandIcon,
  Compass,
  Copy,
  FolderSync,
  GraduationCap,
  Headphones,
  Highlighter,
  Ico,
  Inbox,
  MessageCircle,
  Monitor,
  Palette,
  PanelLeftClose,
  PanelRightOpen,
  RefreshCw,
  Rss,
  Search,
  Settings,
  Shuffle,
  Sun,
  Tv,
  X,
} from "./Icons";
import { SIP_BACKDROP, SIP_THEMES } from "../utils/tokens";

interface CommandAction {
  id: string;
  label: string;
  group: string;
  shortcut?: string;
  icon: string;
  run: () => void;
}

export function CommandModal() {
  const query = signal("");
  const knowledgeHits = signal<BrainSearchHit[]>([]);
  const searchBusy = signal(false);
  const selectedIndex = signal(0);
  let searchSeq = 0;
  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  effect(() => {
    if (!commandOpen()) {
      query.set("");
      knowledgeHits.set([]);
      searchBusy.set(false);
      selectedIndex.set(0);
      if (searchTimer) clearTimeout(searchTimer);
    }
  });

  effect(() => {
    if (!commandOpen()) return;
    const q = query().trim();
    selectedIndex.set(0);
    if (searchTimer) clearTimeout(searchTimer);
    if (!q || looksLikeLink(q)) {
      knowledgeHits.set([]);
      searchBusy.set(false);
      return;
    }
    const seq = ++searchSeq;
    searchBusy.set(true);
    searchTimer = setTimeout(() => {
      void sipApi
        .hybridSearchKnowledge({ query: q, limit: 8 })
        .then((res) => {
          if (seq !== searchSeq) return;
          knowledgeHits.set(res.hits ?? []);
        })
        .catch(() => {
          if (seq === searchSeq) knowledgeHits.set([]);
        })
        .finally(() => {
          if (seq === searchSeq) searchBusy.set(false);
        });
    }, 150);
  });

  const allCommands = computed<CommandAction[]>(() => {
    const base: CommandAction[] = [
      {
        id: "nav-inbox",
        label: "前往今日精选（收件箱）",
        group: "导航",
        icon: Inbox,
        run: () => void selectChannel({ mode: "qiaomu", label: "今日精选" }),
      },
      {
        id: "nav-recommend",
        label: "前往为你推荐（跨文章 · 视听 · 书籍）",
        group: "导航",
        icon: Sun,
        run: () => void selectChannel({ mode: "recommend", label: "为你推荐" }),
      },
      {
        id: "nav-walk",
        label: "前往随机漫步",
        group: "导航",
        icon: Shuffle,
        run: () => void selectChannel({ mode: "walk", label: "随机漫步" }),
      },
      {
        id: "nav-media",
        label: "前往全部音视频",
        group: "导航",
        icon: Tv,
        run: () => void selectChannel({ mode: "media", label: "全部音视频" }),
      },
      ...(sipSettings().showStats !== false
        ? [
            {
              id: "nav-stats",
              label: "打开学习统计（跨模态学习分析）",
              group: "导航",
              icon: BarChart3,
              run: () => void selectChannel({ mode: "stats", label: "学习统计" }),
            },
          ]
        : []),
      ...(sipSettings().showSocial !== false
        ? [
            {
              id: "nav-social",
              label: "前往全部动态（X / 微博 / RSSHub）",
              group: "导航",
              icon: MessageCircle,
              run: () => void selectChannel({ mode: "social", label: "全部动态" }),
            },
            {
              id: "nav-social-discover",
              label: "搜索并订阅 X / 微博博主",
              group: "快捷操作",
              icon: MessageCircle,
              run: () => openDiscoverPage("social"),
            },
          ]
        : []),
      {
        id: "nav-bookshelf",
        label: "打开电子书架（EPUB / PDF / MOBI / 文本）",
        group: "导航",
        icon: BookOpen,
        run: () => openBookshelf("all"),
      },
      {
        id: "act-webdav-sync",
        label: "书籍云同步（iCloud / 坚果云 / WebDAV / Alist）",
        group: "快捷操作",
        icon: Cloud,
        run: () => {
          if (webDavStatus()?.configured) {
            void syncWebDavNow(true);
          } else {
            openSettingsPage("books");
          }
        },
      },
      {
        id: "act-webdav-browse",
        label: "浏览云端目录挑书（WebDAV / iCloud / Alist）",
        group: "快捷操作",
        icon: Cloud,
        run: () => {
          if (webDavStatus()?.configured) {
            webDavBrowserOpen.set(true);
          } else {
            openSettingsPage("books");
          }
        },
      },
      {
        id: "act-webdav-config",
        label: "设置书籍云同步（iCloud / 坚果云 / WebDAV）",
        group: "快捷操作",
        icon: Cloud,
        run: () => {
          openBookshelf("all");
          webDavModalOpen.set(true);
        },
      },
      {
        id: "act-kindle-sync",
        label: "Kindle / KOReader 无线传书与双向进度批注同步",
        group: "快捷操作",
        icon: ArrowLeftRight,
        run: () => kindleModalBookId.set(books()[0]?.id ?? "__sync__"),
      },
      {
        id: "act-watch-scan",
        label: "检查自动导入文件夹",
        group: "快捷操作",
        icon: FolderSync,
        run: () => {
          void sipApi.scanWatchFolder().then(async (res) => {
            if (!res.configured) {
              notify("请先在「书籍与同步」添加文件夹");
            } else {
              await reloadBooks();
              notify(`已导入 ${res.imported} 本，补全 ${res.scraped} 本书的信息`);
            }
          }).catch(e=>notify(String(e),"error"));
        },
      },
      {
        id: "act-import-books",
        label: "导入本地书籍",
        group: "快捷操作",
        icon: BookOpen,
        run: () => void importBooksViaPicker(),
      },
      {
        id: "act-calibre",
        label: "从本机 Calibre 书库按需导入图书",
        group: "快捷操作",
        icon: BookMarked,
        run: () => calibreModalOpen.set(true),
      },
      {
        id: "act-discover-books",
        label: "发现图书 · Hacker Books / Gutenberg / 乔木书库",
        group: "快捷操作",
        icon: Compass,
        run: () => openDiscoverPage("books"),
      },
      ...(sipSettings().showHighlights
        ? [
            {
              id: "nav-highlights",
              label: "打开金句笔记库与海报工坊",
              group: "笔记库",
              icon: Highlighter,
              run: () => void selectChannel({ mode: "highlights", label: "金句与海报" }),
            },
          ]
        : []),
      ...(sipSettings().showVocab
        ? [
            {
              id: "nav-vocab",
              label: "打开生词本与间隔复习闪卡",
              group: "笔记库",
              icon: GraduationCap,
              run: () => void selectChannel({ mode: "vocab", label: "生词与闪卡" }),
            },
          ]
        : []),
      ...(sipSettings().showXBookmarks !== false
        ? [
            {
              id: "nav-x-bookmarks",
              label: "打开 X 书签",
              group: "笔记库",
              icon: MessageCircle,
              run: () => void selectChannel({ mode: "x_bookmarks", label: "X 书签" }),
            },
          ]
        : []),
      {
        id: "nav-bookmarks",
        label: "前往收藏夹",
        group: "导航",
        shortcut: "S",
        icon: Bookmark,
        run: () => void selectChannel({ mode: "bookmarks", label: "收藏夹" }),
      },
      {
        id: "act-discover",
        label: "打开探索发现 · 搜索并预览 YouTube / 播客 / 乔木精选 / RSS",
        group: "快捷操作",
        icon: Compass,
        run: () => openDiscoverPage(),
      },
      {
        id: "act-focus",
        label: "切换左侧栏（专注阅读模式）",
        group: "视图",
        shortcut: "[",
        icon: PanelLeftClose,
        run: () => sidebarVisible.update((v) => !v),
      },
      {
        id: "act-inspector",
        label: "切换右侧 AI 助手与笔记栏",
        group: "视图",
        shortcut: "]",
        icon: PanelRightOpen,
        run: () => inspectorVisible.update((v) => !v),
      },
      {
        id: "act-toggle-color-mode",
        label: "切换浅色 / 深色模式",
        group: "外观",
        icon: Sun,
        run: () => void toggleAppColorMode(),
      },
      {
        id: "act-follow-system-mode",
        label: "外观跟随系统（自动浅色/深色）",
        group: "外观",
        icon: Monitor,
        run: () => void setAppColorMode("system"),
      },
      ...SIP_THEMES.map((t) => ({
        id: `act-theme-${t.id}`,
        label: `切换主题：${t.name}${t.isDefault ? "（默认）" : ""} · ${t.description}`,
        group: "外观",
        icon: Palette,
        run: () => void setAppTheme(t.id),
      })),
      {
        id: "act-refresh",
        label: "刷新当前频道内容",
        group: "快捷操作",
        icon: RefreshCw,
        run: () => void loadCurrentStream(true),
      },
      {
        id: "act-readall",
        label: "当前频道全部标为已读",
        group: "快捷操作",
        icon: Inbox,
        run: () => void markCurrentAllRead(),
      },
      {
        id: "act-export-hl",
        label: "复制全部金句笔记为 Markdown",
        group: "笔记库",
        icon: Copy,
        run: () => {
          void sipApi.exportHighlightsMarkdown().then(({ markdown }) => {
            void Clipboard.write({ text: markdown });
            notify("已复制全部金句笔记 Markdown");
          });
        },
      },
      {
        id: "act-settings",
        label: "打开设置",
        group: "系统",
        shortcut: "⌘,",
        icon: Settings,
        run: () => openSettingsPage("ai"),
      },
    ];

    const showCmds: CommandAction[] = mediaShows()
      .filter((s) => s.id !== "single")
      .slice(0, 20)
      .map((s) => ({
        id: `show-${s.id}`,
        label: s.title,
        group: "视频与播客节目",
        icon: s.kind === "youtube" ? Tv : Headphones,
        run: () => void selectChannel({ mode: "media", showId: s.id, label: s.title }),
      }));

    const feedCmds: CommandAction[] = personalFeeds()
      .filter((f) => f.feedKind !== "social")
      .map((f) => ({
        id: `feed-${f.id}`,
        label: f.title,
        group: "我的 RSS",
        icon: Rss,
        run: () => void selectChannel({ mode: "personal", feedId: f.id, label: f.title }),
      }));

    const socialPlatSet = new Set(
      socialFeeds().map((f) => (f.platform || "rsshub").toLowerCase())
    );
    const socialPlatCmds: CommandAction[] = PLATFORM_ORDER.filter((pid) =>
      socialPlatSet.has(pid)
    ).map((pid) => {
      const meta = platformBadgeMeta(pid);
      return {
        id: `social-plat-${pid}`,
        label: `只看「${meta.label}」动态流`,
        group: "动态 · 按平台筛选",
        icon: MessageCircle,
        run: () =>
          void selectChannel({ mode: "social", platform: pid, label: meta.label }),
      };
    });

    const socialFeedCmds: CommandAction[] = socialFeeds().map((f) => {
      const meta = platformBadgeMeta(f.platform);
      return {
        id: `social-feed-${f.id}`,
        label: `${f.title}${f.handle ? ` (${f.handle})` : ""}`,
        group: `动态 · ${meta.label}`,
        icon: MessageCircle,
        run: () => void selectChannel({ mode: "social", feedId: f.id, label: f.title }),
      };
    });

    const qiaomuCmds: CommandAction[] = subscribedQiaomuSources()
      .slice(0, 25)
      .map((s) => ({
        id: `qm-${s.id}`,
        label: s.name,
        group: `乔木精选 · ${s.divider}`,
        icon: Rss,
        run: () => void selectChannel({ mode: "qiaomu", sourceId: s.id, label: s.name }),
      }));

    const bookCmds: CommandAction[] = books().map((b) => ({
      id: `book-${b.id}`,
      label: `《${b.title}》${b.author ? ` · ${b.author}` : ""}`,
      group: `电子书架 · ${b.format.toUpperCase()}`,
      icon: BookOpen,
      run: () => void openBookReader(b.id),
    }));

    return [...base, ...socialPlatCmds, ...socialFeedCmds, ...bookCmds, ...showCmds, ...feedCmds, ...qiaomuCmds];
  });

  const filtered = computed<CommandAction[]>(() => {
    const rawQ = query().trim();
    const list = allCommands();
    if (!rawQ) return list.slice(0, 18);
    const q = rawQ.toLowerCase();

    const searchActions: CommandAction[] = [];
    if (looksLikeLink(rawQ)) {
      searchActions.push({
        id: "cmd-open-url",
        label: `直读 / 预览此链接：${rawQ}`,
        group: "链接直达",
        shortcut: "↵",
        icon: Compass,
        run: () => void openSingleUrlInReader(rawQ),
      });
    }

    const localSearchAction: CommandAction = {
      id: "cmd-search-local",
      label: `搜索本地文章与笔记：「${rawQ}」`,
      group: "回车搜索",
      shortcut: "↵",
      icon: Search,
      run: () => void searchLibraryFromCommand(rawQ),
    };
    const discoverSearchAction: CommandAction = {
      id: "cmd-search-discover",
      label: `在探索发现搜索「${rawQ}」（播客 / X 博主 / RSS / 图书）`,
      group: "全网发现",
      icon: Compass,
      run: () => openDiscoverPage(undefined, undefined, rawQ),
    };

    const hitActions: CommandAction[] = knowledgeHits().map((h) => ({
      id: `hit-${h.kind}-${h.id}`,
      label: h.title || h.snippet,
      group:
        h.kind === "highlight"
          ? "金句命中"
          : h.kind === "book"
            ? "电子书命中"
            : h.kind === "obsidian"
              ? "本地笔记"
              : `文章 · ${h.subtitle || ""}`,
      icon:
        h.kind === "highlight"
          ? Highlighter
          : h.kind === "book"
            ? BookOpen
            : h.kind === "obsidian"
              ? FolderSync
              : Rss,
      run: () => {
        if (h.kind === "book") {
          void openBookReader(h.id);
        } else if (h.kind === "highlight") {
          void selectChannel({ mode: "highlights", label: "金句与海报" });
        } else {
          void openArticleFromCommand(h.id);
        }
      },
    }));

    const matchedCmds = list.filter(
      (c) => c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q)
    );
    const strongCmd = matchedCmds.filter((c) => {
      const lbl = c.label.toLowerCase();
      return lbl === q || lbl.startsWith(q);
    });
    const otherCmds = matchedCmds.filter((c) => !strongCmd.includes(c));

    const primarySearches = [localSearchAction, discoverSearchAction];

    if (looksLikeLink(rawQ)) {
      return [...searchActions, ...primarySearches, ...matchedCmds].slice(0, 20);
    }
    if (strongCmd.length > 0) {
      return [...strongCmd, ...primarySearches, ...hitActions, ...otherCmds].slice(0, 24);
    }
    return [...primarySearches, ...hitActions, ...otherCmds].slice(0, 24);
  });

  function runCommand(cmd: CommandAction) {
    commandOpen.set(false);
    query.set("");
    cmd.run();
  }

  function runSelected() {
    const items = filtered();
    const target = items[selectedIndex()] ?? items[0];
    if (target) runCommand(target);
  }

  return (
    <Dialog
      open={commandOpen()}
      closeOnBackdropPress={false}
      onOpenChange={(e) => {
        if (!e.open) {
          commandOpen.set(false);
          query.set("");
        }
      }}
      animation="fade"
      backdropStyle={{ backgroundColor: "rgba(24, 19, 15, 0.40)" }}
      class="flex-1 items-center pt-20 px-4 relative"
    >
      <View
        testID="command-backdrop"
        onPress={() => {
          commandOpen.set(false);
          query.set("");
        }}
        focusable={false}
        class="absolute inset-0"
      />
      <View
        onPress={() => {}}
        macos={SIP_BACKDROP.popover}
        class="w-full rounded-2xl bg-popover/95 border border-border overflow-hidden flex-col shadow-2xl"
        style={{ width: 600, maxWidth: "92%", maxHeight: 520 }}
      >
          {/* Search Input Row */}
          <View class="flex-row items-center gap-2.5 px-4 py-3 border-b border-border">
            <Ico icon={Search} size={16} class="text-muted-foreground" />
            <Input
              testID="command-input"
              value={query()}
              autoFocus
              placeholder="搜索文章、金句、电子书、博主，或输入命令…（回车直接搜索）"
              onChange={(e) => query.set(e.value)}
              onSubmit={runSelected}
              class="flex-1 text-[14px] text-foreground"
            />
            <If when={searchBusy()}>
              <Text class="text-[11px] text-muted-foreground">检索中…</Text>
            </If>
            <View
              onPress={() => commandOpen.set(false)}
              role="button"
              class="p-1 rounded"
            >
              <Ico icon={X} size={14} class="text-muted-foreground" />
            </View>
          </View>

          {/* Filtered Commands */}
          <Scroll class="flex-1" contentClass="p-2 gap-0.5">
            <If
              when={filtered().length > 0}
              else={
                <View class="py-10 items-center">
                  <Text class="text-[13px] text-muted-foreground">没有匹配的命令或频道</Text>
                </View>
              }
            >
              <Each of={filtered()}>
                {(cmd, idx) => (
                  <View
                    testID={cmd().id}
                    onPress={() => runCommand(cmd())}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      idx() === selectedIndex() && query().trim() !== ""
                        ? "flex-row items-center justify-between rounded-lg px-3 py-2 bg-accent"
                        : "flex-row items-center justify-between rounded-lg px-3 py-2 hover:bg-accent active:bg-muted"
                    }
                  >
                    <View class="flex-row items-center gap-2.5 flex-1 overflow-hidden">
                      <Ico icon={cmd().icon} size={14} class="text-muted-foreground" />
                      <Text class="line-clamp-1 text-[13px] text-foreground flex-1">
                        {cmd().label}
                      </Text>
                    </View>
                    <View class="flex-row items-center gap-2">
                      <Text class="text-[11px] text-muted-foreground">{cmd().group}</Text>
                      <If when={Boolean(cmd().shortcut)}>
                        <View class="rounded border border-[#DFDDD6] dark:border-[#33312C] bg-[#F5F3EE] dark:bg-[#24231F] px-1.5 py-0.5">
                          <Text class="text-[10px] font-mono text-muted-foreground">
                            {cmd().shortcut}
                          </Text>
                        </View>
                      </If>
                    </View>
                  </View>
                )}
              </Each>
            </If>
          </Scroll>

          {/* Footer Shortcut Legend */}
          <View class="flex-row items-center justify-between px-4 py-2 border-t border-border bg-muted">
            <View class="flex-row items-center gap-1.5">
              <Ico icon={CommandIcon} size={11} class="text-muted-foreground" />
              <Text class="text-[11px] text-muted-foreground">
                J / K 切换 · E 归档 · S 收藏 · [ ] 专注模式 · / 搜索
              </Text>
            </View>
            <Text class="text-[11px] text-muted-foreground">ESC 关闭</Text>
          </View>
      </View>
    </Dialog>
  );
}
