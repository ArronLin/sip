/**
 * [INPUT]: depends on nsh primitives (Clipboard, Text, View), AmbientConnection from ../types, formatRelativeTime from ../utils/format, SIP_ACCENT/SIP_LAYOUT from ../utils/tokens, Icons, and SipTooltip
 * [OUTPUT]: exports AmbientRecallPill (quiet top-bar active-recall indicator), AmbientRecallSection (rich cross-modal historical memory cards scaled by right-panel typography, accurately distinguishing WeRead/Book/DocNote/Audio sources), isAmbientAudioSource, ambientModalityLabel, and ambientSourceActionLabel
 * [POS]: Active Recall ("记忆闪电") experience inside ArticleReader surfacing cross-modal historical highlights & document notes while reading
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Clipboard, Text, View } from "nsh";
import type { AmbientConnection } from "../types";
import { formatRelativeTime } from "../utils/format";
import { SIP_ACCENT, SIP_LAYOUT } from "../utils/tokens";
import {
  BookOpen,
  Copy,
  FileText,
  Headphones,
  Ico,
  Link2,
  MessageSquare,
  Play,
} from "./Icons";
import { SipTooltip } from "./SipTooltip";

const NON_AUDIO_KINDS = new Set([
  "weread",
  "book",
  "ebook",
  "obsidian",
  "article",
  "rss",
  "web_clip",
  "social",
  "x_bookmark",
  "clip",
  "doc_note",
]);

function isDocNoteConn(conn: AmbientConnection): boolean {
  return conn.highlightId?.startsWith("docnote:") ?? false;
}

export function isAmbientAudioSource(conn: AmbientConnection): boolean {
  if (isDocNoteConn(conn)) return false;
  const k = (conn.sourceKind || "").toLowerCase();
  if (NON_AUDIO_KINDS.has(k)) return false;
  if (k === "media" || k === "episode" || k === "podcast" || k === "video") return true;
  const label = (conn.timeLabel || "").trim();
  return /^\d{1,2}:\d{2}(?::\d{2})?$/.test(label);
}

export function ambientModalityLabel(conn: AmbientConnection): string {
  if (isDocNoteConn(conn)) return "整篇笔记";
  const k = (conn.sourceKind || "").toLowerCase();
  const time = (conn.timeLabel || "").trim();
  if (isAmbientAudioSource(conn)) {
    return time ? `播客原声 ${time}` : "播客/视频";
  }
  if (k === "weread") {
    const cleanChapter = time.replace(/^微信读书\s*[·•-]\s*/i, "").trim();
    return cleanChapter ? `微信读书 · ${cleanChapter}` : "微信读书";
  }
  if (k === "book" || k === "ebook") {
    return time ? `电子书 · ${time}` : "电子书";
  }
  if (k === "obsidian") return "本地笔记";
  if (k === "social" || k === "x_bookmark") return "社交动态";
  if (k === "clip") return "随手闪念";
  return "历史划线";
}

export function ambientSourceActionLabel(conn: AmbientConnection): string {
  if (isDocNoteConn(conn)) return "打开原笔记";
  if (isAmbientAudioSource(conn)) {
    const time = (conn.timeLabel || "").trim();
    return /^\d{1,2}:\d{2}(?::\d{2})?$/.test(time) ? `听原声 ${time}` : "跳回节目";
  }
  const k = (conn.sourceKind || "").toLowerCase();
  if (k === "book" || k === "ebook" || k === "weread") return "回看原书";
  return "定位出处";
}

