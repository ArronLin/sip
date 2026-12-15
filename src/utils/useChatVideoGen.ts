/**
 * [INPUT]: depends on nsh (signal, effect, cleanup), sipApi, appStore (unifiedSettings, notify), videoArtifacts (VideoGenOptions, readVideoDefaultsFromSettings, serializeVideoArtifactBlock)
 * [OUTPUT]: exports useChatVideoGen hook encapsulating job dispatch, 600ms status polling, cancellation, foreground option overrides, and completion callback for Article, Media, and Book AI chat panels
 * [POS]: Shared reactive controller for conversational AI explainer video generation across all three Sip AI Q&A panels
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cleanup, effect, signal } from "nsh";
import { sipApi } from "../api/client";
import { notify, unifiedSettings } from "../store/appStore";
import {
  readVideoDefaultsFromSettings,
  serializeVideoArtifactBlock,
  type VideoGenOptions,
} from "./videoArtifacts";

export interface StartChatVideoInput {
  prompt: string;
  title?: string;
  sourceText?: string;
  sourceHtml?: string;
  contentKind: "article" | "media" | "book";
  images?: Array<{ url: string; caption?: string }>;
  onSuccess: (markdown: string, modelLabel: string) => void;
  onError: (errorMarkdown: string) => void;
}

export function useChatVideoGen() {
  const busy = signal(false);
  const jobId = signal<string | null>(null);
  const stageMessage = signal("");
  const progress = signal(0);
  const popoverOpen = signal(false);
  const options = signal<VideoGenOptions>(
    readVideoDefaultsFromSettings(
      (unifiedSettings()?.subcast ?? null) as Record<string, unknown> | null
    )
  );

  let hydratedFromSettings = false;
  effect(() => {
    const sub = unifiedSettings()?.subcast as Record<string, unknown> | undefined;
    if (!sub || hydratedFromSettings) return;
    hydratedFromSettings = true;
    options.set(readVideoDefaultsFromSettings(sub));
  });

  let pollTimer: ReturnType<typeof setInterval> | null = null;
  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }
  cleanup(() => stopPolling());

  function updateOptions(patch: Partial<VideoGenOptions>) {
    options.update((prev) => ({ ...prev, ...patch }));
  }

  async function cancel() {
    const id = jobId();
    stopPolling();
    busy.set(false);
    jobId.set(null);
    stageMessage.set("");
    progress.set(0);
    if (id) {
      try {
        await sipApi.cancelChatVideo(id);
      } catch {
        // best-effort cancel
      }
      notify("已取消视频生成");
    }
  }

  async function start(input: StartChatVideoInput) {
    if (busy()) return;
    popoverOpen.set(false);
    busy.set(true);
    progress.set(0.04);
    stageMessage.set("正在启动创意导演与素材打包…");

    const opts = options();
    try {
      const started = await sipApi.startChatVideo({
        prompt: input.prompt,
        title: input.title,
        sourceText: input.sourceText,
        sourceHtml: input.sourceHtml,
        contentKind: input.contentKind,
        images: input.images,
        aspectRatio: opts.aspectRatio,
        quality: opts.quality,
        fps: opts.fps,
        durationSec: opts.durationSec,
        enableTts: opts.enableTts,
        showSubtitles: opts.showSubtitles,
        bilingualSubtitles: opts.bilingualSubtitles,
        secondaryLang: opts.secondaryLang,
        creativeHint: opts.creativeHint,
        providerId: opts.providerId,
        model: opts.model,
      });

      const id = started.jobId;
      jobId.set(id);

      stopPolling();
      pollTimer = setInterval(async () => {
        try {
          const st = await sipApi.getChatVideoStatus(id);
          stageMessage.set(st.message || "正在生成讲解视频…");
          progress.set(typeof st.progress === "number" ? st.progress : 0.2);

          if (st.status === "done" && st.result) {
            stopPolling();
            busy.set(false);
            jobId.set(null);
            stageMessage.set("");
            progress.set(0);
            const md = serializeVideoArtifactBlock({
              ...st.result,
              prompt: input.prompt,
            });
            const sec = (st.result.elapsedMs / 1000).toFixed(1);
            const label = `${st.result.provider} · ${st.result.model} (${sec}s)`;
            input.onSuccess(md, label);
            notify(`讲解视频已生成（${st.result.archetype}），点击可播放或放大转发`);
          } else if (st.status === "error" || st.status === "cancelled") {
            stopPolling();
            busy.set(false);
            jobId.set(null);
            stageMessage.set("");
            progress.set(0);
            const errMsg = st.error || (st.status === "cancelled" ? "已取消视频生成" : "视频生成失败");
            if (st.status !== "cancelled") {
              input.onError(
                `视频生成失败：${errMsg}\n\n你可以在「设置 → AI 模型 → AI 讲解视频生成」中调整模型、清晰度或 TTS 配置。`
              );
              notify(`视频生成失败：${errMsg}`, "error");
            }
          }
        } catch (e) {
          stopPolling();
          busy.set(false);
          jobId.set(null);
          stageMessage.set("");
          progress.set(0);
          const msg = String(e).replace(/^Error:\s*/, "");
          input.onError(`查询视频进度失败：${msg}`);
          notify(`视频生成中断：${msg}`, "error");
        }
      }, 650);
    } catch (e) {
      busy.set(false);
      jobId.set(null);
      stageMessage.set("");
      progress.set(0);
      const msg = String(e).replace(/^Error:\s*/, "");
      input.onError(
        `视频生成启动失败：${msg}\n\n你可以在「设置 → AI 模型 → AI 讲解视频生成」中检查模型配置。`
      );
      notify(`视频生成失败：${msg}`, "error");
    }
  }

  return {
    busy,
    jobId,
    stageMessage,
    progress,
    popoverOpen,
    options,
    updateOptions,
    start,
    cancel,
  };
}
