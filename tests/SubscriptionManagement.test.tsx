/**
 * [INPUT]: SubscriptionManagement.tsx 提供离线全模态订阅宿主。
 * [OUTPUT]: 验证目录与已订阅源分离、探索发现书店式浏览/预览/Readwise榜单/返回、Cmd+K 回车直接搜索、X 书签显隐开关，以及设置页全类型订阅筛选、退订与恢复订阅。
 * [POS]: 订阅管理工作流自动化 UI 回归。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { open, test, expect } from "nsh/test";

test("目录与侧栏订阅分离，探索发现和设置页支持统一管理与恢复", async () => {
  using app = await open("./SubscriptionManagement.tsx", { platform: "macos" });
  await app.setViewport(1180, 820);
  await app.waitFor("text:乔木精选");

  // 1. 侧栏展开「乔木精选」默认只含核心订阅，目录中的「36氪」不在侧栏出现
  await app.press("text:乔木精选");
  await app.waitFor("text:微信公众号");
  expect(app.shows("text:36氪")).toBe(false);
  await app.press("text:探索发现");
  await app.waitFor("text:乔木精选推荐栏目");
  // 验证 Readwise X 高被引榜卡片展示与预览
  await app.waitFor("text:X 高被引创作者（Readwise 热藏榜）");
  await app.waitFor("text:Sahil Bloom");

  // 验证点击「乔木精选推荐栏目」卡片保留在探索发现内部并可返回「精选推荐」
  await app.press("id:discover-qiaomu-col-微信公众号");
  await app.waitFor("id:discover-back-overview-btn");
  await app.waitFor("id:discover-qiaomu-sub-wechat-36kr");
  // 点击精选源卡片打开 PreviewDrawer，不直接跳走
  await app.press("text:36氪");
  await app.waitFor("id:discover-preview-panel");
  await app.waitFor("id:preview-back-btn");
  await app.press("id:preview-back-btn");
  await app.waitFor("id:discover-qiaomu-sub-wechat-36kr");
  await app.press("id:discover-qiaomu-sub-wechat-36kr");
  await app.waitFor("text:已订阅「36氪」");
  await app.press("id:discover-back-overview-btn");
  await app.waitFor("text:乔木精选推荐栏目");

  // 2. 验证 Cmd+K 形态 2：输入关键词进入宽屏发现式搜索画布，回车原地搜不误跳，点击卡片打开文章
  await app.press("id:sidebar-cmd-btn");
  await app.waitFor("id:command-input");
  await app.type("id:command-input", "信息源");
  await app.waitFor("id:cmd-hit-article-art-1");
  await app.keyboard.press("enter");
  expect(app.shows("id:command-input")).toBe(true);
  await app.press("id:cmd-hit-article-art-1");
  await app.waitFor("text:AI 信息源怎么只留高信噪比");

  // 3. 验证设置页「显示 X 书签」开关能立即控制侧栏显隐
  await app.keyboard.press("mod+,");
  await app.press("id:settings-nav-appearance");
  await app.waitFor("id:toggle-show-x-bookmarks");
  expect(app.shows("id:sidebar-x-bookmarks-btn")).toBe(true);
  await app.press("id:toggle-show-x-bookmarks");
  await app.wait(150);
  expect(app.shows("id:sidebar-x-bookmarks-btn")).toBe(false);
  await app.press("id:toggle-show-x-bookmarks");
  await app.waitFor("id:sidebar-x-bookmarks-btn");

  // 4. 打开设置 → 订阅与分组，验证全类型筛选与退订/恢复闭环
  await app.press("id:settings-nav-feeds");
  await app.waitFor("id:sub-filter-qiaomu");
  await app.press("id:sub-filter-qiaomu");
  await app.waitFor("text:36氪");

  // 确认「取消订阅 → 保留目录未订阅」与「恢复订阅」完整工作
  await app.press("id:sub-check-qiaomu:wechat-36kr");
  await app.waitFor("id:sub-batch-unsubscribe");
  await app.press("id:sub-batch-unsubscribe");
  await app.waitFor("text:已取消订阅 1 个精选源");

  await app.press("id:sub-filter-unsubscribed");
  await app.waitFor("id:sub-restore-wechat-36kr");
  await app.press("id:sub-restore-wechat-36kr");
  await app.waitFor("text:已订阅「36氪」");

  // 验证个人 RSS 与音视频节目也在统一清单内
  await app.press("id:sub-filter-rss");
  await app.waitFor("text:Simon Willison");
  await app.press("id:sub-filter-show");
  await app.waitFor("text:Next Token");
  await app.press("id:sub-filter-all");
  await app.waitFor("text:Simon Willison");
  await app.waitFor("text:Next Token");

  // 5. 验证 形态 2 宽屏 Cmd+K：浮层内 PreviewDrawer 预览与返回不丢结果、原地订阅不关窗、> 纯命令模式、智能链接直达
  await app.press("id:sidebar-cmd-btn");
  await app.waitFor("id:command-input");
  await app.type("id:command-input", "karpathy");
  await app.waitFor("text:Andrej Karpathy");
  await app.waitFor("id:cmd-discover-preview-soc-x-karpathy");
  await app.press("id:cmd-discover-preview-soc-x-karpathy");
  await app.waitFor("id:discover-preview-panel");
  await app.waitFor("text:返回搜索结果");
  await app.press("id:preview-back-btn");
  await app.waitFor("id:command-input");
  await app.waitFor("text:Andrej Karpathy");

  await app.waitFor("id:cmd-discover-sub-soc-x-karpathy");
  await app.press("id:cmd-discover-sub-soc-x-karpathy");
  await app.waitFor("text:已订阅");
  expect(app.shows("id:command-input")).toBe(true);

  await app.press("id:command-clear-btn");
  await app.type("id:command-input", ">主题");
  await app.waitFor("text:命令面板");
  await app.waitFor("id:act-theme-frost-amber");
  expect(app.shows("id:cmd-search-discover")).toBe(false);

  await app.press("id:command-clear-btn");
  await app.type("id:command-input", "https://x.com/karpathy/status/123");
  await app.waitFor("id:cmd-link-single");
  await app.waitFor("id:cmd-link-preview");
  await app.waitFor("id:cmd-link-subscribe");
  await app.keyboard.press("escape");
});
