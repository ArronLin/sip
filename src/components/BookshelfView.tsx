/**
 * [INPUT]: Popup 在根层显示菜单。SIP_ACCENT 提供品牌橙。本地书库、微信读书状态与 WeReadSettings、LocalShelfPanel、WeReadShelfPanel、DiscoverBooksPanel 和全局 Esc 事件。
 * [OUTPUT]: BookshelfView 以书源标签标识双书架，保留书架状态，提供发现好书与返回、本地导入和文件菜单。
 * [POS]: Dedicated Studio View rendered inside SipShell when activeChannel().mode === "books"
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Popup, popupAnchor } from "./Popup";
import { SIP_ACCENT } from "../utils/tokens";
import { Clipboard, computed, effect, Scroll, signal, Text, View } from "nsh";
import { WeReadSettings } from "./WeReadSettings";
import { Dialog, Input } from "nsh/base";
import { Menu, type MenuItem } from "nsh/desktop";
import { sipApi } from "../api/client";
import {
  notify,
  escapeDismissTick,
  sidebarVisible,
} from "../store/appStore";
import {
  bookAppearance,
  books,
  calibreModalOpen,
  downloadWebDavBookNow,
  importBooksViaPicker,
  importLocalBookFolder,
  importDroppedBookUris,
  kindleModalBookId,
  metaScraperBookId,
  openBookReader,
  releaseLocalBookCache,
  reloadBooks,
  reloadWebDavStatus,
  reloadWeReadStatus,
  removeBookFromLibrary,
  syncWebDavNow,
  updateBookAppearance,
  updateBookStatusOrMeta,
  webDavModalOpen,
  webDavStatus,
  webDavSyncing,
  weReadBooks,
  weReadStatus,
} from "../store/bookStore";
import type { BookItem } from "../types";
import {
  ArrowLeft,
  ArrowLeftRight,
  BookMarked,
  Check,
  ChevronDown,
  Cloud,
  Compass,
  FolderOpen,
  FolderSync,
  Ico,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Upload,
  X,
} from "./Icons";
import { SIP_BACKDROP, SIP_LAYOUT } from "../utils/tokens";
import { SipSpinner } from "./SipArt";
import { SipButton } from "./SipButton";
import { SipDialog } from "./SipDialog";
import { WebDavSettings } from "./WebDavSettings";
import { WeReadShelfPanel } from "./WeReadShelfPanel";

import { DiscoverBooksPanel } from "./DiscoverBooksPanel";
import { LocalShelfPanel } from "./LocalShelfPanel";

export function BookshelfView() {
  const discovering = signal(false);
  let lastEscape = escapeDismissTick();
  effect(() => {
    const tick = escapeDismissTick();
    if (tick === lastEscape) return;
    lastEscape = tick;
    discovering.set(false);
  });

  return (
    <View class="flex-1 min-w-0 relative">
      {/* 保留书架布局和滚动位置。发现页打开时，书架不接收输入。 */}
      <View class="flex-1" style={{ visibility: discovering() ? "hidden" : "visible" }}>
        <ShelfContent onDiscover={() => discovering.set(true)} />
      </View>
      <If when={discovering()}>
        <View testID="shelf-discovery" class="absolute inset-0 bg-white dark:bg-[#111110]">
          <View
            desktop={{ windowDrag: true }}
            class="flex-row items-center gap-4 border-b border-black/[0.06] dark:border-white/[0.07]"
            style={{ height: SIP_LAYOUT.TOP_BAR_H, paddingLeft: sidebarVisible() ? 16 : SIP_LAYOUT.TRAFFIC_LIGHT_SAFE_LEFT }}
          >
            <SipButton testID="shelf-discovery-back" icon={ArrowLeft} label="返回书架"
              size="sm" variant="ghost" onPress={() => discovering.set(false)} />
            <View class="h-4 w-px bg-black/[0.10] dark:bg-white/[0.12]" />
            <Text class="text-[14.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">发现好书</Text>
          </View>
          <Scroll testID="shelf-discovery-scroll" class="flex-1" contentClass="px-6 pt-5 pb-16 items-center">
            <View class="w-full" style={{ maxWidth: 1060 }}>
              <DiscoverBooksPanel />
            </View>
          </Scroll>
        </View>
      </If>
    </View>
  );
}

