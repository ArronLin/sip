/**
 * [INPUT]: depends on nsh (Text, View), featureTips store, Icons (Compass, Ico, X), SipButton
 * [OUTPUT]: exports FeatureTipBanner quiet, dismissible contextual hint bar with optional one-click action
 * [POS]: Reusable non-intrusive contextual tip primitive replacing modal tours across high-value Sip screens
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View } from "nsh";
import { dismissFeatureTip, isFeatureTipDismissed } from "../store/featureTips";
import { Compass, Ico, X } from "./Icons";
import { SipButton } from "./SipButton";

export interface FeatureTipBannerProps {
  tipId: string;
  text: string;
  icon?: string;
  actionLabel?: string;
  onAction?: () => unknown;
  testID?: string;
}

export function FeatureTipBanner(props: FeatureTipBannerProps) {
  return (
    <If when={!isFeatureTipDismissed(props.tipId)}>
      <View
        testID={props.testID ?? `feature-tip-${props.tipId}`}
        class="rounded-xl border border-border bg-muted/60 px-3 py-2 flex-row items-center gap-2.5"
      >
        <Ico
          icon={props.icon ?? Compass}
          size={13}
          class="text-sip-accent"
        />
        <Text class="text-[11.5px] leading-[17px] text-muted-foreground flex-1">
          {props.text}
        </Text>
        <If when={Boolean(props.actionLabel && props.onAction)}>
          <SipButton
            label={props.actionLabel!}
            variant="ghost"
            size="xs"
            onPress={() => props.onAction?.()}
          />
        </If>
        <View
          role="button"
          accessibilityLabel="不再提示"
          onPress={() => void dismissFeatureTip(props.tipId)}
          style={{ width: 22, height: 22, cursor: "pointer", flexShrink: 0 }}
          class="rounded-md items-center justify-center hover:bg-accent active:opacity-70"
        >
          <Ico icon={X} size={12} class="text-muted-foreground" />
        </View>
      </View>
    </If>
  );
}
