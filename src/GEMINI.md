# src/
> L2 | Parent: ../AGENTS.md

Member list
types.ts: 定义社交动态、跨模态学习统计与开关偏好。EpisodeDetail 引用 study 的章节、校准和离线音频路径。 单集详情携带上一版标识。定义 Sip 独立的转写偏好、节目倍速与朗读语速。 定义阅读、媒体、文件夹、书架、学习和设置的 IPC 数据结构。
api/client.ts: 封装 SipEngine 请求。提供动态搜索/预览/订阅、全文抓取、学习心跳与跨模态统计、本地订阅、选文翻译、查词、生词收藏、逐书同步和海报预览与保存。
utils/format.ts: 识别 X/微博/Bluesky/RSSHub 与小宇宙/播客 RSS 链接。Human-friendly date/time, media duration, timestamp parsing, and URL helpers.
utils/fonts.ts: Bundled WOFF2 Chinese font registry (LXGW WenKai, Noto Serif SC, Noto Sans SC, Zhuque Fangsong, PingFang SC) auto-registered by NSH.
utils/tokens.ts: SIP_ACCENT 定义深浅色链接与强调色。Unified macOS layout geometry tokens (`TITLEBAR_SAFE_H: 36`, `TOP_BAR_H: 48`, `TRAFFIC_LIGHT_SAFE_LEFT: 84`, `TOOLBAR_BTN_H: 28`) and `NSVisualEffectView` vibrancy presets (`SIP_BACKDROP`).
utils/textHighlights.ts: Pure TextViewDocument AST injector that paints saved user highlights directly inside article paragraphs with 4 palette colors and strips raw color tags for note cards.
store/walk.ts: 随机漫步抽取四类内容。书摘先选书再选句。保留会话历史。
store/appStore.ts: Reactive Solid-signal state store coordinating Readwise triage, keyboard navigation, RSS, SubCast Media (deep-read/guide/chat), auto-draining bilingual title translation queue, actionable AI setup toasts, Highlights, Posters, Vocab, and Settings.
store/bookStore.ts: 增加 WebDAV 状态、手动/防抖自动同步、按需下载与释放缓存。importLocalBookFolder 供书架和设置批量导入本地文件并按书名匹配划线。Dedicated ebook domain store managing local Bookshelf items, 12 reading themes, BookReader state, Picker & Finder drag-and-drop (`importDroppedBookUris`) & custom-font importers, `sip://book/` deep-link navigation, Calibre/Kindle modals, and 20 custom AI prompts.
components/: 原生界面、空状态与动效。文件职责见 [组件地图](components/AGENTS.md)。

store/walkTranslation.ts: 提供查词原文。切换原文、译文或对照。按需补齐标题和摘要。

store/xBookmarks.ts: X 书签响应式状态、文件夹/忽略列表、双选删除目标与本机同步心跳监听。

[PROTOCOL]: Update this header on change, then check AGENTS.md
