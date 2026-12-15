/**
 * [INPUT]: Popup 在根层显示菜单。SIP_ACCENT 提供品牌橙。depends on nsh primitives (Animated, AnimatedValue, cleanup, effect, signal, Text, View), appStore (escapeDismissTick), Icons, SipPixelFriend
 * [OUTPUT]: exports AiStreamCaret (breathing orange streaming cursor for TextView.streamingCaret), AiChatEmptyIntro (SubCast-style editorial empty Q&A welcome + structured prompt list card), and AiQuickPromptMenu (compact composer-bar prompt picker)
 * [POS]: Shared Q&A visual design layer used by both ArticleReader and MediaCompanionPanel
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Popup, popupAnchor } from "./Popup";
import { SIP_ACCENT } from "../utils/tokens";
import { Animated, AnimatedValue, cleanup, effect, signal, Text, View } from "nsh";
import { SipPixelFriend } from "./SipPixelFriend";
import { escapeDismissTick } from "../store/appStore";
import {
  buildMindMapPrompt,
  buildVisualArtifactPrompt,
} from "../utils/aiArtifacts";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Code2,
  Compass,
  Feather,
  GitBranch,
  Ico,
  Layers,
  MessageSquare,
  Quote,
  Search,
} from "./Icons";

export interface PromptStarter {
  id: string;
  title: string;
  sub: string;
  prompt: string;
  icon: string;
}

export const ARTICLE_PROMPTS: readonly PromptStarter[] = [
  {
    id: "mindmap",
    title: "生成思维导图",
    sub: "梳理全文层级脉络，支持点击放大、折叠与导出高清图",
    prompt: buildMindMapPrompt("article"),
    icon: GitBranch,
  },
  {
    id: "artifact",
    title: "生成交互图解（Artifact）",
    sub: "把核心机制、对比或时间线做成可交互可视化卡片",
    prompt: buildVisualArtifactPrompt("article"),
    icon: Code2,
  },
  {
    id: "core",
    title: "提炼 3 条核心观点",
    sub: "快速抓出全文最值得记住的结论与依据",
    prompt: "请用最凝练的结构，帮我提炼这篇文章最核心的 3 条观点，并附上文中支撑它的关键事实或数据。",
    icon: BookOpen,
  },
  {
    id: "simple",
    title: "用通俗大白话讲透",
    sub: "剥离专业术语，像聊天一样解释底层机制",
    prompt: "请剥离专业术语，用通俗生动的大白话把这篇文章最核心的思想讲给我听，可以举一个生活里的类比。",
    icon: MessageSquare,
  },
  {
    id: "critique",
    title: "拆解底层逻辑与局限",
    sub: "检验作者假设，指出可能忽略的反例与边界",
    prompt: "请帮我批判性地审视这篇文章：它的核心论证成立的前提是什么？有哪些潜在的盲点、反例或适用边界？",
    icon: Layers,
  },
  {
    id: "action",
    title: "给我的行动启发",
    sub: "把文章洞察落成 3 条今天就能试的微行动",
    prompt: "读完这篇文章，对我日常的工作、产品思考或学习方式有什么直接启发？请给出 3 条具体可执行的行动建议。",
    icon: Compass,
  },
  {
    id: "facts",
    title: "梳理关键案例与数据",
    sub: "把文中的人物、时间线与实验数字整理成清单",
    prompt: "请把这篇文章中提到的关键案例、实验对比和重要数据整理成一份清晰易查的清单。",
    icon: Search,
  },
  {
    id: "quotes",
    title: "摘录最值得分享的金句",
    sub: "挑出 5 句适合划线收藏或发社交媒体的表达",
    prompt: "请从这篇文章里挑出 5 句最有洞察力、最值得划线收藏的表达，并各用一句话说明为什么打动人。",
    icon: Quote,
  },
];

export const MEDIA_PROMPTS: readonly PromptStarter[] = [
  {
    id: "mindmap",
    title: "生成思维导图",
    sub: "按议题脉络生成交互导图，带原声时间戳可一键跳转",
    prompt: buildMindMapPrompt("media"),
    icon: GitBranch,
  },
  {
    id: "artifact",
    title: "生成交互图解（Artifact）",
    sub: "将节目框架、分歧对比或案例做成交互式可视化卡片",
    prompt: buildVisualArtifactPrompt("media"),
    icon: Code2,
  },
  {
    id: "core",
    title: "总结核心观点与金句",
    sub: "梳理嘉宾最关键的判断、论据与原话亮点",
    prompt: "请结合整期完整逐字稿，帮我总结本期最核心的 3-5 个观点，并附上嘉宾最具洞察力的原话表达。",
    icon: BookOpen,
  },
  {
    id: "simple",
    title: "用通俗话讲清这期在聊什么",
    sub: "3 分钟读懂整期背景、分歧与最终结论",
    prompt: "请用通俗清晰的话，帮我快速讲清楚这期节目在讨论什么问题、嘉宾有哪些核心分歧，以及最后的结论是什么。",
    icon: MessageSquare,
  },
  {
    id: "cases",
    title: "梳理关键案例与数据细节",
    sub: "提取节目里提到的公司、工具、实验和数字",
    prompt: "请把这期节目里提到的具体案例、产品、人物故事与关键数据逐条整理出来，方便我后续查阅。",
    icon: Layers,
  },
  {
    id: "action",
    title: "听完最值得带走的启发",
    sub: "把这场对谈转化成能落地的方法论与行动点",
    prompt: "听完这期节目，有哪些反常识的认知升级或可以直接落地的行动建议？请帮我提炼成清晰要点。",
    icon: Compass,
  },
  {
    id: "timeline",
    title: "按话题梳理时间线",
    sub: "标出每个精彩话题的大致讨论顺序与重点",
    prompt: "请按时间顺序梳理这期节目的主要话题段落，方便我直接定位回听最感兴趣的部分。",
    icon: Search,
  },
];

/**
 * Breathing orange inline streaming caret for NSH TextView `streamingCaret`.
 */