export function AmbientRecallPill(props: {
  connections: () => AmbientConnection[];
  onOpen: () => void;
}) {
  const hasAudio = () => props.connections().some(isAmbientAudioSource);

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
                ? "发现你过去读过或听过的相关笔记（含播客原声），点击查看"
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
  fontSize?: () => number;
  fontFamily?: () => string;
}) {
  const base = () => Math.max(12, Math.min(20, props.fontSize?.() ?? 14));
  const bodyFs = () => base();
  const bodyLh = () => Math.round(bodyFs() * 1.58);
  const noteFs = () => Math.max(12, bodyFs() - 1);
  const noteLh = () => Math.round(noteFs() * 1.52);
  const titleFs = () => Math.max(12.5, bodyFs() - 0.5);
  const headingFs = () => Math.max(12, bodyFs() - 1.5);
  const metaFs = () => Math.max(11, bodyFs() - 2);
  const chipFs = () => Math.max(10.5, bodyFs() - 2.5);

  return (
    <If when={props.connections().length > 0}>
      <View testID="ambient-recall-section" class="pt-3 border-t border-border gap-2.5">
        <View class="flex-row items-center justify-between gap-2">
          <View class="flex-row items-center gap-1.5">
            <Ico icon={Link2} size={13} class={SIP_ACCENT.text} />
            <Text class="font-semibold text-foreground" style={{ fontSize: headingFs() }}>
              记忆闪电 ({props.connections().length})
            </Text>
          </View>
          <Text class="text-muted-foreground" style={{ fontSize: chipFs() }}>
            跨模态历史关联
          </Text>
        </View>

        <Each of={props.connections()}>
          {(conn) => {
            const audio = () => isAmbientAudioSource(conn());
            const isDocNote = () => isDocNoteConn(conn());
            const whenText = () =>
              conn().createdAt > 0 ? formatRelativeTime(conn().createdAt) : "";
            const metaLine = () => {
              const parts = [whenText(), ambientModalityLabel(conn())].filter(Boolean);
              return parts.join(" · ");
            };
            const quoteText = () => (conn().quoteOrig || conn().quoteZh || "").trim();
            const primaryText = () =>
              quoteText() || (isDocNote() ? (conn().note || "").trim() : "");
            const thoughtText = () =>
              quoteText() && conn().note?.trim() ? conn().note.trim() : "";

            return (
              <View class="rounded-xl border border-border bg-card p-3.5 gap-2.5">
                <View class="gap-1">
                  <Text
                    class={`font-medium ${SIP_ACCENT.text} line-clamp-1`}
                    style={{ fontSize: metaFs(), lineHeight: Math.round(metaFs() * 1.35) }}
                  >
                    {metaLine()}
                  </Text>
                  <Text
                    class="font-medium text-foreground line-clamp-2"
                    style={{ fontSize: titleFs(), lineHeight: Math.round(titleFs() * 1.4) }}
                  >
                    《{conn().sourceTitle || "历史笔记"}》
                  </Text>
                </View>

                <If when={primaryText() !== ""}>
                  <Text
                    class="text-foreground/90 line-clamp-5"
                    style={{
                      fontSize: bodyFs(),
                      lineHeight: bodyLh(),
                      fontFamily: props.fontFamily?.(),
                    }}
                  >
                    {primaryText()}
                  </Text>
                </If>

                <If when={thoughtText() !== ""}>
                  <View class="rounded-lg bg-secondary/80 px-2.5 py-1.5">
                    <Text
                      class="text-muted-foreground line-clamp-3"
                      style={{ fontSize: noteFs(), lineHeight: noteLh() }}
                    >
                      当时想法：{thoughtText()}
                    </Text>
                  </View>
                </If>

                <If when={conn().matchedTerms.length > 0}>
                  <View class="flex-row flex-wrap gap-1.5">
                    <Each of={conn().matchedTerms.slice(0, 3)}>
                      {(term) => (
                        <View class="rounded-md bg-muted px-2 py-0.5">
                          <Text class="text-muted-foreground" style={{ fontSize: chipFs() }}>
                            #{term()}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </If>

                <View class="flex-row items-center justify-between gap-1.5 pt-2 border-t border-border/60">
                  <View class="flex-row items-center gap-1.5 flex-wrap flex-1 min-w-0">
                    <View
                      onPress={() => props.onOpenSource(conn())}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="flex-row items-center gap-1 rounded-md bg-secondary px-2.5 py-1 hover:bg-muted active:opacity-75"
                    >
                      <Ico
                        icon={audio() ? Play : isDocNote() ? FileText : BookOpen}
                        size={11}
                        class={audio() ? SIP_ACCENT.text : "text-foreground"}
                      />
                      <Text class="font-medium text-foreground" style={{ fontSize: metaFs() }}>
                        {ambientSourceActionLabel(conn())}
                      </Text>
                    </View>

                    <View
                      onPress={() => props.onCompareWithAi(conn())}
                      role="button"
                      tooltip={<SipTooltip label="带着这条旧笔记，让 AI 对比当前文章观点" />}
                      style={{ cursor: "pointer" }}
                      class="flex-row items-center gap-1 rounded-md bg-secondary px-2.5 py-1 hover:bg-muted active:opacity-75"
                    >
                      <Ico icon={MessageSquare} size={11} class={SIP_ACCENT.text} />
                      <Text class="font-medium text-foreground" style={{ fontSize: metaFs() }}>
                        对照追问
                      </Text>
                    </View>
                  </View>

                  <View
                    onPress={() => {
                      const copyBody = primaryText() || thoughtText();
                      void Clipboard.write({
                        text: `${copyBody}\n—— ${conn().sourceTitle}`,
                      });
                      props.onCopied();
                    }}
                    role="button"
                    accessibilityLabel="复制历史笔记"
                    tooltip={<SipTooltip label="带出处复制" />}
                    style={{ cursor: "pointer" }}
                    class="p-1.5 rounded-md hover:bg-accent active:opacity-75"
                  >
                    <Ico icon={Copy} size={12} class="text-muted-foreground" />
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
