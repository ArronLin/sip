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
  BookOpen,
  ChevronDown,
  ChevronRight,
  Compass,
  Feather,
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

const ARTICLE_PROMPTS: readonly PromptStarter[] = [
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

const MEDIA_PROMPTS: readonly PromptStarter[] = [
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
 * SubCast-inspired Editorial Empty Q&A Welcome & Unified Prompt List Card.
 * Replaces cluttered top pill tags with a calm, scannable, magazine-grade starter sheet.
 */
export function AiChatEmptyIntro(props: {
  kind: "article" | "media";
  disabled?: () => boolean;
  waitNote?: () => string | null;
  onSelect: (prompt: string) => void;
}) {
  const showAll = signal(false);
  const all = props.kind === "article" ? ARTICLE_PROMPTS : MEDIA_PROMPTS;
  const visible = () => (showAll() ? all : all.slice(0, 4));
  const title = props.kind === "article" ? "问问这篇文章" : "问问这期节目";
  const desc =
    props.kind === "article"
      ? "依据全文实时流式回答，可随时追问细节、反例与行动启发。"
      : "依据完整逐字稿实时流式回答，可随时追问观点与原话细节。";

  return (
    <View class="w-full py-4 px-1 gap-4">
      {/* Editorial Intro Header */}
      <View class="flex-row items-center gap-3 px-1">
        <SipPixelFriend kind="chat" compact />
        <View class="flex-1 min-w-0 gap-0.5">
          <Text class="text-[14.5px] font-semibold tracking-tight text-[#181715] dark:text-[#F5F4F0]">
            {title}
          </Text>
          <Text class="text-[11.5px] leading-[17px] text-[#8E8A84]">{desc}</Text>
        </View>
      </View>

      <If when={Boolean(props.waitNote?.())}>
        <View class="rounded-xl bg-[#FAF9F7] dark:bg-[#1E1D1A] border border-[#ECEAE5] dark:border-[#2B2926] px-3 py-2">
          <Text class="text-[11.5px] text-[#75716B] dark:text-[#9E9A93]">{props.waitNote?.()}</Text>
        </View>
      </If>

      {/* Unified Bordered Prompt List Card (Hairline Dividers, Zero Floating Pill Clutter) */}
      <View class="rounded-2xl border border-[#E7E4DD] dark:border-[#2A2825] bg-white dark:bg-[#1A1917] overflow-hidden shadow-xs">
        <Each of={visible()}>
          {(item, idx) => {
            const isDisabled = () => Boolean(props.disabled?.());
            return (
              <View
                onPress={() => {
                  if (!isDisabled()) props.onSelect(item().prompt);
                }}
                role="button"
                style={{ cursor: isDisabled() ? "default" : "pointer" }}
                class={
                  idx() > 0
                    ? isDisabled()
                      ? "flex-row items-center gap-3 px-3.5 py-3 border-t border-[#F0EEE9] dark:border-[#242320] opacity-50"
                      : "flex-row items-center gap-3 px-3.5 py-3 border-t border-[#F0EEE9] dark:border-[#242320] hover:bg-[#FAF9F6] dark:hover:bg-[#22211E] active:opacity-75"
                    : isDisabled()
                      ? "flex-row items-center gap-3 px-3.5 py-3 opacity-50"
                      : "flex-row items-center gap-3 px-3.5 py-3 hover:bg-[#FAF9F6] dark:hover:bg-[#22211E] active:opacity-75"
                }
              >
                <View
                  class="w-7 h-7 rounded-lg bg-[#FAF9F7] dark:bg-[#242320] border border-[#EFECE6] dark:border-[#302E2A] items-center justify-center"
                  style={{ flexShrink: 0 }}
                >
                  <Ico icon={item().icon} size={13} class={SIP_ACCENT.icon} />
                </View>
                <View class="flex-1 min-w-0 gap-0.5">
                  <Text class="text-[12.5px] font-medium text-[#181715] dark:text-[#F5F4F0]">
                    {item().title}
                  </Text>
                  <Text class="line-clamp-1 text-[11px] text-[#8E8A84]">{item().sub}</Text>
                </View>
                <Ico
                  icon={ChevronRight}
                  size={13}
                  class="text-[#C8C4BC] dark:text-[#4E4C47]"
                />
              </View>
            );
          }}
        </Each>
      </View>

      {/* Subtle Expand More Footer */}
      <If when={all.length > 4}>
        <View class="flex-row items-center justify-end px-1">
          <View
            onPress={() => showAll.update((v) => !v)}
            role="button"
            style={{ cursor: "pointer" }}
            class="flex-row items-center gap-1 rounded-md px-2 py-1 hover:bg-[#EFECE6] dark:hover:bg-[#22211E] active:opacity-75"
          >
            <Text class="text-[11px] text-[#75716B] dark:text-[#96928B]">
              {showAll() ? "收起" : `更多 ${all.length - 4} 个提问`}
            </Text>
            <Ico icon={ChevronDown} size={11} class="text-[#8E8A84]" />
          </View>
        </View>
      </If>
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
            ? "flex-row items-center gap-1 rounded-lg border border-[#DCD8CE] dark:border-[#35332F] bg-white dark:bg-[#232220] px-2 py-1"
            : "flex-row items-center gap-1 rounded-lg border border-transparent hover:bg-[#ECEAE5] dark:hover:bg-[#22211E] px-2 py-1 active:opacity-75"
        }
      >
        <Ico icon={Feather} size={11} class="text-[#75716B] dark:text-[#96928B]" />
        <Text class="text-[11px] text-[#6E6B65] dark:text-[#A5A098]">提问模板</Text>
      </View>

      <If when={open()}>
        <Popup anchor={openAnchor} close={()=>open.set(false)} above>
          <View
            class="rounded-xl border border-[#E2DFD7] dark:border-[#2E2C28] bg-white dark:bg-[#1C1B18] overflow-hidden shadow-xl"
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
                      ? "flex-row items-center gap-2.5 px-3 py-2 border-t border-[#F2F0EC] dark:border-[#262522] hover:bg-[#FAF9F6] dark:hover:bg-[#242320] active:opacity-75"
                      : "flex-row items-center gap-2.5 px-3 py-2 hover:bg-[#FAF9F6] dark:hover:bg-[#242320] active:opacity-75"
                  }
                >
                  <Ico icon={item().icon} size={12} class={SIP_ACCENT.icon} />
                  <Text class="flex-1 min-w-0 line-clamp-1 text-[12px] text-[#181715] dark:text-[#F0EDE6]">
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
