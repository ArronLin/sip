/**
 * [INPUT]: nsh 的布局、文字和可选眼睛动画，PixelFriends 的场景键。
 * [OUTPUT]: SipEmptyState 组合插画、标题、说明和调用方提供的操作。
 * [POS]: 列表与工作区共用空状态布局。调用方提供业务文案和动作。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { type AnimatedValue, Text, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import type { EmptyArtKind } from "./PixelFriends";
import { SipPixelFriend } from "./SipPixelFriend";

export type { EmptyArtKind } from "./PixelFriends";

export function SipEmptyState(props: {
  kind: EmptyArtKind;
  title: string;
  hint?: string;
  compact?: boolean;
  eyes?: AnimatedValue;
  children?: JSX.Element;
}) {
  return (
    <View
      class={
        props.compact
          ? "px-5 py-12 items-center justify-center gap-2.5"
          : "px-6 py-16 items-center justify-center gap-3"
      }
    >
      <SipPixelFriend kind={props.kind} compact={props.compact} eyes={props.eyes} />
      <View class="items-center gap-1">
        <Text
          class={
            props.compact
              ? "text-[13.5px] font-medium text-[#2E2B27] dark:text-[#E5E2DC] text-center"
              : "text-[15px] font-medium text-[#1C1B18] dark:text-[#F5F4F0] text-center"
          }
        >
          {props.title}
        </Text>
        <If when={Boolean(props.hint)}>
          <Text class="text-[12px] leading-[18px] text-[#706D67] dark:text-[#ADA9A2] text-center">
            {props.hint}
          </Text>
        </If>
      </View>

      <If when={Boolean(props.children)}>
        <View class="flex-row flex-wrap items-center justify-center gap-2 pt-1">
          {props.children}
        </View>
      </If>
    </View>
  );
}
