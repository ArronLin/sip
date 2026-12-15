/**
 * [INPUT]: depends on nsh primitives (Each, Scroll, Text, View), activity store, SipDialog, SipButton, SipEmptyState, SipArt (SipSpinner), Icons
 * [OUTPUT]: exports ActivityCenterDialog unified background task & "Needs You" inbox modal
 * [POS]: Global background task center mounted in SipShell and opened from Sidebar footer or Cmd+K
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Scroll, Text, View } from "nsh";
import {
  activityCenterOpen,
  closeActivityCenter,
  dismissCompletedActivities,
  mergedActivities,
  type ActivityEntry,
} from "../store/activity";
import { Check, Ico, Inbox, RefreshCw } from "./Icons";
import { SipSpinner } from "./SipArt";
import { SipButton } from "./SipButton";
import { SipDialog } from "./SipDialog";
import { SipEmptyState } from "./SipEmptyState";

function statusLabel(status: ActivityEntry["status"]): string {
  if (status === "running") return "进行中";
  if (status === "error") return "需要处理";
  return "已完成";
}

export function ActivityCenterDialog() {
  const hasCompleted = () => mergedActivities().some((it) => it.status !== "running");

  return (
    <SipDialog
      open={activityCenterOpen}
      onClose={closeActivityCenter}
      title="后台任务与待处理"
      subtitle="转写、翻译、同步与导出任务集中在此，完成后可一步直达验收。"
      titleIcon={Inbox}
      size="lg"
      testID="activity-center-dialog"
      headerExtra={
        <If when={hasCompleted()}>
          <SipButton
            label="清理已结束"
            variant="ghost"
            size="xs"
            onPress={() => dismissCompletedActivities()}
          />
        </If>
      }
      footerRight={
        <SipButton
          label="关闭"
          variant="ghost"
          size="sm"
          onPress={closeActivityCenter}
        />
      }
    >
      <If
        when={mergedActivities().length > 0}
        else={
          <SipEmptyState
            kind="inbox"
            compact
            title="当前没有后台任务"
            hint="音视频转写、双语翻译、订阅同步与导出任务会自动汇聚到这里。"
          />
        }
      >
        <Scroll class="max-h-[420px]" contentClass="p-4 gap-2">
          <Each of={mergedActivities()} key={(it) => it.id}>
            {(item) => {
              const isRunning = () => item().status === "running";
              const isError = () => item().status === "error";
              const pct = () =>
                typeof item().progress === "number"
                  ? Math.max(0, Math.min(100, Math.round(item().progress! * 100)))
                  : null;
              return (
                <View class="rounded-xl border border-border bg-background px-3.5 py-2.5 gap-1.5">
                  <View class="flex-row items-center gap-2">
                    <If
                      when={isRunning()}
                      else={
                        <View
                          class={`w-2 h-2 rounded-full ${
                            isError() ? "bg-red-500" : "bg-emerald-500"
                          }`}
                        />
                      }
                    >
                      <SipSpinner size={12} />
                    </If>
                    <Text class="text-[12.5px] font-medium text-foreground flex-1 line-clamp-1">
                      {item().title}
                    </Text>
                    <Text
                      class={`text-[11px] font-medium ${
                        isError()
                          ? "text-red-600 dark:text-red-400"
                          : isRunning()
                            ? "text-sip-accent"
                            : "text-muted-foreground"
                      }`}
                    >
                      {pct() !== null && isRunning() ? `${pct()}%` : statusLabel(item().status)}
                    </Text>
                  </View>
                  <Text class="text-[11.5px] leading-[17px] text-muted-foreground line-clamp-2">
                    {item().message}
                  </Text>
                  <If when={isRunning() && pct() !== null}>
                    <View class="h-1 rounded-full bg-border overflow-hidden mt-0.5">
                      <View
                        class="h-full rounded-full bg-sip-dot"
                        style={{ width: `${Math.max(4, pct() ?? 4)}%` }}
                      />
                    </View>
                  </If>
                  <If when={Boolean(item().onOpen || item().onRetry)}>
                    <View class="flex-row items-center justify-end gap-1.5 pt-1">
                      <If when={Boolean(item().onRetry && isError())}>
                        <SipButton
                          label="重试"
                          icon={RefreshCw}
                          variant="secondary"
                          size="xs"
                          onPress={() => item().onRetry?.()}
                        />
                      </If>
                      <If when={Boolean(item().onOpen)}>
                        <SipButton
                          label={isRunning() ? "查看进度" : "前往查看"}
                          icon={Check}
                          variant="accent"
                          size="xs"
                          onPress={() => item().onOpen?.()}
                        />
                      </If>
                    </View>
                  </If>
                </View>
              );
            }}
          </Each>
        </Scroll>
      </If>
    </SipDialog>
  );
}
