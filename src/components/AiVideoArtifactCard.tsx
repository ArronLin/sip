/**
 * [INPUT]: SIP_ACCENT from "../utils/tokens", nsh primitives (Clipboard, Image, Text, Video, View, signal), Dialog from "nsh/base", sipApi, appStore (notify), videoArtifacts (AiVideoArtifactData, formatVideoDuration), Icons, SipTooltip
 * [OUTPUT]: exports AiVideoArtifactCard (inline click-to-play video card with poster preview, Lightbox fullscreen player dialog, export to Downloads, reveal in Finder, one-line inline visual refine, instant restyle reusing voiceover, and creative regenerate)
 * [POS]: Video artifact presentation component mounted inside AiArtifactCard across Article, Media, and Book AI Q&A panels
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Clipboard, Image, signal, Text, Video, View } from "nsh";
import { Dialog, Input } from "nsh/base";
import { sipApi } from "../api/client";
import { notify } from "../store/appStore";
import { SIP_ACCENT } from "../utils/tokens";
import { formatVideoDuration, type AiVideoArtifactData } from "../utils/videoArtifacts";
import {
  Clapperboard,
  Copy,
  Download,
  FolderOpen,
  Ico,
  Maximize2,
  Palette,
  PenLine,
  Play,
  RefreshCw,
  Subtitles,
  Volume2,
  X,
} from "./Icons";
import { SipTooltip } from "./SipTooltip";

export interface AiVideoArtifactCardProps {
  video: () => AiVideoArtifactData;
  onRegenerate?: (prompt: string) => void;
  onRestyle?: (video: AiVideoArtifactData) => void;
  onRefine?: (video: AiVideoArtifactData, instruction: string) => void;
}

export function AiVideoArtifactCard(props: AiVideoArtifactCardProps) {
  const inlinePlaying = signal(false);
  const lightboxOpen = signal(false);
  const exporting = signal(false);
  const refineOpen = signal(false);
  const refineText = signal("");

  function submitRefine() {
    const text = refineText().trim();
    if (!text) return;
    refineOpen.set(false);
    refineText.set("");
    props.onRefine?.(props.video(), text);
  }

  const isPortrait = () => {
    const v = props.video();
    return v.aspectRatio === "9:16" || v.aspectRatio === "3:4" || v.height > v.width;
  };

  async function handleExport() {
    if (exporting()) return;
    exporting.set(true);
    try {
      const v = props.video();
      const res = await sipApi.exportChatVideo({
        path: v.mp4Path || v.mp4Url,
        title: v.title,
      });
      notify(`已导出 MP4 到下载文件夹：${res.path}`);
    } catch (e) {
      notify(`导出 MP4 失败：${String(e).replace(/^Error:\s*/, "")}`, "error");
    } finally {
      exporting.set(false);
    }
  }

  async function handleReveal() {
    try {
      const v = props.video();
      await sipApi.revealChatVideo(v.mp4Path || v.mp4Url);
    } catch (e) {
      notify(`打开所在目录失败：${String(e).replace(/^Error:\s*/, "")}`, "error");
    }
  }

  function handleCopyPath() {
    const v = props.video();
    const p = v.mp4Path || v.mp4Url.replace(/^file:\/\//, "");
    if (!p) return;
    void Clipboard.write({ text: p });
    notify("已复制 MP4 本地路径");
  }

  function openLightbox() {
    inlinePlaying.set(false);
    lightboxOpen.set(true);
  }

  return (
    <View class="rounded-xl border border-border/80 bg-card overflow-hidden my-1">
      {/* Header bar */}
      <View class="flex-row items-center justify-between gap-2 px-3 py-2 border-b border-border/50 bg-secondary/25">
        <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
          <Ico icon={Clapperboard} size={13} class={SIP_ACCENT.icon} />
          <Text class="text-[12px] font-semibold text-foreground line-clamp-1">
            {props.video().title}
          </Text>
        </View>
        <View class="flex-row items-center gap-1 shrink-0">
          <View class="px-1.5 py-0.5 rounded bg-secondary/70">
            <Text class="text-[10px] text-muted-foreground">{props.video().aspectRatio}</Text>
          </View>
          <View class="px-1.5 py-0.5 rounded bg-secondary/70">
            <Text class="text-[10px] text-muted-foreground">
              {formatVideoDuration(props.video().durationSec)}
            </Text>
          </View>
        </View>
      </View>

      {/* Inline preview / player stage */}
      <View class="bg-black items-center justify-center relative">
        <If
          when={inlinePlaying()}
          else={
            <View
              role="button"
              class="w-full items-center justify-center relative"
              style={{ height: isPortrait() ? 270 : 190, cursor: "pointer" }}
              onPress={() => inlinePlaying.set(true)}
            >
              <If
                when={Boolean(props.video().posterUrl)}
                else={
                  <View class="w-full h-full items-center justify-center bg-zinc-900">
                    <Ico icon={Clapperboard} size={28} class="text-white/50" />
                  </View>
                }
              >
                <Image
                  src={props.video().posterUrl || ""}
                  class="w-full h-full"
                />
              </If>
              <View
                class="items-center justify-center rounded-full bg-black/65 border border-white/25 hover:bg-black/80"
                style={{
                  position: "absolute",
                  width: 48,
                  height: 48,
                }}
              >
                <Ico icon={Play} size={20} class="text-white" />
              </View>
              <View
                class="flex-row items-center gap-1.5 px-2 py-0.5 rounded-full bg-black/60"
                style={{ position: "absolute", bottom: 8, left: 8 }}
              >
                <If when={props.video().hasAudio}>
                  <Ico icon={Volume2} size={11} class="text-white" />
                </If>
                <If when={props.video().bilingual}>
                  <Ico icon={Subtitles} size={11} class="text-white" />
                </If>
                <Text class="text-[10px] text-white/90">
                  {props.video().archetype || "自由创意"}
                </Text>
              </View>
            </View>
          }
        >
          <View class="w-full" style={{ height: isPortrait() ? 340 : 220 }}>
            <Video
              src={props.video().mp4Url}
              poster={props.video().posterUrl || undefined}
              controls={true}
              paused={false}
              class="w-full h-full"
            />
          </View>
        </If>
      </View>

      {/* Footer actions */}
      <View class="flex-row items-center justify-between gap-2 px-3 py-2 border-t border-border/50 bg-card">
        <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
          <Text class="text-[11px] text-muted-foreground line-clamp-1">
            {[
              props.video().hasAudio ? "配音" : "静音",
              props.video().bilingual ? "双语字幕" : "单语字幕",
              `${props.video().fps}fps`,
            ].join(" · ")}
          </Text>
        </View>
        <View class="flex-row items-center gap-1 shrink-0">
          <View
            role="button"
            style={{ cursor: "pointer" }}
            class="flex-row items-center gap-1 px-2 py-1 rounded-md bg-secondary/50 hover:bg-secondary/80 active:opacity-75"
            onPress={() => openLightbox()}
          >
            <SipTooltip label="Lightbox 全屏播放" />
            <Ico icon={Maximize2} size={12} class="text-foreground" />
            <Text class="text-[11px] font-medium text-foreground">放大</Text>
          </View>
          <View
            role="button"
            style={{ cursor: "pointer" }}
            class="p-1.5 rounded-md bg-secondary/40 hover:bg-secondary/80 active:opacity-75"
            onPress={() => void handleExport()}
          >
            <SipTooltip label="导出 MP4 到下载文件夹" />
            <Ico icon={Download} size={12} class="text-foreground" />
          </View>
          <View
            role="button"
            style={{ cursor: "pointer" }}
            class="p-1.5 rounded-md bg-secondary/40 hover:bg-secondary/80 active:opacity-75"
            onPress={() => void handleReveal()}
          >
            <SipTooltip label="在 Finder 中显示（方便拖入微信/小红书）" />
            <Ico icon={FolderOpen} size={12} class="text-foreground" />
          </View>
          <If when={Boolean(props.onRefine)}>
            <View
              role="button"
              style={{ cursor: "pointer" }}
              class={
                refineOpen()
                  ? "p-1.5 rounded-md bg-primary/15 border border-primary/40 active:opacity-75"
                  : "p-1.5 rounded-md bg-secondary/40 hover:bg-secondary/80 active:opacity-75"
              }
              onPress={() => refineOpen.set(!refineOpen())}
            >
              <SipTooltip label="一句话精修画面（保留配音与脚本）" />
              <Ico icon={PenLine} size={12} class="text-foreground" />
            </View>
          </If>
          <If when={Boolean(props.onRestyle)}>
            <View
              role="button"
              style={{ cursor: "pointer" }}
              class="p-1.5 rounded-md bg-secondary/40 hover:bg-secondary/80 active:opacity-75"
              onPress={() => props.onRestyle?.(props.video())}
            >
              <SipTooltip label="换风格重绘（复用配音，提速约 50%）" />
              <Ico icon={Palette} size={12} class="text-foreground" />
            </View>
          </If>
          <If when={Boolean(props.onRegenerate)}>
            <View
              role="button"
              style={{ cursor: "pointer" }}
              class="p-1.5 rounded-md bg-secondary/40 hover:bg-secondary/80 active:opacity-75"
              onPress={() => props.onRegenerate?.(props.video().prompt || props.video().title)}
            >
              <SipTooltip label="换一种全新创意结构重做" />
              <Ico icon={RefreshCw} size={12} class="text-foreground" />
            </View>
          </If>
        </View>
      </View>

      {/* Inline one-line refine bar */}
      <If when={refineOpen() && Boolean(props.onRefine)}>
        <View class="flex-row items-center gap-1.5 px-3 py-2 border-t border-border/50 bg-secondary/20">
          <View class="flex-1 rounded-lg border border-border bg-background px-2.5 py-1">
            <Input
              value={refineText()}
              onChange={(e) => refineText.set(e.value)}
              onSubmit={() => submitRefine()}
              placeholder="输入精修意见，如：第2镜大字放大、背景换成深蓝、数据改成柱状图"
              class="text-[11px] text-foreground"
            />
          </View>
          <View
            role="button"
            style={{ cursor: "pointer" }}
            class={
              refineText().trim()
                ? "px-2.5 py-1 rounded-lg bg-primary active:opacity-75"
                : "px-2.5 py-1 rounded-lg bg-secondary/60 opacity-60"
            }
            onPress={() => submitRefine()}
          >
            <Text
              class={
                refineText().trim()
                  ? "text-[11px] font-medium text-primary-foreground"
                  : "text-[11px] font-medium text-muted-foreground"
              }
            >
              精修
            </Text>
          </View>
        </View>
      </If>

      {/* Lightbox Fullscreen Video Dialog */}
      <Dialog
        open={lightboxOpen()}
        onClose={() => lightboxOpen.set(false)}
      >
        <View
          class="rounded-2xl border border-white/15 bg-zinc-950 overflow-hidden shadow-2xl"
          style={{ width: 880, maxWidth: "92%", maxHeight: "90%" }}
        >
          {/* Lightbox Top Bar */}
          <View class="flex-row items-center justify-between gap-3 px-4 py-3 border-b border-white/10">
            <View class="flex-row items-center gap-2 min-w-0 flex-1">
              <Ico icon={Clapperboard} size={15} class={SIP_ACCENT.icon} />
              <Text class="text-[14px] font-semibold text-white line-clamp-1">
                {props.video().title}
              </Text>
              <Text class="text-[11px] text-white/60 shrink-0">
                {`${props.video().archetype || "自由创意"} · ${props.video().aspectRatio} · ${formatVideoDuration(props.video().durationSec)}`}
              </Text>
            </View>
            <View
              role="button"
              style={{ cursor: "pointer" }}
              class="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 active:opacity-75"
              onPress={() => lightboxOpen.set(false)}
            >
              <Ico icon={X} size={15} class="text-white" />
            </View>
          </View>

          {/* Lightbox Video Stage */}
          <View
            class="w-full bg-black items-center justify-center"
            style={{ height: isPortrait() ? 540 : 460 }}
          >
            <If when={lightboxOpen()}>
              <Video
                src={props.video().mp4Url}
                poster={props.video().posterUrl || undefined}
                controls={true}
                paused={false}
                class="w-full h-full"
              />
            </If>
          </View>

          {/* Lightbox Bottom Share & Export Bar */}
          <View class="flex-row items-center justify-between gap-2 px-4 py-3 border-t border-white/10 bg-zinc-950">
            <Text class="text-[11px] text-white/65 line-clamp-1 flex-1 min-w-0">
              {props.video().layoutMetaphor
                ? `视觉隐喻：${props.video().layoutMetaphor}`
                : "已生成标准 H.264/AAC MP4，可直接转发小红书 / 微信"}
            </Text>
            <View class="flex-row items-center gap-2 shrink-0">
              <View
                role="button"
                style={{ cursor: "pointer" }}
                class="flex-row items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 active:opacity-75"
                onPress={() => handleCopyPath()}
              >
                <Ico icon={Copy} size={12} class="text-white" />
                <Text class="text-[12px] text-white">复制路径</Text>
              </View>
              <View
                role="button"
                style={{ cursor: "pointer" }}
                class="flex-row items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 active:opacity-75"
                onPress={() => void handleReveal()}
              >
                <Ico icon={FolderOpen} size={12} class="text-white" />
                <Text class="text-[12px] text-white">在 Finder 显示</Text>
              </View>
              <View
                role="button"
                style={{ cursor: "pointer", backgroundColor: SIP_ACCENT.mark }}
                class="flex-row items-center gap-1.5 px-3 py-1.5 rounded-lg active:opacity-75"
                onPress={() => void handleExport()}
              >
                <Ico icon={Download} size={12} class="text-white" />
                <Text class="text-[12px] font-medium text-white">
                  {exporting() ? "导出中…" : "导出 MP4"}
                </Text>
              </View>
            </View>
          </View>
        </View>
      </Dialog>
    </View>
  );
}
