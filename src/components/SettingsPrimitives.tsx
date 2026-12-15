/**
 * [INPUT]: depends on nsh primitives (Text, View), Input from "nsh/base", Icons (Check), SipButton
 * [OUTPUT]: exports SettingsSegmentedTabs, SettingsSwitchRow, SettingsSecretField, and splitModelId helper for consistent, zero-jitter settings UI
 * [POS]: Shared presentation primitives across all SettingsView panels
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View } from "nsh";
import { Input } from "nsh/base";
import { Check, Ico } from "./Icons";
import { SipButton } from "./SipButton";

export interface SegmentedTabItem {
  id: string;
  label: string;
  badge?: string | number;
}

export function SettingsSegmentedTabs(props: {
  tabs: SegmentedTabItem[];
  value: () => string;
  onChange: (id: string) => void;
}) {
  return (
    <View class="flex-row items-center self-start rounded-xl border border-border bg-muted p-1 gap-1">
      <Each of={props.tabs}>
        {(tab) => {
          const active = () => props.value() === tab().id;
          return (
            <View
              testID={`settings-tab-${tab().id}`}
              onPress={() => props.onChange(tab().id)}
              role="button"
              style={{ cursor: "pointer" }}
              class={
                active()
                  ? "flex-row items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 active:opacity-80"
                  : "flex-row items-center gap-1.5 rounded-lg border border-transparent px-3 py-1.5 hover:bg-accent active:opacity-80"
              }
            >
              <Text
                class={
                  active()
                    ? "text-[12.5px] font-medium text-foreground"
                    : "text-[12.5px] text-muted-foreground"
                }
              >
                {tab().label}
              </Text>
              <If when={tab().badge !== undefined && tab().badge !== ""}>
                <View class="rounded-full bg-secondary px-1.5 py-0.5">
                  <Text class="text-[10px] font-mono text-muted-foreground">
                    {String(tab().badge)}
                  </Text>
                </View>
              </If>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

export function SettingsSwitchRow(props: {
  testID?: string;
  title: string;
  desc?: string;
  checked: () => boolean;
  onToggle: () => void;
  borderedTop?: boolean;
}) {
  return (
    <View
      testID={props.testID}
      onPress={props.onToggle}
      role="button"
      style={{ cursor: "pointer" }}
      class={
        props.borderedTop
          ? "flex-row items-center justify-between gap-4 border-t border-border px-3.5 py-2.5 hover:bg-accent active:opacity-80"
          : "flex-row items-center justify-between gap-4 px-3.5 py-2.5 hover:bg-accent active:opacity-80"
      }
    >
      <View class="flex-1 min-w-0 gap-0.5">
        <Text class="text-[13px] font-medium text-foreground">{props.title}</Text>
        <If when={Boolean(props.desc)}>
          <Text class="text-[11.5px] text-muted-foreground">{props.desc}</Text>
        </If>
      </View>
      <View
        class={
          props.checked()
            ? "rounded-full bg-sip-dot justify-center px-0.5"
            : "rounded-full bg-border justify-center px-0.5"
        }
        style={{
          width: 34,
          height: 20,
          flexShrink: 0,
          alignItems: props.checked() ? "flex-end" : "flex-start",
        }}
      >
        <View class="rounded-full bg-white shadow-sm" style={{ width: 16, height: 16 }} />
      </View>
    </View>
  );
}

export function SettingsSecretField(props: {
  testID?: string;
  label?: string;
  hasSavedKey: () => boolean;
  editing: () => boolean;
  onToggleEdit: (next: boolean) => void;
  value: () => string;
  onChange: (value: string) => void;
  placeholder: () => string;
  savedHint?: string;
}) {
  const showSavedMask = () => props.hasSavedKey() && !props.editing();

  return (
    <View class="gap-1.5" testID={props.testID}>
      <If when={Boolean(props.label)}>
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[11px] font-medium text-muted-foreground">
            {props.label}
          </Text>
          <If when={props.hasSavedKey() && props.editing()}>
            <Text class="text-[11px] text-muted-foreground">留空保存将保留原密钥</Text>
          </If>
        </View>
      </If>

      <If
        when={showSavedMask()}
        else={
          <View class="flex-row items-center gap-2">
            <View class="flex-1 rounded-lg border border-border bg-card px-3 py-2">
              <Input
                value={props.value()}
                masked
                placeholder={props.placeholder()}
                onChange={(e) => props.onChange(e.value)}
                class="text-[12.5px] text-foreground"
              />
            </View>
            <If when={props.hasSavedKey()}>
              <SipButton
                label="取消"
                size="xs"
                variant="ghost"
                onPress={() => {
                  props.onChange("");
                  props.onToggleEdit(false);
                }}
              />
            </If>
          </View>
        }
      >
        <View class="flex-row items-center justify-between gap-2 rounded-lg border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/25 px-3 py-1.5">
          <View class="flex-row items-center gap-2 flex-1 min-w-0">
            <Ico icon={Check} size={13} class="text-emerald-600 dark:text-emerald-400" />
            <Text class="text-[12.5px] font-mono tracking-wider text-foreground">
              ••••••••••••••••
            </Text>
            <Text class="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
              {props.savedHint ?? "已安全保存"}
            </Text>
          </View>
          <SipButton
            testID={props.testID ? `${props.testID}-change` : undefined}
            label="更换密钥"
            size="xs"
            variant="secondary"
            onPress={() => props.onToggleEdit(true)}
          />
        </View>
      </If>
    </View>
  );
}

export function splitModelId(id: string): { shortName: string; namespace: string } {
  const trimmed = id.trim();
  const idx = trimmed.indexOf("/");
  if (idx <= 0 || idx === trimmed.length - 1) {
    return { shortName: trimmed, namespace: "" };
  }
  return {
    namespace: trimmed.slice(0, idx),
    shortName: trimmed.slice(idx + 1),
  };
}
