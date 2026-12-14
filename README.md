<p align="center">
  <img src="assets/sip-logo.png" width="84" alt="Sip 橙色折带标志">
</p>
<h1 align="center">Sip · 细品</h1>
<p align="center">
  <strong>在 Mac 上读文章、刷动态、听播客、翻电子书。再遇见你划过的那句话。</strong><br>
  Read feeds, social streams and books, follow podcasts line by line, and rediscover what you saved.
</p>
<p align="center">
  <a href="https://github.com/joeseesun/sip/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/joeseesun/sip?color=e66832&amp;label=Sip"></a>
  <img alt="macOS 14 or later, Apple Silicon" src="https://img.shields.io/badge/macOS_14%2B-Apple_Silicon-353535">
  <a href="LICENSE"><img alt="AGPL-3.0-only" src="https://img.shields.io/badge/license-AGPL--3.0--only-42624e"></a>
</p>
<p align="center">
  <strong><a href="https://github.com/joeseesun/sip/releases/latest/download/Sip-macos-arm64.dmg">下载 Mac 版</a></strong> ·
  <a href="https://sip.qiaomu.ai/">官网</a> ·
  <a href="#从源码运行">从源码运行</a> ·
  <a href="https://github.com/joeseesun/sip/issues">反馈</a> ·
  中文 / <a href="#english">English</a>
</p>

![Sip 三栏阅读界面，左边是订阅，中间是文章列表，右边正在读《我们为什么会重读一本书》](docs/images/workspace.webp)

## 还记得上次划线的那一页吗？

听访谈时记住了一句话，想重听，却忘了在第几分钟。读书时划了线，合上书，就再也没翻到那一页。

在 Sip 里，点一句字幕就能听到当时的原声。读到好句子，可以把它收进「金句」，也可以做成一张图。隔几天打开「随机漫步」，那句话也许会和今天刚读的文章碰在一起。

### 先翻一本书

