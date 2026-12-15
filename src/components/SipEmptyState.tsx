/**
 * [INPUT]: nsh 的布局、文字和可选眼睛动画，PixelFriends 的场景键，SipButton 标准化直达动作。
 * [OUTPUT]: SipEmptyState 组合插画、标题、说明、一键补齐缺失数据/配置的主次操作以及调用方自定义操作。
 * [POS]: 列表与工作区共用空状态布局。支持标准化直达补齐动作与自定义 children。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { type AnimatedValue, Text, View } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import type { EmptyArtKind } from "./PixelFriends";
import { SipButton } from "./SipButton";
import { SipPixelFriend } from "./SipPixelFriend";

export type { EmptyArtKind } from "./PixelFriends";

export interface SipEmptyAction {
  label: string;
  onPress: () => unknown;
  icon?: string;
  testID?: string;
}

export function SipEmptyState(props: {
  kind: EmptyArtKind;
  title: string;
  hint?: string;
  compact?: boolean;
  eyes?: AnimatedValue;
  primaryAction?: SipEmptyAction;
  secondaryAction?: SipEmptyAction;
  children?: JSX.Element;
}) {
  const hasActions = () =>
    Boolean(props.primaryAction || props.secondaryAction || props.children);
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
              ? "text-[13.5px] font-medium text-foreground text-center"
              : "text-[15px] font-medium text-foreground text-center"
          }
        >
          {props.title}
        </Text>
        <If when={Boolean(props.hint)}>
          <Text class="text-[12px] leading-[18px] text-muted-foreground text-center">
            {props.hint}
          </Text>
        </If>
      </View>

      <If when={hasActions()}>
        <View class="flex-row flex-wrap items-center justify-center gap-2 pt-1">
          <If when={Boolean(props.primaryAction)}>
            <SipButton
              label={props.primaryAction!.label}
              icon={props.primaryAction!.icon}
              variant="primary"
              size="sm"
              testID={props.primaryAction!.testID}
              onPress={props.primaryAction!.onPress}
            />
          </If>
          <If when={Boolean(props.secondaryAction)}>
            <SipButton
              label={props.secondaryAction!.label}
              icon={props.secondaryAction!.icon}
              variant="ghost"
              size="sm"
              testID={props.secondaryAction!.testID}
              onPress={props.secondaryAction!.onPress}
            />
          </If>
          {props.children}
        </View>
      </If>
    </View>
  );
}
