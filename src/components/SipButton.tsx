/**
 * [INPUT]: SIP_ACCENT 提供品牌橙。depends on nsh primitives (Text, View), Icons (Check, Ico), and SipArt (SipSpinner)
 * [OUTPUT]: exports SipButton enforcing universal 5-state interaction feedback (hover, active press, pointer cursor, 60fps SipSpinner loading lock, and inline done state) with zero layout jitter
 * [POS]: Shared interactive button primitive across Settings, Discover, Reader, and Media panels
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { SIP_ACCENT } from "../utils/tokens";
import { Text, View } from "nsh";
import { Check, Ico } from "./Icons";
import { SipSpinner } from "./SipArt";

export type SipButtonVariant = "primary" | "secondary" | "accent" | "ghost" | "success";
export type SipButtonSize = "xs" | "sm" | "md";

export interface SipButtonProps {
  label: string | (() => string);
  onPress: () => unknown;
  variant?: SipButtonVariant | (() => SipButtonVariant);
  size?: SipButtonSize;
  icon?: string;
  loading?: () => boolean;
  loadingLabel?: string;
  done?: () => boolean;
  doneLabel?: string;
  disabled?: () => boolean;
  testID?: string;
}

const SIZE_CLASS: Record<SipButtonSize, { box: string; text: string; ico: number }> = {
  xs: { box: "rounded-lg px-2.5 py-1 gap-1.5", text: "text-[11px]", ico: 11 },
  sm: { box: "rounded-lg px-3 py-1.5 gap-1.5", text: "text-[12px]", ico: 12 },
  md: { box: "rounded-xl px-3.5 py-2 gap-1.5", text: "text-[12px]", ico: 13 },
};

function variantClasses(v: SipButtonVariant, inactive: boolean): {
  box: string;
  text: string;
  ico: string;
  spinnerColor: string;
  spinnerTrack: string;
} {
  const interactive = inactive ? "opacity-75" : "active:opacity-70";
  switch (v) {
    case "primary":
      return {
        box: `border border-transparent bg-[#181715] dark:bg-[#F5F4F0] ${inactive ? "" : "hover:bg-[#2F2D2A] dark:hover:bg-[#E4E2DC]"} ${interactive}`,
        text: "font-medium text-white dark:text-[#181715]",
        ico: "text-white dark:text-[#181715]",
        spinnerColor: "#FFFFFF",
        spinnerTrack: "rgba(255,255,255,0.28)",
      };
    case "accent":
      return {
        box: `border border-[#E96F1A]/28 bg-[#E96F1A]/10 dark:bg-[#FFA45C]/15 ${inactive ? "" : "hover:bg-[#E96F1A]/16"} ${interactive}`,
        text: "font-medium text-[#AF490C] dark:text-[#FFA45C]",
        ico: SIP_ACCENT.icon,
        spinnerColor: SIP_ACCENT.mark,
        spinnerTrack: "rgba(233,111,26,0.2)",
      };
    case "success":
      return {
        box: `border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 ${interactive}`,
        text: "font-medium text-emerald-700 dark:text-emerald-300",
        ico: "text-emerald-600 dark:text-emerald-400",
        spinnerColor: "#059669",
        spinnerTrack: "rgba(5,150,105,0.2)",
      };
    case "ghost":
      return {
        box: `border border-transparent ${inactive ? "" : "hover:bg-[#F2F1ED] dark:hover:bg-[#232220]"} ${interactive}`,
        text: "font-medium text-[#4A4741] dark:text-[#C5C0B6]",
        ico: "text-[#6B6761] dark:text-[#9C978E]",
        spinnerColor: "#6B6761",
        spinnerTrack: "rgba(107,103,97,0.2)",
      };
    case "secondary":
    default:
      return {
        box: `border border-[#DCD8CE] dark:border-[#33312C] bg-white dark:bg-[#1C1B18] ${inactive ? "" : "hover:bg-[#F5F4F0] dark:hover:bg-[#252420] hover:border-[#CBC6BA]"} ${interactive}`,
        text: "font-medium text-[#3F3C37] dark:text-[#D5D1C9]",
        ico: "text-[#5C5952] dark:text-[#B5B0A6]",
        spinnerColor: "#5C5952",
        spinnerTrack: "rgba(92,89,82,0.22)",
      };
  }
}

export function SipButton(props: SipButtonProps) {
  const sz = SIZE_CLASS[props.size ?? "sm"];
  const isLoading = () => Boolean(props.loading?.());
  const isDone = () => !isLoading() && Boolean(props.done?.());
  const isDisabled = () => isLoading() || Boolean(props.disabled?.());
  const resolvedVariant = (): SipButtonVariant => {
    if (isDone()) return "success";
    return typeof props.variant === "function" ? props.variant() : (props.variant ?? "secondary");
  };
  const resolvedLabel = () => {
    if (isLoading() && props.loadingLabel) return props.loadingLabel;
    if (isDone() && props.doneLabel) return props.doneLabel;
    return typeof props.label === "function" ? props.label() : props.label;
  };
  const styleSet = () => variantClasses(resolvedVariant(), isDisabled());

  return (
    <View
      testID={props.testID}
      role="button"
      onPress={() => {
        if (isDisabled()) return;
        void props.onPress();
      }}
      class={`flex-row items-center justify-center ${sz.box} ${styleSet().box}`}
      style={{
        flexShrink: 0,
        cursor: isDisabled() ? "not-allowed" : "pointer",
      }}
    >
      <If
        when={isLoading()}
        else={
          <If
            when={isDone()}
            else={
              <If when={Boolean(props.icon)}>
                <Ico icon={props.icon!} size={sz.ico} class={styleSet().ico} />
              </If>
            }
          >
            <Ico icon={Check} size={sz.ico} class={styleSet().ico} />
          </If>
        }
      >
        <SipSpinner
          size={sz.ico + 1}
          color={styleSet().spinnerColor}
          trackColor={styleSet().spinnerTrack}
        />
      </If>
      <Text class={`${sz.text} ${styleSet().text}`}>{resolvedLabel()}</Text>
    </View>
  );
}
