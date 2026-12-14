/**
 * [INPUT]: BookshelfView、应用存储与本地合成书籍。
 * [OUTPUT]: 为书架测试挂载窗口，记录首屏实际读取过书名的书籍数。
 * [POS]: 只在测试入口替换发现、微信读书、单书策略和存储请求，生产入口不导入它。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { BookshelfView } from "../src/components/BookshelfView";
import { books, weReadStatus } from "../src/store/bookStore";
import { posterDraft } from "../src/store/appStore";
import { sipApi } from "../src/api/client";
import type { BookItem, WeReadStatus, HighlightItem, WebDavStatus } from "../src/types";

const seen = new Set<string>();
const stats = signal("");
const shelf = Array.from({ length: 923 }, (_, i) => ({
  bookId: "wr" + i,
  get title() {
    seen.add("wr" + i);
    return "云端书 " + i;
  },
  author: "作者",
  category: "文学",
  cover: "",
  readingProgress: 57,
  noteCount: 9,
  reviewCount: 1,
  bookmarkCount: 2,
  finishReading: false,
  readUpdateTime: 0,
  readerLink: "https://weread.qq.com/web/reader/example",
  deepLink: "",
  syncedAt: 0,
}));
weReadStatus.set({
  books: shelf,
  cliTools: {},
  configured: true,
  booksCount: 923,
  maskedKey: "",
  highlightsCount: 0,
  matchedLocalCount: 0,
  keySource: "saved",
  lastSyncAt: 0,
} satisfies WeReadStatus);
books.set(
  Array.from(
    { length: 2000 },
    (_, i) =>
      ({
        id: "local" + i,
        get title() {
          seen.add("local" + i);
          return "本地藏书 " + i;
        },
        author: "作者",
        readingSeconds: 0,
        status: "unread",
        progressFraction: 0,
        highlightCount: 2,
        format: "epub",
        fileSize: 100000,
        syncStatus: i === 1 ? "cloud_only" : "local",
        remotePath: i === 1 ? "cloud1.epub" : "",
      }) as BookItem,
  ),
);
let loads = 0;
let visits = 0;
sipApi.hackerbooksFetch = async (kind) => ({
  data: kind === "books" ? [{ id: "OL1W", t: "静态书目 " + ++loads, q: 1, a: [] }] : [],
});
sipApi.hackerbooksLists = async () => ({ want: ++visits > 1 ? ["OL1W"] : [], read: [] });
sipApi.setWeReadMode=async(id,mode)=>{
  const bookModes={...weReadStatus()?.bookModes};
  if(mode==="active")delete bookModes[id];
  else bookModes[id]=mode;
  return { bookModes };
};
sipApi.listHighlights = async (kind, q, id) => ({
  highlights: [
    {
      id: "h0",
      sourceId: id,
      quoteOrig: "原句 " + id,
      timeLabel: "第一章",
      note: "读书笔记",
      quoteZh: "",
    } as HighlightItem,
  ],
});
sipApi.fetchWeReadInfo = async () => ({
  intro: "测试简介",
  rating: 93,
  ratingCount: 12,
  publisher: "出版社",
  cover: null,
  category: null,
  readerLink: null,
  deepLink: null,
  translator: null,
  wordCount: 123456,
});
sipApi.fetchWeReadPopular = async (bookId, uid) => ({
  bookId,
  totalCount: uid ? 25 : 976,
  items: Array.from({ length: 20 }, (_, n) => ({
    markText: "金句 " + bookId + " " + uid + " " + n,
    bookmarkId: "p" + n,
    chapterTitle: "第 1 章",
    range: "",
    totalCount: 18324,
  })),
});
sipApi.fetchWeReadChapters = async () => ({ chapters: [{ chapterUid: 139, title: "第 1 章" }] });
let mockWebDav: WebDavStatus = {
  configured: false,
  hasPassword: false,
  syncing: false,
  cloudOnlyCount: 1,
  syncedCount: 1,
  config: {
    enabled: false,
    preset: "nutstore",
    url: "",
    remoteDir: "/SipBooks",
    username: "",
    autoSync: true,
    onDemandDownload: true,
    lastSyncAt: 0,
    lastRemoteScanAt: 0,
    lastSyncSummary: "",
    lastSyncError: "",
    lastIndexEtag: "",
  },
};
sipApi.getWebDavStatus = async () => mockWebDav;
sipApi.testWebDav = async () => ({
  ok: true,
  latencyMs: 42,
  rootCreated: false,
  remoteBookCount: 3,
  message: "✓ 连接正常 · 42ms · 发现 3 本已有电子书",
});
sipApi.disconnectWebDav = async () => {
  mockWebDav = {
    ...mockWebDav,
    configured: false,
    hasPassword: false,
    config: { ...mockWebDav.config, enabled: false, url: "", username: "" },
  };
  return mockWebDav;
};
sipApi.saveWebDavConfig = async (payload) => {
  mockWebDav = {
    ...mockWebDav,
    configured: Boolean(payload.url ?? mockWebDav.config.url) && Boolean(payload.username ?? mockWebDav.config.username),
    hasPassword: mockWebDav.hasPassword || Boolean(payload.password),
    config: {
      ...mockWebDav.config,
      enabled: payload.enabled ?? mockWebDav.config.enabled,
      preset: payload.preset ?? mockWebDav.config.preset,
      url: payload.url ?? mockWebDav.config.url,
      remoteDir: payload.remoteDir ?? mockWebDav.config.remoteDir,
      username: payload.username ?? mockWebDav.config.username,
      autoSync: payload.autoSync ?? mockWebDav.config.autoSync,
      onDemandDownload: payload.onDemandDownload ?? mockWebDav.config.onDemandDownload,
    },
  };
  return mockWebDav;
};
sipApi.syncWebDav = async () => {
  mockWebDav = {
    ...mockWebDav,
    config: { ...mockWebDav.config, lastSyncAt: Date.now(), lastSyncSummary: "已是最新", lastSyncError: "" },
  };
  return {
    report: {
      upToDate: true,
      uploadedBooks: 0,
      downloadedBooks: 0,
      cloudAdded: 0,
      discoveredRemote: 0,
      updatedStates: 0,
      deletedBooks: 0,
      syncedAt: Date.now(),
      summary: "已是最新",
    },
    status: mockWebDav,
  };
};
mount(() => (
  <Window id="main" title="Sip" defaultSize={{ width: 1150, height: 800 }}>
    <BookshelfView />
    <View
      onPress={() => {
        stats.set(String(seen.size));
        seen.clear();
      }}
      testID="reads"
    >
      <Text>读取 {stats()}</Text>
    </View>
    <Text>
      {posterDraft()?.quoteOrig} / {posterDraft()?.episodeTitle}
    </Text>
  </Window>
));