1. [下载 DMG](https://github.com/joeseesun/sip/releases/latest/download/Sip-macos-arm64.dmg)，打开后把 **Sip** 拖进「应用程序」。需要 Apple 芯片和 macOS 14 或更高版本。
2. 打开「电子书架」，选《道德经》或 *Alice in Wonderland*。**随书附带 6 本经典作品，断网也能读，无需 AI 密钥。**
3. 点 **Aa** 换一张阅读纸，试试霞鹜文楷。也可以直接把自己的 EPUB 或 PDF 拖进书架。

<details>
<summary>核对安装包与版本</summary>

在下载目录运行下面的命令，把结果与[对应版本](https://github.com/joeseesun/sip/releases)的 SHA-256 对照。应用内可从「设置 → 关于 → 检查增量更新」升级。

```sh
shasum -a 256 Sip-macos-arm64.dmg
```

</details>

## 从一句话出发

| 你想做的事 | 在 Sip 里试试 |
| --- | --- |
| 读自己挑的作者 | 在「探索发现」浏览乔木精选、导入 OPML，或浏览 1,342 个中文独立博客。全类型订阅（精选 / RSS / 动态 / 播客 / 本地 Markdown 文件夹）均支持改名、跨模态分组、退订与批量恢复。 |
| 刷博主与热藏榜 | 在三栏 / 卡片工作台订阅 X、即刻、微博、知乎、Bluesky、Reddit、GitHub 等创作者；支持自适应自然比例画廊、X Cookie 原生中文搜人、单篇直读与逐行双语对照。发现页内置 **Readwise X 高被引创作者榜**，原地预览后一键订阅。 |
| 听懂一句外语 | 在「全部音视频」打开节目，搜索双语字幕，点一句回听。重新识别后能切回上一版，连同译文和导读一起恢复。 |
| 对照两份笔记 | 将本地书与微信读书中的同一本书关联，按章节查看热门划线；也支持 **WebDAV / 坚果云 / iCloud / Alist** 双向同步书架进度与云端选书。 |
| 记住一个词 | 在正文或字幕里查词，保存例句和出处。复习时可用生词本，也可通过 AnkiConnect 发送到 Anki。不需要生词本、金句、X 书签、动态或学习统计时，可在设置里逐项隐藏。 |
| 翻翻旧收藏 | 「随机漫步」一次带回一条书摘、一篇文章、一期节目或一个生词；按 `⌘K` 输入关键词回车，直接全文搜索本地文章、笔记与书库，也可一键转到探索发现。 |
| 换一套阅读纸 | 内置 **霜银琥珀**（默认）、**素纸纯墨**、**云石深靛**、**骨瓷朱印**、**雨霁天青** 五套四字配色主题，支持浅色 / 深色 / 跟随系统切换。 |

### 一句话，四种排法

<p align="center">
  <img src="docs/images/verse.jpg" width="23%" alt="山水竖笺">
  <img src="docs/images/vermilion.jpg" width="23%" alt="朱砂漆红">
  <img src="docs/images/ticket.jpg" width="23%" alt="文艺票根">
  <img src="docs/images/forest.jpg" width="23%" alt="墨绿书房">
</p>

这是「金句」里 48 款海报样式中的四款。选好字体、画幅和是否显示 Sip 标志后，复制图片或保存 PNG。想分享整篇文章或一期播客，可以用「卡片」整理成一组图文。

### 把问题留在原文旁边

<img align="right" src="docs/images/ai-companion.webp" width="45%" alt="左侧是文章原文，右侧是针对所选段落的 AI 对话">

读到让你停下来的那句话，选中它，试着问一个具体的问题。

> 这句话在全文里起什么作用？请找出作者后面用到的两个例子。

在「设置」里选择已登录的 Codex、Claude Code 等命令行工具，或配置 DeepSeek、OpenRouter 等服务。使用本机工具仍可能调用云端模型，费用和额度取决于所选服务。

转写可以选择本机模型，首次使用要下载模型文件。阅读本地书、划线、制作金句海报都可以不配置 AI。

<br clear="right">

## 数据和隐私

- 阅读进度、订阅、划线和笔记保存在 Mac 上的 SQLite 数据库。音视频订阅、字幕和模型默认与同机 SubCast 共用。订阅刷新、在线书源、微信读书同步和模型下载需要联网。
- **社区共享默认开启。** Sip 会查询 SubCast 社区缓存。符合条件的字幕、导读、精读和 AI 图文卡片可能上传到共享服务。处理私密材料前，请避开这些功能。详见[共享逻辑](ext/sip-native/src/cards.rs)和[数据说明](SECURITY.md)。
- 使用在线翻译、云端转写或 AI 伴读时，所选内容、音频或上下文会发送给相应服务。只把本机 MCP 的访问令牌交给你信任的客户端。

## 从源码运行

在 Apple 芯片 Mac 上准备好 Xcode 命令行工具、CMake、Python 3、Rust 和 [Native Shell](https://nsh.dev/)。本次使用 NSH 0.9.0 和 Rust 1.99.1。请在空的父目录中开始。

```sh
git clone https://github.com/joeseesun/sip.git
cd sip
bash scripts/prepare.sh
export RUSTUP_TOOLCHAIN=1.99.1
nsh check
SIP_DATA_DIR="$(mktemp -d)" SUBCAST_DATA_DIR="$(mktemp -d)" nsh test
bash scripts/dev.sh
```

看到三栏阅读窗口后，打开「电子书架」检查示例书。开发运行默认使用日常数据目录，需要隔离时先设置 `SIP_DATA_DIR` 和 `SUBCAST_DATA_DIR`。部分集成测试需要联网。

**源码版与安装包的区别**　音视频、转写与词典底层核心 `subcast-core`（含词典资源）已直接内嵌在 Sip 仓库（`ext/subcast-core/`）中，无需额外克隆 `../subcast`；准备脚本仅校验内嵌核心并生成 6 条 Hacker Books 示例书目。完整榜单的第三方封面和书评没有随源码分发。它与书架里的 6 本完整 EPUB 是两套独立数据。

<details>
<summary>代码地图和离线阅读引擎</summary>

| 入口 | 职责 |
| --- | --- |
| [App.tsx](App.tsx) · [src](src) | Native Shell 窗口、TSX 阅读界面、播放器和状态 |
| [ext/sip-native](ext/sip-native) | Rust 订阅与转写、SQLite、搜索、书籍服务和本机 MCP |
| [book-engine](book-engine) | WKWebView 离线阅读、Kindle 转换与 Joka 海报渲染 |
| [tests](tests) · [App.test.tsx](App.test.tsx) | 合成数据回归测试和客户端集成测试 |

普通构建直接使用仓库里的离线资源。需要重建时，参阅[开发指南](CONTRIBUTING.md)和[第三方声明](NOTICE.md)。

</details>

## 参与项目

[报告问题或提建议](https://github.com/joeseesun/sip/issues) · [贡献指南](CONTRIBUTING.md) · [安全反馈](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md) · [官网源码](https://github.com/joeseesun/sip-website)

Sip 自有代码使用 [AGPL-3.0-only](LICENSE)。第三方组件、字体、书籍和封面保留各自的许可，见 [NOTICE](NOTICE.md)。

---

## English

**Sip is a native reader for Apple Silicon Macs running macOS 14 or later.** Follow RSS feeds, social creators (X, Jike, Weibo, Zhihu, Bluesky, Reddit, GitHub) with adaptive natural-ratio galleries and bilingual line-by-line reading, explore the Readwise X Leaderboard inside Discover, open Markdown folders, read EPUBs and PDFs synced over WebDAV/iCloud, and search bilingual transcripts. Click a line to replay the original audio, press `⌘K` to search local content or Discover immediately, switch across five curated light/dark themes, or hide sidebar modules you don't need. Random Walk brings back a passage, article, episode or word you saved.

[Download for Mac](https://github.com/joeseesun/sip/releases/latest/download/Sip-macos-arm64.dmg) · [Release notes](https://github.com/joeseesun/sip/releases) · [Website](https://sip.qiaomu.ai/) · [Report a bug](https://github.com/joeseesun/sip/issues)

1. Open the DMG and drag Sip to Applications. Compare the download’s SHA-256 with the matching release asset if you want to verify it.
2. Open the bookshelf and choose *Alice in Wonderland*. Six complete books are available offline. No AI key is required.
3. Try a different typeface with **Aa**, drop in your own EPUB, or save a quote as a poster.

**Privacy and costs.** Reading history and notes are stored locally. Sip shares media data with the local SubCast installation by default. Community sharing is on by default. Eligible transcripts, guides, deep reads and AI card decks may be uploaded to SubCast. Avoid those features for confidential material. Translation and AI providers may receive the selected text and context. Cloud transcription sends audio. Local CLI agents may still use paid cloud services. Local transcription requires a model download.

**Build from source.** Follow the [commands above](#从源码运行) with NSH 0.9.0, Rust 1.99.1, CMake, Python 3 and Xcode Command Line Tools. `subcast-core` and its offline dictionary are bundled directly inside the Sip repository (`ext/subcast-core/`), requiring no sibling checkout. The setup script verifies bundled assets and creates a six-entry sample catalog without third-party reviews or covers. Some tests use the network. See the [build notes](CONTRIBUTING.md), [security policy](SECURITY.md) and [third-party notices](NOTICE.md). Sip’s own code is licensed under [AGPL-3.0-only](LICENSE).

---

<p align="center">
  <strong>向阳乔木 · Joe</strong>　微信公众号「向阳乔木推荐看」<br>
  <a href="https://qiaomu.ai/">个人主页</a> · <a href="https://blog.qiaomu.ai/">博客</a> · <a href="https://tuijian.qiaomu.ai/">乔木推荐</a> · <a href="https://x.com/vista8">X @vista8</a> · <a href="https://github.com/joeseesun">GitHub @joeseesun</a>
</p>
