/**
 * [INPUT]: SocialStats.tsx 提供离线隔离窗口与合成数据。
 * [OUTPUT]: 验证动态订阅与开关、人物搜索、公众号/RSS 预览单篇直读与返回、跨模态学习统计工作台与热力图当日回放。
 * [POS]: 针对动态订阅、单期预览与学习统计三大特性的端到端无头回归测试。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";
import { inferSocialAuthPlatform } from "../src/utils/socialMeta";

test("动态三栏精读、长引用折叠、卡片流切换、人物搜索订阅与设置开关", async () => {
  using app = await open("./SocialStats.tsx", { locale: "zh-CN" });
  await app.setViewport(1380, 860);

  // 1. 侧栏显示精简「动态」，展开后进入「全部动态」默认复用三栏精读工作台（含朗读/Aa/折叠引用）
  await app.waitFor("id:sidebar-social-branch");
  await app.press("id:sidebar-social-branch");
  await app.waitFor("id:sidebar-social-all");
  await app.press("id:sidebar-social-all");
  await app.waitFor("id:article-social-masthead");
  await app.waitFor("text:熟悉加意外等于惊喜，把短想法沉淀进自己的知识库。");
  await app.waitFor("text:朗读");
  await app.waitFor("text:Aa");
  await app.waitFor("id:social-quote-card");
  await app.waitFor("id:social-quote-toggle");
  await app.press("id:social-quote-toggle");
  await app.waitFor("text:收起引用");
  await app.press("id:social-quote-toggle");
  await app.waitFor("text:引用译文");
  await app.wait(250);

  // 1a. 点击动态配图打开全屏图片灯箱：支持 ← / → 快捷键翻页、Esc 与点击空白遮罩关闭
  await app.waitFor("id:social-image-item >> nth=0");
  await app.press("id:social-image-item >> nth=0");
  await app.waitFor("id:media-lightbox-image");
  await app.waitFor("text:图片预览 · 1 / 2");
  await app.keyboard.press("right");
  await app.waitFor("text:图片预览 · 2 / 2");
  await app.keyboard.press("left");
  await app.waitFor("text:图片预览 · 1 / 2");
  await app.press("id:media-lightbox-backdrop");
  await app.wait(200);
  expect(app.shows("id:media-lightbox-image")).toBe(false);
  await app.press("id:social-image-item >> nth=0");
  await app.waitFor("id:media-lightbox-image");
  await app.keyboard.press("escape");
  await app.wait(200);
  expect(app.shows("id:media-lightbox-image")).toBe(false);

  // 1b. 英文 X 动态自动逐行双语对照、Aa 双语样式（遮罩点击显现）、T 快捷键、行内视频/全屏、外链抓全文阅读与重译按钮
  await app.press("text:OpenAI just released a new reasoning model with native tool execution.");
  await app.waitFor("id:article-bilingual-bar");
  await app.waitFor("id:bilingual-article-body");
  await app.waitFor("text:OpenAI 刚刚发布了支持原生工具调用的新推理模型。");
  await app.waitFor("id:social-video-play-btn");
  await app.waitFor("id:social-video-expand-btn");
  await app.press("id:social-video-expand-btn");
  await app.waitFor("id:media-lightbox-video");
  await app.press("id:media-lightbox-close");
  await app.wait(200);
  expect(app.shows("id:media-lightbox-video")).toBe(false);
  await app.waitFor("id:social-link-reader-btn");
  await app.press("id:bilingual-mode-orig");
  await app.waitFor("id:bilingual-mode-bilingual");
  await app.press("id:bilingual-mode-bilingual");
  await app.waitFor("text:OpenAI 刚刚发布了支持原生工具调用的新推理模型。");
  await app.press("text:Aa");
  await app.waitFor("id:aa-bilingual-style-blur");
  await app.press("id:aa-bilingual-style-blur");
  await app.keyboard.press("escape");
  await app.waitFor("id:bilingual-blur-reveal >> nth=0");
  await app.press("id:bilingual-blur-reveal >> nth=0");
  await app.waitFor("text:OpenAI 刚刚发布了支持原生工具调用的新推理模型。");
  await app.press("text:Aa");
  await app.waitFor("id:aa-bilingual-style-subtle");
  await app.press("id:aa-bilingual-style-subtle");
  await app.keyboard.press("escape");
  await app.press("id:bilingual-retranslate-btn");
  await app.waitFor("text:OpenAI 刚刚发布了支持原生工具调用的新推理模型。");
  await app.press("id:social-link-reader-btn");
  await app.waitFor("text:这是在线抓取的外链正文全文字段。");

  // 2. 支持一键切到「卡片速览」并切回三栏，以及进入发现页按即刻/人名搜博主
  await app.press("id:social-view-cards-btn");
  await app.waitFor("id:social-stream-view");
  await app.press("id:social-add-btn");
  await app.waitFor("id:discover-social-tab");
  await app.waitFor("text:雷军");
  await app.press("text:即刻 >> nth=0");
  await app.waitFor("text:瓦恁");
  await app.press("text:全部平台");
  await app.type("id:social-person-search-input", "雷军");
  await app.keyboard.press("enter");
  await app.waitFor("text:uid:1749127163");

  // 3. 在设置 → 阅读与字幕关闭「动态」开关，侧栏与发现页入口同步隐藏，再开启后恢复
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-nav-reading");
  await app.press("id:settings-nav-reading");
  await app.waitFor("id:toggle-show-social");
  await app.press("id:toggle-show-social");
  await app.wait(250);
  expect(app.shows("id:sidebar-social-branch")).toBe(false);
  await app.press("id:toggle-show-social");
  await app.waitFor("id:sidebar-social-branch");
});

test("公众号与 RSS 预览列表支持点击进入单篇正文阅读，并可返回发现预览", async () => {
  using app = await open("./SocialStats.tsx", { locale: "zh-CN" });
  await app.setViewport(1380, 860);

  await app.waitFor("text:探索发现");
  await app.press("text:探索发现");
  await app.waitFor("id:discover-tab-wechat");
  await app.press("id:discover-tab-wechat");
  await app.waitFor("text:向阳乔木推荐看");
  await app.press("text:向阳乔木推荐看");
  await app.waitFor("id:discover-preview-panel");
  await app.waitFor("id:preview-rss-item-prev-1");

  // 点击单篇预览直接进入正文阅读，并显示顶部预览返回与订阅条
  await app.press("id:preview-rss-item-prev-1");
  await app.waitFor("id:article-preview-banner");
  await app.waitFor("text:实测跨模态阅读工作流：从播客到书房沉淀");
  await app.press("text:← 返回探索发现");
  await app.waitFor("id:discover-preview-panel");
});

test("跨模态学习统计工作台整合全媒介指标、生物钟、成长双标签与点击热力图回放", async () => {
  using app = await open("./SocialStats.tsx", { locale: "zh-CN" });
  await app.setViewport(1380, 860);

  await app.waitFor("id:sidebar-stats-btn");
  await app.press("id:sidebar-stats-btn");
  await app.waitFor("id:stats-view");
  await app.waitFor("text:知识食谱 · 多模态配比");
  await app.waitFor("text:你把时间给了谁");
  await app.waitFor("text:Lex Fridman Podcast");
  await app.waitFor("text:思考，快与慢");
  await app.waitFor("text:你的学习生物钟");
  await app.waitFor("text:夜航者");
  await app.waitFor("text:一年的学习足迹");
  await app.waitFor("text:AI 跨模态学习画像");

  // 切换词汇记忆力标签与时间区间
  await app.press("text:词汇记忆力");
  await app.waitFor("text:近 30 天记住率");
  await app.waitFor("text:91%");
  await app.press("id:stats-range-year");
  await app.waitFor("text:近一年");
});

test("X 免登录预览支持一键登录入口与跳转设置，设置页精简展示小号优先、API 获取链接与熔断重置", async () => {
  using app = await open("./SocialStats.tsx", { locale: "zh-CN" });
  await app.setViewport(1380, 860);

  // 1. 预览 X 账号时显示免登录热门快照提示条、一键登录小号按钮与 API/设置入口
  await app.waitFor("text:探索发现");
  await app.press("text:探索发现");
  await app.waitFor("id:discover-tab-social");
  await app.press("id:discover-tab-social");
  await app.waitFor("text:向阳乔木");
  await app.press("text:向阳乔木");
  await app.waitFor("id:discover-preview-panel");
  await app.waitFor("id:preview-social-notice");
  await app.waitFor("text:免登录热门快照");
  await app.waitFor("id:preview-social-login-btn");

  // 2. 点击「API / 设置」直达设置 → 订阅与分组，校验小号登录优先、TwitterAPI.io 链接、熔断重置与高级折叠
  await app.press("id:preview-social-config-btn");
  await app.waitFor("id:social-x-cookie-box");
  await app.waitFor("text:方式一：登录 X 小号（免费 · 推荐）");
  await app.waitFor("text:已登录 abcd••••9876");
  await app.waitFor("id:social-twitterapi-link");
  await app.waitFor("id:social-x-circuit-banner");
  await app.press("id:social-x-circuit-reset");
  await app.wait(250);
  expect(app.shows("id:social-x-circuit-banner")).toBe(false);

  // 3. 高级选项默认收起，展开后显示手动粘贴 Cookie 与 RSSHub
  expect(app.shows("id:social-x-auth-input")).toBe(false);
  await app.press("id:social-advanced-toggle");
  await app.waitFor("id:social-x-auth-input");
});

test("inferSocialAuthPlatform 准确识别即刻/微博/X 鉴权与读取失败信号", () => {
  expect(inferSocialAuthPlatform("无法读取该即刻主页（m.okjike.com 返回 HTTP 404）")).toBe("jike");
  expect(inferSocialAuthPlatform("微博暂未返回用户数据（可能需要填写微博 Cookie）")).toBe("weibo");
  expect(inferSocialAuthPlatform("未能从 X 拉取书签（可能登录态已过期）")).toBe("x");
  expect(inferSocialAuthPlatform("404 Not Found", "https://web.okjike.com/u/123")).toBe("jike");
  expect(inferSocialAuthPlatform("RSS 解析超时", "https://example.com/feed.xml")).toBeNull();
});
