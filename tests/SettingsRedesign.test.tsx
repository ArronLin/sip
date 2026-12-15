/**
 * [INPUT]: depends on expect, open, test from "nsh/test"
 * [OUTPUT]: verifies collapsible searchable AgentModelSelector, searchable ScenarioPicker, and left-rail instant Settings Search navigation
 * [POS]: Regression suite for redesigned Sip Settings architecture & large model catalog UX
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";

test("大量模型默认折叠并支持关键词搜索选型、场景路由搜索与全局设置搜索跳转", async () => {
  using app = await open("./SettingsRedesign.tsx", { locale: "zh-CN" });
  await app.setViewport(1380, 860);

  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-nav-ai");

  // 1. 小体量 Agent（Claude Code 3 个模型）直接行内展示，无需折叠
  await app.waitFor("text:Claude Code");
  await app.waitFor("text:sonnet");
  expect(app.shows("id:agent-models-toggle-cli-claude")).toBe(false);

  // 2. 大体量 Agent（OpenCode 30 个模型）默认折叠，绝不平铺刷屏
  await app.waitFor("text:OpenCode");
  await app.waitFor("id:agent-models-toggle-cli-opencode");
  expect(app.shows("text:选择模型 (30)")).toBe(true);
  expect(app.shows("text:glm-5.1-high")).toBe(false);

  // 3. 展开 OpenCode 模型抽屉并搜索 "glm 5.1"，选中 glm-5.1-high 后自动收起并更新当前档位
  await app.press("id:agent-models-toggle-cli-opencode");
  await app.waitFor("id:agent-model-search-cli-opencode");
  await app.type("id:agent-model-search-cli-opencode", "glm 5.1");
  await app.waitFor("text:glm-5.1-high");
  expect(app.shows("text:deepseek-v4-pro-0813-max")).toBe(false);
  expect(app.shows("text:claude-sonnet-4-5")).toBe(false);
  await app.press("text:glm-5.1-high");
  await app.waitFor("id:agent-model-clear-cli-opencode");
  expect(app.shows("id:agent-model-search-cli-opencode")).toBe(false);

  // 清除选中档位恢复 Agent 自带默认
  await app.press("id:agent-model-clear-cli-opencode");
  await app.waitFor("text:Agent 自带默认");

  // 4. 按场景分配模型：将全局默认切到 OpenCode 后，打开模型选择器应带搜索框并可过滤
  await app.press("id:settings-tab-scenarios");
  await app.waitFor("id:scenario-provider-default");
  await app.press("id:scenario-provider-default");
  await app.waitFor("text:OpenCode");
  await app.press("text:OpenCode");
  await app.waitFor("id:scenario-model-default");
  await app.press("id:scenario-model-default");
  await app.waitFor("id:scenario-model-search-default");
  await app.type("id:scenario-model-search-default", "glm-5.1-high");
  await app.waitFor("text:1/31");
  await app.waitFor("id:scenario-model-opt-default-0");
  await app.press("id:scenario-model-opt-default-0");
  await app.waitFor("text:已更新「全局默认」模型配置");

  // 4b. 验证新增「知识卡片生成」与「双语对照与划词翻译」场景路由可独立分配本机 CLI Agent
  await app.waitFor("id:scenario-provider-cards");
  await app.waitFor("id:scenario-provider-bilingual");
  await app.press("id:scenario-provider-cards");
  await app.waitFor("text:Claude Code");
  await app.press("text:Claude Code");
  await app.waitFor("text:已更新「知识卡片生成」模型配置");

  // 5. 左栏设置搜索：搜 Anki -> 外部连接；搜 海报 -> 阅读、双语与输出；搜 微信读书 -> 书库与同步(微信读书)；搜 朗读 -> 语音与朗读(TTS)
  await app.type("id:settings-search-input", "Anki");
  await app.waitFor("id:settings-search-hit-0");
  await app.press("id:settings-search-hit-0");
  await app.waitFor("text:同步生词到 Anki");

  await app.type("id:settings-search-input", "海报");
  await app.waitFor("id:settings-search-hit-0");
  await app.press("id:settings-search-hit-0");
  await app.waitFor("text:金句海报与卡片导出");

  await app.type("id:settings-search-input", "微信读书");
  await app.waitFor("id:settings-search-hit-0");
  await app.press("id:settings-search-hit-0");
  await app.waitFor("id:weread-options");

  await app.type("id:settings-search-input", "朗读");
  await app.waitFor("id:settings-search-hit-0");
  await app.press("id:settings-search-hit-0");
  await app.waitFor("text:朗读引擎");
});
