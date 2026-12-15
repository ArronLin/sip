# book-engine/
> L2 | Parent: ../AGENTS.md

build-joka.mjs: 执行 `node book-engine/build-joka.mjs`。读取相邻 joka-mobile 的渲染器。复用 qiaomu-reader 的 esbuild。按 CONTRIBUTING.md 安装 Playwright。借助 Chrome 生成离线脚本和样张。
src/sip-joka.js: 对接 Joka 主题、灵感画廊与组合生成器。加载本机字体与标志。用同一画布生成预览和导出图。
build.mjs: 复用相邻 qiaomu-reader 的依赖。校验阅读脚本语法。将离线资源输出至 ext/sip-native/assets/book-engine。
生成的 book-engine.js 含内嵌数据。保留原始字节。提交前执行 node --check ext/sip-native/assets/book-engine/book-engine.js。
src/index.html: 载入阅读画布与本地脚本。
src/book-engine.css: 宿主页面样式。区分品牌橙和错误红。
src/sip-book-engine.js: 桥接原生阅读器、Foliate 与 PDF.js。标记空白段落。按纸色渲染链接，并支持 `unicode-range` 中英文字体分离与 `size-adjust`/字号偏移排版。

[PROTOCOL]: Update this header on change, then check AGENTS.md
