/**
 * [INPUT]: SIP_ACCENT 提供品牌橙。depends on nsh primitives (Text, View), Icons (Check, Ico), SipArt (SipSpinner), and SipTooltip
 * [OUTPUT]: exports SipButton enforcing universal 5-state interaction feedback (hover, active press, pointer cursor, 60fps SipSpinner loading lock, danger variant, inline done state, and optional custom SipTooltip) with zero layout jitter
 * [POS]: Shared interactive button primitive across Settings, Discover, Reader, and Media panels
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { activeThemePalette, SIP_ACCENT } from "../utils/tokens";
import { colorScheme, Text, View } from "nsh";
import { Check, Ico } from "./Icons";
import { SipSpinner } from "./SipArt";
import { SipTooltip, type SipTooltipProps } from "./SipTooltip";

export type SipButtonVariant = "primary" | "secondary" | "accent" | "ghost" | "success" | "danger";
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
  tooltip?: string | (() => string);
  tooltipShortcut?: string;
  tooltipPlacement?: SipTooltipProps["placement"];
  accessibilityLabel?: string | (() => string);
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
  const pal = activeThemePalette(colorScheme());
  switch (v) {
    case "primary":
      return {
        box: `border border-transparent bg-primary ${inactive ? "" : "hover:opacity-90"} ${interactive}`,
        text: "font-medium text-primary-foreground",
        ico: "text-primary-foreground",
        spinnerColor: pal.btnFg,
        spinnerTrack: "rgba(128,128,128,0.28)",
      };
    case "accent":
      return {
        box: `border border-sip-dot/30 bg-sip-dot/10 ${inactive ? "" : "hover:bg-sip-dot/15"} ${interactive}`,
        text: `font-medium ${SIP_ACCENT.text}`,
        ico: SIP_ACCENT.icon,
        spinnerColor: SIP_ACCENT.mark,
        spinnerTrack: "rgba(128,128,128,0.22)",
      };
    case "success":
      return {
        box: `border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 ${interactive}`,
        text: "font-medium text-emerald-700 dark:text-emerald-300",
        ico: "text-emerald-600 dark:text-emerald-400",
        spinnerColor: "#059669",
        spinnerTrack: "rgba(5,150,105,0.2)",
      };
    case "danger":
      return {
        box: `border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 ${inactive ? "" : "hover:bg-red-100/80 dark:hover:bg-red-950/70"} ${interactive}`,
        text: "font-medium text-red-700 dark:text-red-300",
        ico: "text-red-600 dark:text-red-400",
        spinnerColor: "#DC2626",
        spinnerTrack: "rgba(220,38,38,0.2)",
      };
    case "ghost":
      return {
        box: `border border-transparent ${inactive ? "" : "hover:bg-accent"} ${interactive}`,
        text: "font-medium text-muted-foreground",
        ico: "text-muted-foreground",
        spinnerColor: pal.muted,
        spinnerTrack: "rgba(128,128,128,0.2)",
      };
    case "secondary":
    default:
      return {
        box: `border border-border bg-card ${inactive ? "" : "hover:bg-muted hover:border-border"} ${interactive}`,
        text: "font-medium text-foreground",
        ico: "text-muted-foreground",
        spinnerColor: pal.muted,
        spinnerTrack: "rgba(128,128,128,0.22)",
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
  const resolvedA11yLabel = () => {
    if (props.accessibilityLabel) {
      return typeof props.accessibilityLabel === "function"
        ? props.accessibilityLabel()
        : props.accessibilityLabel;
    }
    return resolvedLabel();
  };
  const styleSet = () => variantClasses(resolvedVariant(), isDisabled());

  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={resolvedA11yLabel() || undefined}
      accessibilityState={{ disabled: isDisabled(), busy: isLoading() }}
      tooltip={
        props.tooltip ? (
          <SipTooltip
            label={props.tooltip}
            shortcut={props.tooltipShortcut}
            placement={props.tooltipPlacement}
          />
        ) : undefined
      }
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
