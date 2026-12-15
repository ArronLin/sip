/**
 * [INPUT]: depends on nsh primitives (Text, View) and Tooltip / TooltipProps from "nsh/base"
 * [OUTPUT]: exports SipTooltip (with SipTooltipProps), a custom theme-aware floating tooltip pill supporting optional monospaced keyboard shortcut keycaps and zero hover jitter
 * [POS]: Shared custom tooltip primitive replacing native OS/browser tooltips across all icon-only toolbar controls, collapsed navigation rails, and compact icon buttons
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View } from "nsh";
import { Tooltip, type TooltipProps } from "nsh/base";

export interface SipTooltipProps {
  /** Primary tooltip text (string or reactive getter). */
  label: string | (() => string);
  /** Optional keyboard shortcut badge (e.g. "S", "R", "⌘K"). */
  shortcut?: string | (() => string | undefined);
  /** Preferred side relative to the trigger (default "bottom"). */
  placement?: TooltipProps["placement"];
  /** Alignment along the chosen placement axis (default "center"). */
  align?: TooltipProps["align"];
  /** Pixel gap between trigger and bubble (default 6). */
  offset?: number;
  /** Hover delay in milliseconds before showing (default 260). */
  delay?: number;
  /** Disable tooltip display (e.g. while an anchored popover menu is open). */
  disabled?: boolean | (() => boolean);
}

/**
 * Custom Sip-styled tooltip bubble powered by NSH's `<Tooltip>` portal layer.
 * Keeps trigger geometry immutable (zero hover jitter) and auto-flips near viewport edges.
 */
export function SipTooltip(props: SipTooltipProps) {
  const resolvedLabel = () =>
    typeof props.label === "function" ? props.label() : props.label;
  const resolvedShortcut = () =>
    typeof props.shortcut === "function" ? props.shortcut() : props.shortcut;
  const resolvedDisabled = () =>
    typeof props.disabled === "function" ? props.disabled() : Boolean(props.disabled);

  return (
    <Tooltip
      placement={props.placement ?? "bottom"}
      align={props.align ?? "center"}
      offset={props.offset ?? 6}
      margin={8}
      delay={props.delay ?? 260}
      disabled={resolvedDisabled()}
      class="flex-row items-center gap-1.5 rounded-lg border border-white/10 dark:border-[#3D3A35] bg-[#181715] dark:bg-[#2A2825] px-2.5 py-1 shadow-md"
    >
      <Text class="text-[11.5px] leading-[16px] font-medium text-[#FAF9F6]">
        {resolvedLabel()}
      </Text>
      <If when={Boolean(resolvedShortcut())}>
        <View class="rounded bg-white/15 px-1.5 py-0.5">
          <Text class="text-[10px] leading-[12px] font-mono text-[#E7E5DF]">
            {resolvedShortcut()}
          </Text>
        </View>
      </If>
    </Tooltip>
  );
}
