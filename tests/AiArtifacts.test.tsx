/**
 * [INPUT]: depends on expect, test from "nsh/test", aiArtifacts from ../src/utils/aiArtifacts, SIP_THEMES from ../src/utils/tokens
 * [OUTPUT]: verifies mindmap Markdown outline parsing (headings + bullets + podcast timestamps), streaming/closed AI Artifact fence splitting, HTML vs plain code snippet disambiguation, and self-contained offline canvas HTML generation
 * [POS]: Automated regression suite for Sip built-in AI Artifacts engine (mindmap / svg / html)
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, test } from "nsh/test";
import {
  buildArtifactCanvasHtml,
  buildMindMapPrompt,
  buildVisualArtifactPrompt,
  parseMindMapMarkdown,
  splitAiArtifactSegments,
} from "../src/utils/aiArtifacts";
import {
  detectVideoIntent,
  serializeVideoArtifactBlock,
  shouldSuggestVideoForAnswer,
} from "../src/utils/videoArtifacts";
import { SIP_THEMES } from "../src/utils/tokens";

test("parseMindMapMarkdown 解析层级标题、无序列表与播客时间戳", () => {
  const md = [
    "# 深度工作方法论",
    "## 核心原则",
    "### 减少浅层切换 [04:15]",
    "- 每次切换损耗 20 分钟注意力",
    "## 实践工具",
    "### 时间块规划 [[18:30]](sip-cue://1110)",
  ].join("\n");

  const parsed = parseMindMapMarkdown(md);
  expect(parsed.root.text).toBe("深度工作方法论");
  expect(parsed.branchCount).toBe(2);
  expect(parsed.nodeCount).toBe(6);
  expect(parsed.root.children[0].children[0].timeLabel).toBe("04:15");
  expect(parsed.root.children[0].children[0].timeSec).toBe(255);
  expect(parsed.root.children[1].children[0].timeLabel).toBe("18:30");
  expect(parsed.root.children[1].children[0].timeSec).toBe(1110);
});

test("splitAiArtifactSegments 区分 mindmap / artifact 与普通代码片段，并平滑处理流式未闭合代码块", () => {
  const full = [
    "先看核心结构：",
    "```mindmap",
    "# AI 读书工作流",
    "## 输入",
    "### RSS 与播客",
    "## 输出",
    "### 思维导图与卡片",
    "```",
    "普通代码保持原样：",
    "```html",
    "<div>hello</div>",
    "```",
    "```artifact",
    "<style>.card{padding:12px}</style><div class='card'><h1>交互对比</h1></div>",
    "```",
  ].join("\n");

  const segs = splitAiArtifactSegments(full, false);
  const artifacts = segs.filter((s) => s.kind === "artifact");
  expect(artifacts.length).toBe(2);
  if (artifacts[0].kind === "artifact") {
    expect(artifacts[0].artifact.kind).toBe("mindmap");
    expect(artifacts[0].artifact.title).toBe("AI 读书工作流");
    expect(artifacts[0].artifact.streaming).toBe(false);
  }
  if (artifacts[1].kind === "artifact") {
    expect(artifacts[1].artifact.kind).toBe("html");
    expect(artifacts[1].artifact.title).toBe("交互对比");
  }

  // Unclosed streaming mindmap fence should render as streaming artifact card
  const streamingMd = "正在整理：\n```mindmap\n# 流式主题\n## 分支一\n";
  const streamSegs = splitAiArtifactSegments(streamingMd, true);
  const streamArt = streamSegs.find((s) => s.kind === "artifact");
  expect(Boolean(streamArt)).toBe(true);
  if (streamArt && streamArt.kind === "artifact") {
    expect(streamArt.artifact.streaming).toBe(true);
    expect(streamArt.artifact.mindmap?.nodeCount).toBe(2);
  }
});

test("buildArtifactCanvasHtml 与提示词模板生成自包含离线画布", () => {
  expect(buildMindMapPrompt("article")).toContain("```mindmap");
  expect(buildVisualArtifactPrompt("media")).toContain("```artifact");

  const segs = splitAiArtifactSegments("```mindmap\n# 测试导图\n## 一级\n### 二级\n```", false);
  const art = segs.find((s) => s.kind === "artifact");
  expect(Boolean(art)).toBe(true);
  if (art && art.kind === "artifact") {
    const html = buildArtifactCanvasHtml(art.artifact, SIP_THEMES[0].light, false);
    expect(html).toContain("LXGW WenKai");
    expect(html).toContain("exportPng");
    expect(html).toContain("测试导图");
  }
});

test("sip-video 围栏块解析、意图识别与主动推荐芯片判定", () => {
  const md = serializeVideoArtifactBlock({
    id: "vid-test-1",
    title: "注意力机制精讲",
    archetype: "动态机制图解",
    layoutMetaphor: "矩阵光束汇聚",
    mp4Path: "/tmp/video.mp4",
    mp4Url: "file:///tmp/video.mp4",
    posterUrl: "file:///tmp/poster.jpg",
    aspectRatio: "9:16",
    width: 720,
    height: 1280,
    fps: 24,
    durationSec: 42,
    hasAudio: true,
    bilingual: true,
  });

  const segs = splitAiArtifactSegments(md, false);
  const vidArt = segs.find((s) => s.kind === "artifact");
  expect(Boolean(vidArt)).toBe(true);
  if (vidArt && vidArt.kind === "artifact") {
    expect(vidArt.artifact.kind).toBe("video");
    expect(vidArt.artifact.title).toBe("注意力机制精讲");
    expect(vidArt.artifact.video?.mp4Url).toBe("file:///tmp/video.mp4");
    expect(vidArt.artifact.video?.bilingual).toBe(true);
  }

  expect(detectVideoIntent("/视频 把这篇文章做成反转科普").mode).toBe("direct");
  expect(detectVideoIntent("帮我生成一个讲解视频").mode).toBe("direct");
  expect(detectVideoIntent("这篇文章的核心观点是什么？").mode).toBe("none");

  expect(shouldSuggestVideoForAnswer("太短了")).toBe(false);
  expect(
    shouldSuggestVideoForAnswer(
      "## 核心原理拆解\n1. 第一步先建立直觉模型，理解输入如何转化为向量表示。\n2. 第二步通过对比机制找出关键注意力权重，放大重要信息。\n3. 第三步综合全局上下文输出结论，从而在复杂长文中保持精准推理与高信息密度。这套机制不仅解释了模型为何擅长总结，也揭示了它在多模态任务中的本质优势。"
    )
  ).toBe(true);
});
