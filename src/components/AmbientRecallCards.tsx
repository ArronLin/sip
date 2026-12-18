/**
 * [INPUT]: depends on nsh primitives (Clipboard, Text, View), AmbientConnection from ../types, formatRelativeTime from ../utils/format, SIP_ACCENT/SIP_LAYOUT from ../utils/tokens, Icons, and SipTooltip
 * [OUTPUT]: exports AmbientRecallPill (quiet top-bar active-recall indicator) and AmbientRecallSection (rich cross-modal historical memory cards with human-readable time/modality tags, direct jump to podcast/book/article source, and 1-click AI comparison ask)
 * [POS]: Active Recall ("记忆闪电") experience inside ArticleReader surfacing cross-modal historical highlights while reading
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Clipboard, Text, View } from "nsh";
import type { AmbientConnection } from "../types";
import { formatRelativeTime } from "../utils/format";
import { SIP_ACCENT, SIP_LAYOUT } from "../utils/tokens";
import {
  BookOpen,
  Copy,
  Headphones,
  Ico,
  Link2,
  MessageSquare,
  Play,
} from "./Icons";
import { SipTooltip } from "./SipTooltip";

function isAudioSource(conn: AmbientConnection): boolean {
  const k = (conn.sourceKind || "").toLowerCase();
  return k === "media" || k === "episode" || k === "podcast" || k === "video" || Boolean(conn.timeLabel?.trim());
}

function modalityLabel(conn: AmbientConnection): string {
  const k = (conn.sourceKind || "").toLowerCase();
  if (isAudioSource(conn)) {
    return conn.timeLabel?.trim() ? `播客原声 ${conn.timeLabel.trim()}` : "播客/视频";
  }
  if (k === "book" || k === "ebook" || k === "weread") return "电子书";
  if (k === "obsidian") return "本地笔记";
  if (k === "social" || k === "x_bookmark") return "社交动态";
  if (k === "clip") return "随手闪念";
  return "历史文章";
}

function sourceActionLabel(conn: AmbientConnection): string {
  if (isAudioSource(conn)) {
    return conn.timeLabel?.trim() ? `听原声 ${conn.timeLabel.trim()}` : "跳回节目";
  }
  const k = (conn.sourceKind || "").toLowerCase();
  if (k === "book" || k === "ebook" || k === "weread") return "回看原书";
  return "定位出处";
}

export function AmbientRecallPill(props: {
  connections: () => AmbientConnection[];
  onOpen: () => void;
}) {
  const hasAudio = () => props.connections().some(isAudioSource);

  return (
    <If when={props.connections().length > 0}>
      <View
        testID="ambient-recall-pill"
        onPress={props.onOpen}
        role="button"
        accessibilityLabel="查看历史记忆关联"
        tooltip={
          <SipTooltip
            label={
              hasAudio()
                ? "发现你过去读过或听过的相关摘录（含播客原声），点击查看"
                : "发现你过去留下的跨模态历史笔记，点击查看"
            }
          />
        }
        style={{ cursor: "pointer", height: SIP_LAYOUT.TOOLBAR_BTN_H }}
        class="flex-row items-center gap-1.5 rounded-md px-2.5 bg-sip-dot/12 hover:opacity-90 active:opacity-75"
      >
        <Ico icon={hasAudio() ? Headphones : Link2} size={12} class={SIP_ACCENT.text} />
        <Text class={`text-[11.5px] font-medium ${SIP_ACCENT.text}`}>
          记忆闪电 · {props.connections().length}
        </Text>
      </View>
    </If>
  );
}

export function AmbientRecallSection(props: {
  connections: () => AmbientConnection[];
  onOpenSource: (conn: AmbientConnection) => void;
  onCompareWithAi: (conn: AmbientConnection) => void;
  onCopied: () => void;
}) {
  return (
    <If when={props.connections().length > 0}>
      <View testID="ambient-recall-section" class="pt-2 border-t border-border gap-2.5">
        <View class="flex-row items-center justify-between gap-2">
          <View class="flex-row items-center gap-1.5">
            <Ico icon={Link2} size={12} class={SIP_ACCENT.text} />
            <Text class="text-[11.5px] font-semibold text-foreground">
              记忆闪电 ({props.connections().length})
            </Text>
          </View>
          <Text class="text-[10.5px] text-muted-foreground">跨模态历史关联</Text>
        </View>

        <Each of={props.connections()}>
          {(conn) => {
            const audio = () => isAudioSource(conn());
            const whenText = () =>
              conn().createdAt > 0 ? formatRelativeTime(conn().createdAt) : "";
            const metaLine = () => {
              const parts = [whenText(), modalityLabel(conn())].filter(Boolean);
              return parts.join(" · ");
            };
            const quoteText = () => (conn().quoteOrig || conn().quoteZh || "").trim();
            return (
              <View class="rounded-xl border border-border bg-card p-3 gap-2">
                <View class="gap-0.5">
                  <Text class={`text-[10.5px] font-medium ${SIP_ACCENT.text}`}>
                    {metaLine()}
                  </Text>
                  <Text class="text-[11.5px] font-medium text-foreground line-clamp-1">
                    《{conn().sourceTitle || "历史摘录"}》
                  </Text>
                </View>

                <Text class="text-[12px] leading-[19px] text-foreground/90 line-clamp-4">
                  {quoteText()}
                </Text>

                <If when={Boolean(conn().note?.trim())}>
                  <View class="rounded-lg bg-secondary/80 px-2.5 py-1.5">
                    <Text class="text-[11px] leading-[17px] text-muted-foreground line-clamp-3">
                      当时想法：{conn().note.trim()}
                    </Text>
                  </View>
                </If>

                <If when={conn().matchedTerms.length > 0}>
                  <View class="flex-row flex-wrap gap-1">
                    <Each of={conn().matchedTerms.slice(0, 3)}>
                      {(term) => (
                        <View class="rounded bg-muted px-1.5 py-0.5">
                          <Text class="text-[9.5px] text-muted-foreground">#{term()}</Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </If>

                <View class="flex-row items-center justify-between gap-1.5 pt-1 border-t border-border/60">
                  <View class="flex-row items-center gap-1.5 flex-wrap">
                    <View
                      onPress={() => props.onOpenSource(conn())}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="flex-row items-center gap-1 rounded-md bg-secondary px-2 py-1 hover:bg-muted active:opacity-75"
                    >
                      <Ico
                        icon={audio() ? Play : BookOpen}
                        size={10.5}
                        class={audio() ? SIP_ACCENT.text : "text-foreground"}
                      />
                      <Text class="text-[10.5px] font-medium text-foreground">
                        {sourceActionLabel(conn())}
                      </Text>
                    </View>

                    <View
                      onPress={() => props.onCompareWithAi(conn())}
                      role="button"
                      tooltip={<SipTooltip label="带着这条旧摘录，让 AI 对比当前文章观点" />}
                      style={{ cursor: "pointer" }}
                      class="flex-row items-center gap-1 rounded-md bg-secondary px-2 py-1 hover:bg-muted active:opacity-75"
                    >
                      <Ico icon={MessageSquare} size={10.5} class={SIP_ACCENT.text} />
                      <Text class="text-[10.5px] font-medium text-foreground">对照追问</Text>
                    </View>
                  </View>

                  <View
                    onPress={() => {
                      void Clipboard.write({
                        text: `${quoteText()}\n—— ${conn().sourceTitle}`,
                      });
                      props.onCopied();
                    }}
                    role="button"
                    accessibilityLabel="复制历史摘录"
                    tooltip={<SipTooltip label="带出处复制" />}
                    style={{ cursor: "pointer" }}
                    class="p-1.5 rounded-md hover:bg-accent active:opacity-75"
                  >
                    <Ico icon={Copy} size={11} class="text-muted-foreground" />
                  </View>
                </View>
              </View>
            );
          }}
        </Each>
      </View>
    </If>
  );
}