function ShelfContent(props: { onDiscover: () => void }) {
  const options = signal(false);
  let lastClose=escapeDismissTick();
  effect(()=>{
    const tick=escapeDismissTick();
    if(tick!==lastClose){lastClose=tick;options.set(false);}
  });
  const width=signal(1100);
  const selectedId=signal("");
  const shelfTab = signal<"local" | "weread">("local");
  const query = signal("");
  const formatFilter = signal<"all" | "epub" | "pdf" | "kindle" | "text">("all");
  const viewMode = signal<"grid" | "list">("grid");
  const importing = signal(false);
  const dragOver = signal(false);
  const searchOpen = signal(false);
  const importMenuOpenAnchor = popupAnchor();
  const importMenuOpen = signal(false);
  const pathImportOpen = signal(false);
  const localPathInput = signal("");
  const pathBusy = signal(false);

  if (!weReadStatus()) {
    void reloadWeReadStatus();
  }
  if (!webDavStatus()) {
    void reloadWebDavStatus();
  }
  const hasWebDav = computed(
    () => Boolean(webDavStatus()?.configured && webDavStatus()?.config.enabled)
  );
  const hasWeReadShelf = computed(
    () => Boolean(weReadStatus()?.configured) || weReadBooks().length > 0
  );

  // Inline custom dialogs (strictly no native alert/confirm/prompt)
  const editingBook = signal<BookItem | null>(null);
  const editTitle = signal("");
  const editAuthor = signal("");
  const confirmDeleteBook = signal<BookItem | null>(null);
  const deleteFileToo = signal(false);

  function discover() {
    importMenuOpen.set(false);
    props.onDiscover();
  }

  async function handleImportPicker(folder = false) {
    if (importing()) return;
    importing.set(true);
    try {
      if (folder) await importLocalBookFolder();
      else await importBooksViaPicker();
    } finally {
      importing.set(false);
    }
  }

  async function handleFileDrop(uris: string[]) {
    dragOver.set(false);
    if (!uris.length || importing()) return;
    importing.set(true);
    try {
      await importDroppedBookUris(uris);
    } finally {
      importing.set(false);
    }
  }

  async function handleImportLocalPath() {
    const p = localPathInput().trim();
    if (!p || pathBusy()) return;
    pathBusy.set(true);
    try {
      const linkOnly = bookAppearance().importMode === "link";
      const res = await sipApi.importBookPath(p, linkOnly);
      await reloadBooks();
      localPathInput.set("");
      pathImportOpen.set(false);
      notify(`已加入 Sip 本地书架：《${res.book.title}》`);
    } catch (e) {
      notify(`导入失败：${String(e)}`, "error");
    } finally {
      pathBusy.set(false);
    }
  }

  async function handleExportNote(book: BookItem) {
    try {
      const res = await sipApi.exportBookReadingNote(book.id);
      await Clipboard.write({ text: res.markdown });
      notify(`已复制《${book.title}》Markdown 阅读笔记`);
    } catch (e) {
      notify(`导出笔记失败：${String(e)}`, "error");
    }
  }

  function openBookContextMenu(book: BookItem, pos: { x: number; y: number }) {
    const items: MenuItem[] = [
      { label: "打开阅读", onSelect: () => void openBookReader(book.id) },
      { label: "查看本书划线", onSelect: () => selectedId.set(book.id) },
      { label: "复制 Markdown 阅读笔记", onSelect: () => void handleExportNote(book) },
      { type: "separator" },
      {
        label: "标记为「在读」",
        checked: book.status === "reading",
        onSelect: () => void updateBookStatusOrMeta(book.id, { status: "reading" }),
      },
      {
        label: "标记为「已读」",
        checked: book.status === "finished",
        onSelect: () => void updateBookStatusOrMeta(book.id, { status: "finished" }),
      },
      {
        label: "标记为「未读」",
        checked: book.status === "unread",
        onSelect: () => void updateBookStatusOrMeta(book.id, { status: "unread" }),
      },
      { type: "separator" },
      {
        label: "查找封面和作者…",
        onSelect: () => metaScraperBookId.set(book.id),
      },
      {
        label: "编辑书名与作者…",
        onSelect: () => {
          editingBook.set(book);
          editTitle.set(book.title);
          editAuthor.set(book.author);
        },
      },
      {
        label: "Kindle / KOReader 传书与同步…",
        onSelect: () => kindleModalBookId.set(book.id),
      },
      ...(book.syncStatus === "cloud_only"
        ? [
            {
              label: "从 WebDAV 下载到本地",
              onSelect: () => void downloadWebDavBookNow(book),
            },
          ]
        : [
            ...(book.remotePath && !book.isStarter
              ? [
                  {
                    label: "释放本地缓存（保留云端）",
                    onSelect: () => void releaseLocalBookCache(book),
                  },
                ]
              : []),
            ...(book.filePath
              ? [
                  {
                    label: "在 Finder 中显示原件",
                    onSelect: () => void sipApi.openSystemPath(book.filePath),
                  },
                ]
              : []),
          ]),
      { type: "separator" },
      {
        label: "从书架移除…",
        onSelect: () => {
          deleteFileToo.set(false);
          confirmDeleteBook.set(book);
        },
      },
    ];
    void Menu.popup(items, pos);
  }

  return (
    <View
      testID="bookshelf-view"
      onLayout={e=>{if(e.bounds.size.width>0)width.set(e.bounds.size.width)}}
      onFileDragEnter={() => dragOver.set(true)}
      onFileDragLeave={() => dragOver.set(false)}
      onFileDrop={(e) => void handleFileDrop(e.uris)}
      class="flex-1 bg-white dark:bg-[#111110] flex-col overflow-hidden relative"
    >
      {/* Unified 48px Calm Bookshelf Header (Apple Books / Things 3 density) */}
      <View
        desktop={{ windowDrag: true }}
        class="flex-row items-center justify-between px-6 border-b border-black/[0.06] dark:border-white/[0.07] bg-white dark:bg-[#111110]"
        style={{
          height: SIP_LAYOUT.TOP_BAR_H,
          paddingLeft: sidebarVisible() ? 24 : SIP_LAYOUT.TRAFFIC_LIGHT_SAFE_LEFT,
        }}
      >
        <View class="flex-row items-center gap-2.5">
          <View
            testID="shelf-sidebar-toggle"
            onPress={() => sidebarVisible.update((v) => !v)}
            role="button"
            style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
            class="items-center justify-center rounded-md hover:bg-[#F4F3F0] dark:hover:bg-[#1E1D1B] active:opacity-75"
          >
            <Ico
              icon={sidebarVisible() ? PanelLeftClose : PanelLeftOpen}
              size={15}
              class="text-[#75716B] dark:text-[#96928B]"
            />
          </View>
          <If
            when={hasWeReadShelf()}
            else={<Text class="text-[12px] text-[#94908A]">本地书架 ({books().length})</Text>}
          >
            <View class="flex-row items-center gap-0.5 rounded-lg bg-[#F3F1EC] dark:bg-[#1E1D1A] p-0.5">
              <View
                testID="bookshelf-tab-local"
                onPress={() => shelfTab.set("local")}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  shelfTab() === "local"
                    ? "rounded-md bg-white dark:bg-[#2A2825] px-2.5 py-0.5"
                    : "rounded-md px-2.5 py-0.5 hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                }
              >
                <Text
                  class={
                    shelfTab() === "local"
                      ? "text-[11.5px] font-medium text-[#181715] dark:text-[#F5F4F0]"
                      : "text-[11.5px] text-[#75716B] dark:text-[#96928B]"
                  }
                >
                  本地书架 ({books().length})
                </Text>
              </View>
              <View
                testID="bookshelf-tab-weread"
                onPress={() => shelfTab.set("weread")}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  shelfTab() === "weread"
                    ? "rounded-md bg-white dark:bg-[#2A2825] px-2.5 py-0.5"
                    : "rounded-md px-2.5 py-0.5 hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                }
              >
                <Text
                  class={
                    shelfTab() === "weread"
                      ? "text-[11.5px] font-medium text-[#181715] dark:text-[#F5F4F0]"
                      : "text-[11.5px] text-[#75716B] dark:text-[#96928B]"
                  }
                >
                  微信读书 ({weReadBooks().length})
                </Text>
              </View>
            </View>
          </If>
        </View>

        <View class="flex-row items-center gap-1.5">
          {/* Minimal WebDAV Cloud Sync Button (only visible once configured & enabled) */}
          <If when={hasWebDav()}>
            <View
              testID="bookshelf-webdav-sync-btn"
              onPress={() => {
                if (webDavStatus()?.config.lastSyncError) {
                  webDavModalOpen.set(true);
                } else {
                  void syncWebDavNow(true);
                }
              }}
              onContextMenu={() => webDavModalOpen.set(true)}
              role="button"
              style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
              class="items-center justify-center rounded-md relative hover:bg-[#F4F3F0] dark:hover:bg-[#1E1D1B] active:opacity-75"
            >
              <If
                when={webDavSyncing()}
                else={
                  <Ico
                    icon={Cloud}
                    size={14}
                    class={
                      webDavStatus()?.config.lastSyncError
                        ? "text-[#C44234] dark:text-[#F08074]"
                        : "text-[#6B6761] dark:text-[#9E9A93]"
                    }
                  />
                }
              >
                <SipSpinner size={13} color="#E96F1A" />
              </If>
              <If when={Boolean(webDavStatus()?.config.lastSyncError) && !webDavSyncing()}>
                <View class="w-1.5 h-1.5 rounded-full bg-[#C44234] absolute top-1 right-1" />
              </If>
            </View>
          </If>

          {/* Collapsible Search Control */}
          <If
            when={searchOpen() || Boolean(query().trim())}
            else={
              <View
                testID="bookshelf-search-btn"
                onPress={() => searchOpen.set(true)}
                role="button"
                style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
                class="items-center justify-center rounded-md hover:bg-[#F4F3F0] dark:hover:bg-[#1E1D1B] active:opacity-75"
              >
                <Ico icon={Search} size={14} class="text-[#6B6761] dark:text-[#9E9A93]" />
              </View>
            }
          >
            <View class="flex-row items-center gap-1">
              <View style={{ width: 196 }}>
                <Input
                  value={query()}
                  autoFocus
                  onChange={(e) => { const v = e.value; query.set(v) }}
                  placeholder={shelfTab()==="local"?"搜书名、作者或格式…":"搜书名、作者或分类…"}
                  class="h-7 rounded-lg bg-[#F5F4F1] dark:bg-[#1B1A18] border border-[#E6E4DF] dark:border-[#2E2C28] px-2.5 text-[12px] text-[#181715] dark:text-[#F5F4F0]"
                />
              </View>
              <View
                onPress={() => {
                  query.set("");
                  searchOpen.set(false);
                }}
                role="button"
                style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
                class="items-center justify-center rounded-md hover:bg-[#F4F3F0] dark:hover:bg-[#1E1D1B] active:opacity-75"
              >
                <Ico icon={X} size={13} class="text-[#8E8A84]" />
              </View>
            </View>
          </If>

          <View
            testID="shelf-discover"
            onPress={discover}
            role="button"
            style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H }}
            class="flex-row items-center gap-1.5 rounded-md px-2.5 hover:bg-[#F4F3F0] dark:hover:bg-[#1E1D1B] active:opacity-75"
          >
            <Ico icon={Compass} size={13.5} class="text-[#6B6761] dark:text-[#9E9A93]" />
            <Text class="text-[12px] font-medium text-[#55524C] dark:text-[#B5B1AA]">发现好书</Text>
          </View>

          {/* 本地导入与批量操作 */}
          <View class="flex-row items-center">
            <SipButton
              label="导入本地书架"
              loadingLabel="导入中…"
              size="sm"
              loading={() => importing()}
              icon={FolderOpen}
              variant="primary"
              onPress={() => {
                importMenuOpen.set(false);
                void handleImportPicker();
              }}
            />
            <View ref={importMenuOpenAnchor.ref}
              testID="bookshelf-import-more-btn"
              onPress={() => importMenuOpen.update((v) => !v)}
              role="button"
              style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H, width: SIP_LAYOUT.TOOLBAR_BTN_H }}
              class={
                importMenuOpen()
                  ? "ml-1 items-center justify-center rounded-md bg-[#EAE7DF] dark:bg-[#262522]"
                  : "ml-1 items-center justify-center rounded-md border border-[#E6E4DF] dark:border-[#2E2C28] hover:bg-[#F4F3F0] dark:hover:bg-[#1E1D1B] active:opacity-75"
              }
            >
              <Ico icon={ChevronDown} size={13} class="text-[#55524C] dark:text-[#B5B1AA]" />
            </View>
          </View>
        </View>
      </View>

      {/* Secondary Import Popover (Native macOS Popover Vibrancy) */}
      <If when={importMenuOpen()}>
        <Popup anchor={importMenuOpenAnchor} close={()=>importMenuOpen.set(false)}>
          <View
            class="rounded-xl border border-black/[0.08] dark:border-white/[0.10] bg-white dark:bg-[#1C1B18] p-1.5 gap-0.5 shadow-xl"
            style={{ width: 264 }}
          >
            <View
              testID="shelf-import-folder"
              onPress={() => {
                importMenuOpen.set(false);
                void handleImportPicker(true);
              }}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-start gap-2 rounded-lg px-2.5 py-2 hover:bg-black/[0.045] dark:hover:bg-white/[0.07]"
            >
              <Ico icon={FolderOpen} size={14} class="text-[#6B6761] dark:text-[#9E9A93]" />
              <View class="flex-1 gap-1">
                <Text class="text-[12px] text-[#181715] dark:text-[#F5F4F0]">从文件夹批量导入本地书架…</Text>
                <Text class="text-[11px] leading-[16px] text-[#75716B] dark:text-[#ABA69E]">
                  按书名匹配微信读书划线，不上传文件。
                </Text>
              </View>
            </View>
            <View
              onPress={() => {
                importMenuOpen.set(false);
                pathImportOpen.update((v) => !v);
              }}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-black/[0.045] dark:hover:bg-white/[0.07] active:opacity-75"
            >
              <Ico icon={FolderOpen} size={13.5} class="text-[#6B6761] dark:text-[#9E9A93]" />
              <Text class="text-[12px] text-[#181715] dark:text-[#F5F4F0]">粘贴本地路径 / 仅引用</Text>
            </View>
            <View
              onPress={() => {
                importMenuOpen.set(false);
                calibreModalOpen.set(true);
              }}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-black/[0.045] dark:hover:bg-white/[0.07] active:opacity-75"
            >
              <Ico icon={BookMarked} size={13.5} class="text-[#6B6761] dark:text-[#9E9A93]" />
              <Text class="text-[12px] text-[#181715] dark:text-[#F5F4F0]">从 Calibre 书库导入…</Text>
            </View>
            <View
              onPress={async () => {
                importMenuOpen.set(false);
                try {
                  const res = await sipApi.scanWatchFolder();
                  if (!res.configured) {
                    notify("请先在「书籍与同步」添加文件夹");
                  } else {
                    await reloadBooks();
                    notify(
                      res.imported > 0
                        ? `已导入 ${res.imported} 本书${res.scraped > 0 ? `（已补全 ${res.scraped} 本书的信息）` : ""}`
                        : `已扫描 ${res.scanned} 本，暂无新书`
                    );
                  }
                } catch (e) {
                  notify(`检查文件夹失败：${String(e)}`, "error");
                }
              }}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-black/[0.045] dark:hover:bg-white/[0.07] active:opacity-75"
            >
              <Ico icon={FolderSync} size={13.5} class="text-[#6B6761] dark:text-[#9E9A93]" />
              <Text class="text-[12px] text-[#181715] dark:text-[#F5F4F0]">检查自动导入文件夹</Text>
            </View>
            <View
              onPress={() => {
                importMenuOpen.set(false);
                kindleModalBookId.set(books()[0]?.id ?? "__sync__");
              }}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-black/[0.045] dark:hover:bg-white/[0.07] active:opacity-75"
            >
              <Ico icon={ArrowLeftRight} size={13.5} class="text-[#6B6761] dark:text-[#9E9A93]" />
              <Text class="text-[12px] text-[#181715] dark:text-[#F5F4F0]">Kindle / KOReader 双向同步…</Text>
            </View>
            <View
              testID="shelf-discover-menu"
              onPress={discover}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-black/[0.045] dark:hover:bg-white/[0.07] active:opacity-75"
            >
              <Ico icon={Compass} size={13.5} class="text-[#6B6761] dark:text-[#9E9A93]" />
              <Text class="text-[12px] text-[#181715] dark:text-[#F5F4F0]">发现免费经典图书</Text>
            </View>
            <View
              testID="shelf-webdav-menu"
              onPress={() => {
                importMenuOpen.set(false);
                webDavModalOpen.set(true);
              }}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-black/[0.045] dark:hover:bg-white/[0.07] active:opacity-75"
            >
              <Ico icon={Cloud} size={13.5} class="text-[#6B6761] dark:text-[#9E9A93]" />
              <Text class="text-[12px] text-[#181715] dark:text-[#F5F4F0]">
                {hasWebDav() ? "云同步设置（WebDAV）…" : "开启云同步（WebDAV）…"}
              </Text>
            </View>
            <View
              onPress={() => {
                importMenuOpen.set(false);
                options.set(true);
              }}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-black/[0.045] dark:hover:bg-white/[0.07] active:opacity-75"
            >
              <Ico icon={BookMarked} size={13.5} class={SIP_ACCENT.icon} />
              <Text class="text-[12px] text-[#181715] dark:text-[#F5F4F0]">微信读书书架与同步…</Text>
            </View>
          </View>
        </Popup>
      </If>

      {/* Optional Path / Link-Mode Import Strip */}
      <If when={pathImportOpen()}>
        <View class="px-6 py-3 bg-[#FAF8F4] dark:bg-[#161513] border-b border-[#EFECE7] dark:border-[#242220] flex-row items-center gap-3">
          <View class="flex-1">
            <Input
              value={localPathInput()}
              onChange={(e) => { const v = e.value; localPathInput.set(v) }}
              onSubmit={() => void handleImportLocalPath()}
              placeholder="粘贴本地 EPUB / PDF / MOBI / AZW3 / FB2 / CBZ / MD / TXT / HTML 文件路径…"
              class="h-8 rounded-lg bg-white dark:bg-[#1D1C1A] border border-[#E4E0D8] dark:border-[#302E2A] px-3 text-[12.5px] text-[#181715] dark:text-[#F5F4F0]"
            />
          </View>
          <View
            onPress={() =>
              void updateBookAppearance({
                importMode: bookAppearance().importMode === "link" ? "copy" : "link",
              })
            }
            role="button"
            style={{ cursor: "pointer" }}
            class="flex-row items-center gap-1.5 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#1D1C1A] px-2.5 h-8 hover:bg-[#F4F2EE] active:opacity-75"
          >
            <View
              class={
                bookAppearance().importMode === "link"
                  ? "w-3.5 h-3.5 rounded bg-[#E96F1A] items-center justify-center"
                  : "w-3.5 h-3.5 rounded border border-[#B5B1AA]"
              }
            >
              <If when={bookAppearance().importMode === "link"}>
                <Ico icon={Check} size={10} class="text-white" />
              </If>
            </View>
            <Text class="text-[11.5px] text-[#55524C] dark:text-[#B5B1AA]">仅引用原路径（不拷贝）</Text>
          </View>
          <SipButton
            label="加入书架"
            loadingLabel="加入中…"
            loading={() => pathBusy()}
            variant="primary"
            onPress={() => void handleImportLocalPath()}
          />
          <View
            onPress={() => pathImportOpen.set(false)}
            role="button"
            style={{ cursor: "pointer" }}
            class="p-1.5 rounded-md hover:bg-[#ECEAE5] dark:hover:bg-[#262523]"
          >
            <Ico icon={X} size={14} class="text-[#75716B]" />
          </View>
        </View>
      </If>

      <If when={webDavModalOpen()}>
        <SipDialog
          testID="webdav-modal"
          size="lg"
          title="云同步（WebDAV）"
          onClose={() => webDavModalOpen.set(false)}
          closeDisabled={webDavSyncing}
          footerRight={
            <SipButton
              testID="webdav-modal-close"
              label="完成"
              variant="secondary"
              disabled={webDavSyncing}
              onPress={() => webDavModalOpen.set(false)}
            />
          }
        >
          <Scroll style={{ maxHeight: 540 }} contentClass="p-5">
            <WebDavSettings inDialog />
          </Scroll>
        </SipDialog>
      </If>

      <If when={options()}>
        <Dialog open={true} closeOnBackdropPress={false} onOpenChange={e=>{if(!e.open)options.set(false);}} animation="fade"
          backdropStyle={{backgroundColor:"rgba(18,17,15,0.32)"}} class="flex-1 items-center justify-center relative">
          <View class="absolute inset-0" focusable={false} onPress={()=>options.set(false)} />
          <View onPress={()=>{}} style={{width:660,maxWidth:"92%",maxHeight:"92%",height:592}} class="bg-white dark:bg-[#1D1B19] rounded-2xl shadow-2xl overflow-hidden">
            <Scroll class="flex-1" contentClass="p-5"><WeReadSettings/></Scroll>
            <View class="flex-row justify-end px-5 py-3 border-t border-black/[0.07] dark:border-white/[0.08]">
              <SipButton testID="wr-close" variant="primary" label="返回书架" onPress={()=>options.set(false)}/>
            </View>
          </View>
        </Dialog>
      </If>
      {/* Dual-Shelf Body: Dedicated WeRead Cloud Shelf Tab OR Local Readable Bookshelf */}
      <If
        when={shelfTab() === "weread" && hasWeReadShelf()}
        else={
          <LocalShelfPanel width={width} selectedId={selectedId} query={query} formatFilter={formatFilter} viewMode={viewMode}
            onDiscover={discover} handleImportPicker={() => handleImportPicker()} openBookContextMenu={openBookContextMenu}/>
        }
      >
        <WeReadShelfPanel query={query} settings={()=>options.set(true)} />
      </If>

      {/* Active Finder Drag Overlay (Zero Layout Shift) */}
      <If when={dragOver()}>
        <View
          class="absolute inset-4 rounded-2xl border-2 border-[#E96F1A] dark:border-[#FFA45C] bg-[#FAF8F4]/95 dark:bg-[#181715]/95 items-center justify-center gap-3 z-40"
        >
          <View class="w-12 h-12 rounded-2xl bg-[#FFF3E6] dark:bg-[#322315] items-center justify-center">
            <Ico icon={Upload} size={22} class={SIP_ACCENT.icon} />
          </View>
          <Text class="text-[16px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
            松开即可导入到 Sip 本地书架
          </Text>
          <Text class="text-[12.5px] text-[#75716B] dark:text-[#96928B]">
            支持 EPUB · PDF · MOBI · AZW3 · FB2 · CBZ · MD · TXT · HTML
          </Text>
        </View>
      </If>

      {/* Custom Edit Metadata Dialog */}
      <If when={Boolean(editingBook())}>
        <View
          onPress={() => editingBook.set(null)}
          class="absolute inset-0 bg-black/40 items-center justify-center p-6"
        >
          <View
            onPress={() => {}}
            class="w-full max-w-[420px] rounded-2xl border border-[#E6E4DF] dark:border-[#2E2C28] bg-white dark:bg-[#191817] p-5 gap-3.5 shadow-2xl"
          >
            <Text class="text-[15px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
              编辑书目信息
            </Text>
            <View class="gap-1.5">
              <Text class="text-[12px] text-[#75716B]">书名</Text>
              <Input
                value={editTitle()}
                onChange={(e) => { const v = e.value; editTitle.set(v) }}
                class="h-9 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-[#FAF9F7] dark:bg-[#141312] px-3 text-[13px] text-[#181715] dark:text-[#F5F4F0]"
              />
            </View>
            <View class="gap-1.5">
              <Text class="text-[12px] text-[#75716B]">作者</Text>
              <Input
                value={editAuthor()}
                onChange={(e) => { const v = e.value; editAuthor.set(v) }}
                class="h-9 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-[#FAF9F7] dark:bg-[#141312] px-3 text-[13px] text-[#181715] dark:text-[#F5F4F0]"
              />
            </View>
            <View class="flex-row justify-end gap-2 mt-1">
              <SipButton label="取消" variant="secondary" onPress={() => editingBook.set(null)} />
              <SipButton
                label="保存"
                variant="primary"
                onPress={() => {
                  const b = editingBook();
                  if (b) {
                    void updateBookStatusOrMeta(b.id, {
                      title: editTitle().trim(),
                      author: editAuthor().trim(),
                    });
                  }
                  editingBook.set(null);
                }}
              />
            </View>
          </View>
        </View>
      </If>

      {/* Custom Remove Confirmation Dialog */}
      <If when={Boolean(confirmDeleteBook())}>
        <View
          onPress={() => confirmDeleteBook.set(null)}
          class="absolute inset-0 bg-black/40 items-center justify-center p-6"
        >
          <View
            onPress={() => {}}
            class="w-full max-w-[420px] rounded-2xl border border-[#E6E4DF] dark:border-[#2E2C28] bg-white dark:bg-[#191817] p-5 gap-3.5 shadow-2xl"
          >
            <Text class="text-[15px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
              从书架移除《{confirmDeleteBook()?.title}》？
            </Text>
            <Text class="text-[12.5px] leading-[19px] text-[#75716B] dark:text-[#96928B]">
              阅读进度、书签和本书对话记录会被清除；已摘录到「金句笔记库」的划线仍会保留。
            </Text>
            <If when={!confirmDeleteBook()?.linkedOnly && !confirmDeleteBook()?.isStarter}>
              <View
                onPress={() => deleteFileToo.update((v) => !v)}
                role="button"
                style={{ cursor: "pointer" }}
                class="flex-row items-center gap-2 py-1"
              >
                <View
                  class={
                    deleteFileToo()
                      ? "w-4 h-4 rounded bg-[#E96F1A] items-center justify-center"
                      : "w-4 h-4 rounded border border-[#B5B1AA]"
                  }
                >
                  <If when={deleteFileToo()}>
                    <Ico icon={Check} size={11} class="text-white" />
                  </If>
                </View>
                <Text class="text-[12.5px] text-[#55524C] dark:text-[#B5B1AA]">
                  同时删除 Sip 托管目录中的书籍副本
                </Text>
              </View>
            </If>
            <View class="flex-row justify-end gap-2 mt-1">
              <SipButton label="取消" variant="secondary" onPress={() => confirmDeleteBook.set(null)} />
              <SipButton
                label="确认移除"
                variant="accent"
                onPress={() => {
                  const b = confirmDeleteBook();
                  if (b) void removeBookFromLibrary(b.id, deleteFileToo());
                  confirmDeleteBook.set(null);
                }}
              />
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