export function AiStreamCaret() {
  const pulse = new AnimatedValue(0);
  const anim = Animated.loop(
    Animated.keyframes(pulse, {
      keyframes: [0, 1],
      duration: 900,
      iterations: 1,
    })
  );
  void anim.start();
  cleanup(() => anim.stop());

  const opacity = pulse.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0.25, 1, 0.25],
  });

  return (
    <View
      style={{
        width: 6,
        height: 15,
        borderRadius: 2,
        backgroundColor: SIP_ACCENT.mark,
        opacity,
        marginLeft: 3,
      }}
    />
  );
}

/**
 * Minimal, airy ChatGPT / Qiaomu-agent style empty Q&A state:
 * compact centered octopus + short title + 4 clean single-line suggestion pills.
 */
export function AiChatEmptyIntro(props: {
  kind: "article" | "media";
  disabled?: () => boolean;
  waitNote?: () => string | null;
  onSelect: (prompt: string) => void;
}) {
  const starters = (props.kind === "article" ? ARTICLE_PROMPTS : MEDIA_PROMPTS).slice(0, 4);
  const title = props.kind === "article" ? "问问这篇文章" : "问问这期节目";
  const desc =
    props.kind === "article"
      ? "围绕全文直接发问，或点下方快速开始"
      : "结合逐字稿直接发问，或点下方快速开始";

  return (
    <View class="w-full py-10 px-3 items-center gap-5">
      {/* Calm Centered Intro Header */}
      <View class="items-center gap-2">
        <SipPixelFriend kind="chat" compact />
        <Text class="text-[15px] font-semibold tracking-tight text-foreground">
          {title}
        </Text>
        <Text class="text-[12px] text-muted-foreground text-center">{desc}</Text>
      </View>

      <If when={Boolean(props.waitNote?.())}>
        <View class="rounded-xl bg-secondary border border-border px-3 py-2 w-full">
          <Text class="text-[11.5px] text-muted-foreground text-center">{props.waitNote?.()}</Text>
        </View>
      </If>

      {/* Clean Single-Line Suggestion Pills (Zero Multi-Line List Bloat) */}
      <View class="flex-row flex-wrap items-center justify-center gap-2 max-w-[360px]">
        <Each of={[...starters]}>
          {(item) => {
            const isDisabled = () => Boolean(props.disabled?.());
            return (
              <View
                onPress={() => {
                  if (!isDisabled()) props.onSelect(item().prompt);
                }}
                role="button"
                style={{ cursor: isDisabled() ? "default" : "pointer", opacity: isDisabled() ? 0.5 : 1 }}
                class="flex-row items-center gap-1.5 rounded-full border border-border bg-card hover:bg-accent px-3 py-1.5 active:opacity-75"
              >
                <Ico icon={item().icon} size={12} class={SIP_ACCENT.icon} />
                <Text class="text-[12px] text-foreground">{item().title}</Text>
              </View>
            );
          }}
        </Each>
      </View>

      {/* Quiet One-Line Hint */}
      <Text class="text-[11px] text-muted-foreground/80">
        点输入框左下角 + 切换画图或更多提示词 · ↵ 发送
      </Text>
    </View>
  );
}

/**
 * Compact Quick-Prompt Menu tucked quietly in the Composer bar once chat has started.
 */
export function AiQuickPromptMenu(props: {
  kind: "article" | "media";
  disabled?: () => boolean;
  onSelect: (prompt: string) => void;
}) {
  const openAnchor = popupAnchor();
  const open = signal(false);
  let lastEsc = escapeDismissTick();

  effect(() => {
    const t = escapeDismissTick();
    if (t !== lastEsc) {
      lastEsc = t;
      open.set(false);
    }
  });

  const list = props.kind === "article" ? ARTICLE_PROMPTS : MEDIA_PROMPTS;

  return (
    <View class="relative">
      <View ref={openAnchor.ref}
        onPress={() => {
          if (!props.disabled?.()) open.update((v) => !v);
        }}
        role="button"
        style={{ cursor: props.disabled?.() ? "default" : "pointer" }}
        class={
          open()
            ? "flex-row items-center gap-1 rounded-lg border border-border bg-card px-2 py-1"
            : "flex-row items-center gap-1 rounded-lg border border-transparent hover:bg-accent px-2 py-1 active:opacity-75"
        }
      >
        <Ico icon={Feather} size={11} class="text-muted-foreground" />
        <Text class="text-[11px] text-muted-foreground">提问模板</Text>
      </View>

      <If when={open()}>
        <Popup anchor={openAnchor} close={()=>open.set(false)} above>
          <View
            class="rounded-xl border border-border bg-card overflow-hidden shadow-xl"
            style={{ width: 248 }}
          >
            <Each of={[...list]}>
              {(item, idx) => (
                <View
                  onPress={() => {
                    open.set(false);
                    props.onSelect(item().prompt);
                  }}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class={
                    idx() > 0
                      ? "flex-row items-center gap-2.5 px-3 py-2 border-t border-[#F2F0EC] dark:border-[#262522] hover:bg-accent active:opacity-75"
                      : "flex-row items-center gap-2.5 px-3 py-2 hover:bg-accent active:opacity-75"
                  }
                >
                  <Ico icon={item().icon} size={12} class={SIP_ACCENT.icon} />
                  <Text class="flex-1 min-w-0 line-clamp-1 text-[12px] text-foreground">
                    {item().title}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </Popup>
      </If>
    </View>
  );
}
