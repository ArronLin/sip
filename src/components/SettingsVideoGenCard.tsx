/**
 * [INPUT]: SIP_ACCENT from "../utils/tokens", nsh primitives, Input from "nsh/base", sipApi, appStore (unifiedSettings, notify), videoArtifacts presets, Icons, SipButton
 * [OUTPUT]: exports SettingsVideoGenCard for configuring AI explainer video generation model routing (Agent CLI / API, e.g. Astra 6.3), aspect ratio, duration, resolution/FPS, TTS voiceover & bilingual subtitles, and creative style diversity
 * [POS]: Mounted inside SettingsAiPanel and SettingsAiScenarios right below SettingsImageGenCard
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, effect, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import { notify, unifiedSettings } from "../store/appStore";
import { SIP_ACCENT } from "../utils/tokens";
import {
  VIDEO_ASPECT_RATIOS,
  VIDEO_CREATIVE_STYLES,
  VIDEO_DURATION_PRESETS,
  type VideoAspectRatio,
  type VideoQuality,
} from "../utils/videoArtifacts";
import { Clapperboard, Ico, Volume2 } from "./Icons";
import { SipButton } from "./SipButton";

const SECONDARY_LANGS = ["English", "日本語", "한국어", "Français"] as const;

export function SettingsVideoGenCard() {
  const sub = computed(() => (unifiedSettings()?.subcast ?? {}) as Record<string, unknown>);
  const providers = computed(() => {
    const raw = (sub().providers ?? {}) as Record<string, Record<string, unknown>>;
    return Object.entries(raw)
      .filter(([, cfg]) => cfg && typeof cfg === "object")
      .map(([id, cfg]) => ({
        id,
        name: typeof cfg.name === "string" && cfg.name.trim() ? cfg.name.trim() : id,
        model: typeof cfg.model === "string" ? cfg.model.trim() : "",
        protocol: typeof cfg.protocol === "string" ? cfg.protocol : "",
      }));
  });

  const videoProvider = signal("");
  const videoModel = signal("");
  const aspectRatio = signal<VideoAspectRatio>("9:16");
  const quality = signal<VideoQuality>("720p");
  const fps = signal<24 | 30>(24);
  const durationSec = signal(0);
  const enableTts = signal(true);
  const showSubtitles = signal(true);
  const bilingualSubtitles = signal(true);
  const secondaryLang = signal("English");
  const creativeStyle = signal("auto");
  const enableKeyArt = signal(true);
  const enableVlmCritique = signal(true);

  const saving = signal(false);
  const savedDone = signal(false);

  let hydrated = false;
  effect(() => {
    const s = sub();
    if (hydrated || !unifiedSettings()) return;
    hydrated = true;
    videoProvider.set(typeof s.videoProvider === "string" ? s.videoProvider : "");
    videoModel.set(typeof s.videoModel === "string" ? s.videoModel : "");
    const r = typeof s.videoAspectRatio === "string" ? s.videoAspectRatio : "9:16";
    aspectRatio.set(r === "3:4" || r === "16:9" || r === "1:1" ? r : "9:16");
    quality.set(s.videoQuality === "1080p" ? "1080p" : "720p");
    fps.set(s.videoFps === 30 ? 30 : 24);
    if (typeof s.videoDurationSec === "number" && Number.isFinite(s.videoDurationSec)) {
      durationSec.set(s.videoDurationSec <= 0 ? 0 : s.videoDurationSec);
    }
    enableTts.set(typeof s.videoEnableTts === "boolean" ? s.videoEnableTts : true);
    showSubtitles.set(typeof s.videoShowSubtitles === "boolean" ? s.videoShowSubtitles : true);
    bilingualSubtitles.set(
      typeof s.videoBilingualSubtitles === "boolean" ? s.videoBilingualSubtitles : true
    );
    if (typeof s.videoSecondaryLang === "string" && s.videoSecondaryLang.trim()) {
      secondaryLang.set(s.videoSecondaryLang.trim());
    }
    if (typeof s.videoCreativeStyle === "string" && s.videoCreativeStyle.trim()) {
      creativeStyle.set(s.videoCreativeStyle.trim());
    }
    enableKeyArt.set(typeof s.videoEnableKeyArt === "boolean" ? s.videoEnableKeyArt : true);
    enableVlmCritique.set(
      typeof s.videoEnableVlmCritique === "boolean" ? s.videoEnableVlmCritique : true
    );
  });

  const activeTtsSummary = computed(() => {
    const s = sub();
    const eng = typeof s.ttsEngine === "string" && s.ttsEngine ? s.ttsEngine : "system";
    const voice = typeof s.ttsVoice === "string" && s.ttsVoice ? s.ttsVoice : "默认音色";
    return `${eng} · ${voice}`;
  });

  async function saveVideoConfig() {
    const u = unifiedSettings();
    if (!u || saving()) return;
    saving.set(true);
    try {
      const patchSub: Record<string, unknown> = {
        ...u.subcast,
        videoProvider: videoProvider().trim(),
        videoModel: videoModel().trim(),
        videoAspectRatio: aspectRatio(),
        videoQuality: quality(),
        videoFps: fps(),
        videoDurationSec: durationSec(),
        videoEnableTts: enableTts(),
        videoShowSubtitles: showSubtitles(),
        videoBilingualSubtitles: bilingualSubtitles(),
        videoSecondaryLang: secondaryLang(),
        videoCreativeStyle: creativeStyle(),
        videoEnableKeyArt: enableKeyArt(),
        videoEnableVlmCritique: enableVlmCritique(),
      };
      const saved = await sipApi.saveSettings({ subcast: patchSub });
      unifiedSettings.set(saved);
      savedDone.set(true);
      setTimeout(() => savedDone.set(false), 2200);
      notify("AI 讲解视频配置已保存");
    } catch (e) {
      notify(`保存视频配置失败：${String(e)}`, "error");
    } finally {
      saving.set(false);
    }
  }

  return (
    <View class="rounded-2xl border border-border bg-card p-5 gap-4">
      <View class="flex-row items-center justify-between gap-2">
        <View class="flex-row items-center gap-2">
          <Ico icon={Clapperboard} size={15} class={SIP_ACCENT.icon} />
          <Text class="text-[14px] font-semibold text-foreground">
            AI 讲解视频生成（纯客户端 MP4）
          </Text>
        </View>
        <Text class="text-[11px] text-muted-foreground">
          HTML/SVG 自由创意舞台 · 原生硬件编码 · 可直接转发小红书/微信
        </Text>
      </View>

      {/* 模型路由 */}
      <View class="gap-2">
        <Text class="text-[12px] font-medium text-foreground">创意导演与舞台模型</Text>
        <View class="flex-row flex-wrap gap-1.5">
          <View
            role="button"
            style={{ cursor: "pointer" }}
            class={
              videoProvider() === ""
                ? "px-2.5 py-1.5 rounded-lg border border-primary/50 bg-primary/10 active:opacity-75"
                : "px-2.5 py-1.5 rounded-lg border border-border/70 bg-secondary/30 hover:bg-secondary/60 active:opacity-75"
            }
            onPress={() => {
              videoProvider.set("");
              videoModel.set("");
            }}
          >
            <Text class="text-[12px] font-medium text-foreground">跟随当前对话模型（默认）</Text>
          </View>
          <Each of={providers()}>
            {(p) => (
              <View
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  videoProvider() === p().id
                    ? "px-2.5 py-1.5 rounded-lg border border-primary/50 bg-primary/10 active:opacity-75"
                    : "px-2.5 py-1.5 rounded-lg border border-border/70 bg-secondary/30 hover:bg-secondary/60 active:opacity-75"
                }
                onPress={() => {
                  videoProvider.set(p().id);
                  if (p().model) videoModel.set(p().model);
                }}
              >
                <Text class="text-[12px] font-medium text-foreground">
                  {p().name}
                  {p().protocol === "cli" ? " · CLI" : ""}
                </Text>
              </View>
            )}
          </Each>
        </View>
        <If when={Boolean(videoProvider())}>
          <View class="flex-row items-center gap-2 mt-1">
            <Text class="text-[11px] text-muted-foreground shrink-0">指定模型（可选）：</Text>
            <View class="flex-1 rounded-lg border border-border bg-background px-2.5 py-1">
              <Input
                value={videoModel()}
                onChange={(e) => videoModel.set(e.value)}
                placeholder="留空则使用该服务默认模型（如 Astra 6.3）"
                class="text-[12px] text-foreground"
              />
            </View>
          </View>
        </If>
      </View>

      {/* 画幅比例 + 时长 + 清晰度帧率 */}
      <View class="gap-3 pt-2 border-t border-border/50">
        <View class="gap-1.5">
          <Text class="text-[12px] font-medium text-foreground">默认画幅比例</Text>
          <View class="flex-row flex-wrap gap-1.5">
            {VIDEO_ASPECT_RATIOS.map((r) => (
              <View
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  aspectRatio() === r.id
                    ? "px-3 py-1.5 rounded-lg border border-primary/50 bg-primary/10 active:opacity-75"
                    : "px-3 py-1.5 rounded-lg border border-border/70 bg-secondary/30 hover:bg-secondary/60 active:opacity-75"
                }
                onPress={() => aspectRatio.set(r.id)}
              >
                <Text class="text-[12px] font-medium text-foreground">{r.label}</Text>
                <Text class="text-[10px] text-muted-foreground">{r.hint}</Text>
              </View>
            ))}
          </View>
        </View>

        <View class="flex-row flex-wrap items-center gap-4">
          <View class="gap-1.5">
            <Text class="text-[12px] font-medium text-foreground">默认时长</Text>
            <View class="flex-row gap-1.5">
              {VIDEO_DURATION_PRESETS.map((d) => (
                <View
                  role="button"
                  style={{ cursor: "pointer" }}
                  class={
                    durationSec() === d.sec
                      ? "px-2.5 py-1 rounded-lg border border-primary/50 bg-primary/10 active:opacity-75"
                      : "px-2.5 py-1 rounded-lg border border-border/70 bg-secondary/30 hover:bg-secondary/60 active:opacity-75"
                  }
                  onPress={() => durationSec.set(d.sec)}
                >
                  <Text class="text-[11px] font-medium text-foreground">{d.label}</Text>
                </View>
              ))}
            </View>
          </View>

          <View class="gap-1.5">
            <Text class="text-[12px] font-medium text-foreground">画质与帧率</Text>
            <View class="flex-row gap-1.5">
              {(["720p", "1080p"] as const).map((q) => (
                <View
                  role="button"
                  style={{ cursor: "pointer" }}
                  class={
                    quality() === q
                      ? "px-2.5 py-1 rounded-lg border border-primary/50 bg-primary/10 active:opacity-75"
                      : "px-2.5 py-1 rounded-lg border border-border/70 bg-secondary/30 hover:bg-secondary/60 active:opacity-75"
                  }
                  onPress={() => quality.set(q)}
                >
                  <Text class="text-[11px] font-medium text-foreground">
                    {q === "720p" ? "720p 极速" : "1080p 超清"}
                  </Text>
                </View>
              ))}
              {([24, 30] as const).map((f) => (
                <View
                  role="button"
                  style={{ cursor: "pointer" }}
                  class={
                    fps() === f
                      ? "px-2.5 py-1 rounded-lg border border-primary/50 bg-primary/10 active:opacity-75"
                      : "px-2.5 py-1 rounded-lg border border-border/70 bg-secondary/30 hover:bg-secondary/60 active:opacity-75"
                  }
                  onPress={() => fps.set(f)}
                >
                  <Text class="text-[11px] font-medium text-foreground">{f}fps</Text>
                </View>
              ))}
            </View>
          </View>
        </View>
      </View>

      {/* 声音与双语字幕 */}
      <View class="gap-2.5 pt-2 border-t border-border/50">
        <View class="flex-row items-center justify-between">
          <View class="flex-row items-center gap-1.5">
            <Ico icon={Volume2} size={13} class={SIP_ACCENT.icon} />
            <Text class="text-[12px] font-medium text-foreground">配音与双语字幕</Text>
          </View>
          <Text class="text-[11px] text-muted-foreground">
            {`复用朗读语音：${activeTtsSummary()}`}
          </Text>
        </View>
        <View class="flex-row flex-wrap items-center gap-2">
          <View
            role="button"
            style={{ cursor: "pointer" }}
            class={
              enableTts()
                ? "px-3 py-1.5 rounded-lg border border-primary/50 bg-primary/10 active:opacity-75"
                : "px-3 py-1.5 rounded-lg border border-border/70 bg-secondary/30 hover:bg-secondary/60 active:opacity-75"
            }
            onPress={() => enableTts.set(!enableTts())}
          >
            <Text class="text-[12px] font-medium text-foreground">
              {enableTts() ? "✓ 开启 TTS 配音" : "静音模式（仅动效+文字）"}
            </Text>
          </View>
          <View
            role="button"
            style={{ cursor: "pointer" }}
            class={
              showSubtitles()
                ? "px-3 py-1.5 rounded-lg border border-primary/50 bg-primary/10 active:opacity-75"
                : "px-3 py-1.5 rounded-lg border border-border/70 bg-secondary/30 hover:bg-secondary/60 active:opacity-75"
            }
            onPress={() => showSubtitles.set(!showSubtitles())}
          >
            <Text class="text-[12px] font-medium text-foreground">
              {showSubtitles() ? "✓ 显示字幕" : "隐藏字幕"}
            </Text>
          </View>
          <If when={showSubtitles()}>
            <View
              role="button"
              style={{ cursor: "pointer" }}
              class={
                bilingualSubtitles()
                  ? "px-3 py-1.5 rounded-lg border border-primary/50 bg-primary/10 active:opacity-75"
                  : "px-3 py-1.5 rounded-lg border border-border/70 bg-secondary/30 hover:bg-secondary/60 active:opacity-75"
              }
              onPress={() => bilingualSubtitles.set(!bilingualSubtitles())}
            >
              <Text class="text-[12px] font-medium text-foreground">
                {bilingualSubtitles() ? "✓ 双语字幕" : "仅中文单语字幕"}
              </Text>
            </View>
          </If>
          <If when={showSubtitles() && bilingualSubtitles()}>
            <View class="flex-row items-center gap-1">
              {SECONDARY_LANGS.map((lang) => (
                <View
                  role="button"
                  style={{ cursor: "pointer" }}
                  class={
                    secondaryLang() === lang
                      ? "px-2 py-1 rounded-md border border-primary/50 bg-primary/10 active:opacity-75"
                      : "px-2 py-1 rounded-md border border-border/60 bg-secondary/25 hover:bg-secondary/50 active:opacity-75"
                  }
                  onPress={() => secondaryLang.set(lang)}
                >
                  <Text class="text-[11px] text-foreground">{lang}</Text>
                </View>
              ))}
            </View>
          </If>
          <View
            role="button"
            style={{ cursor: "pointer" }}
            class={
              enableKeyArt()
                ? "px-3 py-1.5 rounded-lg border border-primary/50 bg-primary/10 active:opacity-75"
                : "px-3 py-1.5 rounded-lg border border-border/70 bg-secondary/30 hover:bg-secondary/60 active:opacity-75"
            }
            onPress={() => enableKeyArt.set(!enableKeyArt())}
          >
            <Text class="text-[12px] font-medium text-foreground">
              {enableKeyArt() ? "✓ 核心镜 AI 原创主视觉插画" : "仅使用纯代码 SVG/原图"}
            </Text>
          </View>
          <View
            role="button"
            style={{ cursor: "pointer" }}
            class={
              enableVlmCritique()
                ? "px-3 py-1.5 rounded-lg border border-primary/50 bg-primary/10 active:opacity-75"
                : "px-3 py-1.5 rounded-lg border border-border/70 bg-secondary/30 hover:bg-secondary/60 active:opacity-75"
            }
            onPress={() => enableVlmCritique.set(!enableVlmCritique())}
          >
            <Text class="text-[12px] font-medium text-foreground">
              {enableVlmCritique() ? "✓ 离屏接触表 AI 视觉审稿" : "关闭视觉审稿（仅 DOM 体检）"}
            </Text>
          </View>
        </View>
      </View>

      {/* 默认创意策略 */}
      <View class="gap-1.5 pt-2 border-t border-border/50">
        <Text class="text-[12px] font-medium text-foreground">
          默认创意与叙事策略（每次自动规避最近 5 条重复套路）
        </Text>
        <View class="flex-row flex-wrap gap-1.5">
          {VIDEO_CREATIVE_STYLES.map((st) => (
            <View
              role="button"
              style={{ cursor: "pointer" }}
              class={
                creativeStyle() === st.id
                  ? "px-2.5 py-1.5 rounded-lg border border-primary/50 bg-primary/10 active:opacity-75"
                  : "px-2.5 py-1.5 rounded-lg border border-border/70 bg-secondary/30 hover:bg-secondary/60 active:opacity-75"
              }
              onPress={() => creativeStyle.set(st.id)}
            >
              <Text class="text-[12px] font-medium text-foreground">{st.label}</Text>
            </View>
          ))}
        </View>
      </View>

      <View class="flex-row items-center justify-end gap-2 pt-1">
        <SipButton
          label="保存视频配置"
          loadingLabel="保存中…"
          doneLabel="✓ 已保存视频配置"
          variant="primary"
          size="sm"
          loading={() => saving()}
          done={() => savedDone()}
          onPress={() => void saveVideoConfig()}
        />
      </View>
    </View>
  );
}
