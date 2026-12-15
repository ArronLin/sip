/**
 * [INPUT]: recognition 读取本机默认模型。SIP_ACCENT 提供品牌橙。SettingsSegmentedTabs 切换转写与朗读子标签。depends on nsh primitives (AudioPlayer, cleanup, computed, effect, signal, Text, View), Input from "nsh/base", sipApi, appStore, Icons, SipButton
 * [OUTPUT]: exports SettingsVoicePanel (ASR + TTS sub-tabs), SettingsAsrSection, and SettingsTtsSection with proper state hydration and live preview
 * [POS]: Mounted as Settings › 语音与朗读 inside SettingsView
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { AudioPlayer, cleanup, computed, effect, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  activeTasks,
  notify,
  settingsSubTab,
  unifiedSettings,
} from "../store/appStore";
import { COHERE_ID, recognition } from "../store/transcription";
import { SIP_ACCENT } from "../utils/tokens";
import { Check, Cloud, Cpu, Download, Ico, Mic, Square, Volume2 } from "./Icons";
import { SettingsSegmentedTabs } from "./SettingsPrimitives";
import { SipButton } from "./SipButton";

const EDGE_VOICES = [
  { id: "zh-CN-YunxiNeural", label: "云希（男 · 沉稳播客感）" },
  { id: "zh-CN-XiaoxiaoNeural", label: "晓晓（女 · 自然清晰）" },
  { id: "zh-CN-YunjianNeural", label: "云健（男 · 纪录片旁白）" },
  { id: "zh-CN-XiaoyiNeural", label: "晓伊（女 · 温和叙事）" },
  { id: "en-US-AndrewMultilingualNeural", label: "Andrew（多语 · 英文原声）" },
];

const DOUBAO_VOICES = [
  { id: "zh_female_vv_uranus_bigtts", label: "Vivi（自然女声 2.0）" },
  { id: "zh_male_taocheng_uranus_bigtts", label: "陶诚（沉稳男声 2.0）" },
  { id: "zh_female_xiaohe_uranus_bigtts", label: "小何（亲切女声 2.0）" },
];

const OPENAI_VOICES = [
  { id: "alloy", label: "Alloy" },
  { id: "ash", label: "Ash" },
  { id: "coral", label: "Coral" },
  { id: "nova", label: "Nova" },
  { id: "sage", label: "Sage" },
];

export function SettingsAsrSection() {
  const sub = computed(() => (unifiedSettings()?.subcast ?? {}) as Record<string, unknown>);
  const asrEngine = computed(() =>
    unifiedSettings()?.useCohere
      ? "local"
      : (typeof sub().asrEngine === "string" && sub().asrEngine) || "local"
  );
  const asrModel = computed(() => recognition(unifiedSettings(), "local").model);
  const selectedCloudAsr = signal(asrEngine() === "local" ? "doubao" : String(asrEngine()));
  const asrKeyInput = signal("");
  const saving = signal(false);

  effect(() => {
    const eng = asrEngine();
    if (eng !== "local") {
      selectedCloudAsr.set(String(eng));
    }
  });

  async function saveAsrMode(engine: string, model?: string) {
    const u = unifiedSettings();
    if (!u) return;
    try {
      const local = engine === "local" ? model || asrModel() : undefined;
      const saved = await sipApi.saveSettings(
        local === COHERE_ID
          ? { useCohere: true }
          : {
              useCohere: false,
              subcast: { ...u.subcast, asrEngine: engine, ...(local ? { asrModel: local } : {}) },
            }
      );
      unifiedSettings.set(saved);
      const choice = recognition(saved);
      notify(choice.unavailable ? "请先配置云端服务，当前使用" + choice.label : "已选择" + choice.label);
    } catch (e) {
      notify("保存失败：" + String(e), "error");
    }
  }

  async function saveCloudAsrKey() {
    const u = unifiedSettings();
    if (!u || saving()) return;
    saving.set(true);
    try {
      const id = selectedCloudAsr();
      const payload: Parameters<typeof sipApi.saveSettings>[0] = {
        useCohere: false,
        subcast: { ...u.subcast, asrEngine: id },
      };
      if (asrKeyInput().trim()) {
        payload.apiKey = { provider: `asr.${id}`, key: asrKeyInput().trim() };
      }
      const saved = await sipApi.saveSettings(payload);
      unifiedSettings.set(saved);
      asrKeyInput.set("");
      notify(`云端语音识别服务（${id}）配置已保存`);
    } catch (e) {
      notify(`保存失败：${String(e)}`, "error");
    } finally {
      saving.set(false);
    }
  }

  async function triggerModelDownload(modelId: string) {
    try {
      await sipApi.downloadAsrModel(modelId);
      notify("正在下载模型，完成后可选择使用");
    } catch (e) {
      notify(`下载启动失败：${String(e)}`, "error");
    }
  }

  return (
    <View class="gap-5">
      {/* Mode Switch Cards */}
      <View class="flex-row gap-3">
        <View
          onPress={() => void saveAsrMode("local")}
          role="button"
          style={{ cursor: "pointer" }}
          class={
            asrEngine() === "local"
              ? "flex-1 rounded-2xl border-2 border-sip-dot bg-card p-4 gap-1 active:opacity-80"
              : "flex-1 rounded-2xl border-2 border-border bg-card hover:bg-accent p-4 gap-1 active:opacity-80"
          }
        >
          <View class="flex-row items-center gap-2">
            <Ico icon={Cpu} size={15} class={SIP_ACCENT.icon} />
            <Text class="text-[14px] font-semibold text-foreground">本机离线模型</Text>
          </View>
          <Text class="text-[12px] text-muted-foreground">下载后可离线使用</Text>
        </View>
        <View
          onPress={() => void saveAsrMode(selectedCloudAsr())}
          role="button"
          style={{ cursor: "pointer" }}
          class={
            asrEngine() !== "local"
              ? "flex-1 rounded-2xl border-2 border-sip-dot bg-card p-4 gap-1 active:opacity-80"
              : "flex-1 rounded-2xl border-2 border-border bg-card hover:bg-accent p-4 gap-1 active:opacity-80"
          }
        >
          <View class="flex-row items-center gap-2">
            <Ico icon={Cloud} size={15} class={SIP_ACCENT.icon} />
            <Text class="text-[14px] font-semibold text-foreground">云端加速识别</Text>
          </View>
          <Text class="text-[12px] text-muted-foreground">
            速度更快，支持豆包、DeepSeek、Groq 等
          </Text>
        </View>
      </View>

      {/* Local Models List */}
      <View class="rounded-2xl border border-border bg-card p-5 gap-3">
        <View class="flex-row items-center gap-2">
          <Ico icon={Mic} size={14} class={SIP_ACCENT.icon} />
          <Text class="text-[14px] font-semibold text-foreground">本机模型库</Text>
        </View>
        <Each of={unifiedSettings()?.localModels ?? []}>
          {(m) => {
            const active = () => m().installed && asrEngine() === "local" && asrModel() === m().id;
            const task = () => activeTasks().find((t) => t.id === "model:" + m().id && !t.done);
            return (
              <View
                class={
                  active()
                    ? "flex-row items-center justify-between rounded-xl border border-sip-dot/50 bg-sip-dot/10 px-4 py-3 gap-3"
                    : "flex-row items-center justify-between rounded-xl border border-border px-4 py-3 gap-3"
                }
              >
                <View
                  onPress={() => {
                    if (m().installed) void saveAsrMode("local", m().id);
                  }}
                  role="button"
                  style={{ cursor: m().installed ? "pointer" : "default" }}
                  class="flex-1 gap-0.5"
                >
                  <View class="flex-row items-center gap-2">
                    <Text class="text-[13px] font-semibold text-foreground">{m().name}</Text>
                    <Text class="text-[11px] font-mono text-muted-foreground">{m().sizeMb} MB</Text>
                    <If when={active()}>
                      <Text class="text-[10px] font-semibold text-sip-accent">当前选中</Text>
                    </If>
                  </View>
                  <Text class="text-[12px] text-muted-foreground">{m().note}</Text>
                </View>
                <If
                  when={m().installed}
                  else={
                    <SipButton
                      label="下载"
                      loading={() => Boolean(task())}
                      loadingLabel={
                        task()?.stage === "checking"
                          ? "校验中"
                          : `下载 ${Math.floor((task()?.progress || 0) * 100)}%`
                      }
                      icon={Download}
                      size="xs"
                      variant="secondary"
                      onPress={() => triggerModelDownload(m().id)}
                    />
                  }
                >
                  <View class="flex-row items-center gap-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-1">
                    <Ico icon={Check} size={12} class="text-emerald-700 dark:text-emerald-400" />
                    <Text class="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      已就绪
                    </Text>
                  </View>
                </If>
              </View>
            );
          }}
        </Each>
      </View>

      {/* Cloud ASR Services */}
      <View class="rounded-2xl border border-border bg-card p-5 gap-3.5">
        <Text class="text-[14px] font-semibold text-foreground">云端语音识别服务配置</Text>
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={unifiedSettings()?.asrPresets ?? []}>
            {(a) => {
              const active = () => selectedCloudAsr() === a().id;
              return (
                <View
                  onPress={() => selectedCloudAsr.set(a().id)}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class={
                    active()
                      ? "flex-row items-center justify-center gap-1 rounded-lg border border-transparent bg-primary px-3 py-1.5 active:opacity-75"
                      : "flex-row items-center justify-center gap-1 rounded-lg border border-border bg-sidebar hover:bg-accent px-3 py-1.5 active:opacity-75"
                  }
                >
                  <Text
                    class={
                      active()
                        ? "text-[12px] font-medium text-primary-foreground"
                        : "text-[12px] text-muted-foreground"
                    }
                  >
                    {a().name}
                  </Text>
                  <If when={a().hasKey}>
                    <Ico
                      icon={Check}
                      size={11}
                      class={active() ? "text-emerald-300" : "text-emerald-600"}
                    />
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
        <View class="flex-row items-center gap-2">
          <View class="flex-1 rounded-lg border border-border bg-sidebar px-3 py-2">
            <Input
              value={asrKeyInput()}
              masked
              placeholder={`输入 ${selectedCloudAsr()} 识别服务 API Key（留空则复用已有密钥）`}
              onChange={(e) => asrKeyInput.set(e.value)}
              class="text-[12px] text-foreground"
            />
          </View>
          <SipButton
            label="保存并启用"
            loadingLabel="保存中…"
            size="md"
            variant="primary"
            loading={saving}
            onPress={saveCloudAsrKey}
          />
        </View>
      </View>
    </View>
  );
}

export function SettingsTtsSection() {
  const sub = computed(() => (unifiedSettings()?.subcast ?? {}) as Record<string, unknown>);
  const selectedEngine = signal<string>("edge");
  const selectedVoice = signal<string>("zh-CN-YunxiNeural");
  const ttsRate = signal<number>(1.0);
  const ttsKeyInput = signal("");
  const previewBusy = signal(false);
  const playingPreview = signal(false);
  const saving = signal(false);
  let hydrated = false;

  effect(() => {
    const s = sub();
    if (hydrated || !unifiedSettings()) return;
    hydrated = true;
    const eng = typeof s.ttsEngine === "string" && s.ttsEngine ? s.ttsEngine : "edge";
    selectedEngine.set(eng);
    const ttsServices = (s.ttsServices as Record<string, Record<string, unknown>> | undefined) ?? {};
    const savedVoice =
      (typeof ttsServices[eng]?.voice === "string" && String(ttsServices[eng].voice)) ||
      (typeof s.ttsVoice === "string" && s.ttsVoice) ||
      unifiedSettings()?.ttsPresets?.find((t) => t.id === eng)?.voice ||
      "zh-CN-YunxiNeural";
    selectedVoice.set(savedVoice);
    if (typeof s.ttsRate === "number" && s.ttsRate > 0) {
      ttsRate.set(s.ttsRate);
    }
  });

  let previewAudio: AudioPlayer | null = null;

  function stopPreview() {
    if (previewAudio) {
      try {
        previewAudio.pause();
        previewAudio.dispose();
      } catch {
        // ignore
      }
      previewAudio = null;
    }
    playingPreview.set(false);
  }

  cleanup(() => stopPreview());

  const activePreset = computed(() =>
    unifiedSettings()?.ttsPresets?.find((t) => t.id === selectedEngine())
  );

  const voiceSuggestions = computed(() => {
    const id = selectedEngine();
    if (id === "edge") return EDGE_VOICES;
    if (id === "doubao") return DOUBAO_VOICES;
    if (id === "openai" || id === "custom") return OPENAI_VOICES;
    const def = activePreset()?.voice;
    return def ? [{ id: def, label: `默认音色 (${def})` }] : [];
  });

  function pickEngine(id: string) {
    selectedEngine.set(id);
    const ttsServices = (sub().ttsServices as Record<string, Record<string, unknown>> | undefined) ?? {};
    const savedVoice = ttsServices[id]?.voice;
    const p = unifiedSettings()?.ttsPresets?.find((t) => t.id === id);
    if (typeof savedVoice === "string" && savedVoice) {
      selectedVoice.set(savedVoice);
    } else if (p?.voice) {
      selectedVoice.set(p.voice);
    }
    ttsKeyInput.set("");
  }

  async function saveTtsSettings() {
    const u = unifiedSettings();
    if (!u || saving()) return;
    saving.set(true);
    try {
      const id = selectedEngine();
      const prevServices =
        (u.subcast.ttsServices as Record<string, Record<string, unknown>>) ?? {};
      const nextSubcast = {
        ...u.subcast,
        ttsEngine: id,
        ttsVoice: selectedVoice().trim(),
        ttsRate: ttsRate(),
        ttsServices: {
          ...prevServices,
          [id]: {
            ...(prevServices[id] ?? {}),
            voice: selectedVoice().trim(),
          },
        },
      };
      const payload: Parameters<typeof sipApi.saveSettings>[0] = { subcast: nextSubcast };
      if (ttsKeyInput().trim()) {
        payload.apiKey = { provider: `tts.${id}`, key: ttsKeyInput().trim() };
      }
      const saved = await sipApi.saveSettings(payload);
      unifiedSettings.set(saved);
      ttsKeyInput.set("");
      notify(`朗读引擎已保存（${activePreset()?.name ?? id}）`);
    } catch (e) {
      notify(`保存朗读设置失败：${String(e)}`, "error");
    } finally {
      saving.set(false);
    }
  }

  async function runPreview() {
    if (playingPreview()) {
      stopPreview();
      return;
    }
    if (previewBusy()) return;
    previewBusy.set(true);
    try {
      const p = activePreset();
      const res = await sipApi.ttsPreview({
        engine: selectedEngine(),
        protocol: p?.protocol,
        voice: selectedVoice().trim() || p?.voice,
        model: p?.model,
        baseUrl: p?.baseUrl,
        resource: p?.resource ?? undefined,
        rate: ttsRate(),
      });
      stopPreview();
      const fileUrl = res.path.startsWith("file://") ? res.path : `file://${res.path}`;
      previewAudio = new AudioPlayer(fileUrl, { rate: 1 });
      previewAudio.on("end", () => playingPreview.set(false));
      previewAudio.on("error", () => playingPreview.set(false));
      await previewAudio.play();
      playingPreview.set(true);
    } catch (e) {
      notify(`朗读试听失败：${String(e)}`, "error");
    } finally {
      previewBusy.set(false);
    }
  }

  return (
    <View class="gap-5">
      <View class="rounded-2xl border border-border bg-card p-5 gap-4">
        <View class="flex-row items-center justify-between gap-2">
          <View class="flex-row items-center gap-2 flex-1">
            <Ico icon={Volume2} size={14} class={SIP_ACCENT.icon} />
            <Text class="text-[14px] font-semibold text-foreground">朗读引擎</Text>
            <Text class="text-[12px] text-muted-foreground">· 推荐免费的 Edge 在线语音</Text>
          </View>
          <SipButton
            label={() => (playingPreview() ? "停止试听" : "试听朗读")}
            loadingLabel="合成中…"
            icon={playingPreview() ? Square : Volume2}
            size="sm"
            variant={() => (playingPreview() ? "accent" : "primary")}
            loading={previewBusy}
            onPress={runPreview}
          />
        </View>

        {/* Engine Chips */}
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={unifiedSettings()?.ttsPresets ?? []}>
            {(t) => {
              const active = () => selectedEngine() === t().id;
              return (
                <View
                  onPress={() => pickEngine(t().id)}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class={
                    active()
                      ? "flex-row items-center justify-center gap-1 rounded-lg border border-transparent bg-primary px-3 py-1.5 active:opacity-75"
                      : "flex-row items-center justify-center gap-1 rounded-lg border border-border bg-sidebar hover:bg-accent px-3 py-1.5 active:opacity-75"
                  }
                >
                  <Text
                    class={
                      active()
                        ? "text-[12px] font-medium text-primary-foreground"
                        : "text-[12px] text-muted-foreground"
                    }
                  >
                    {t().name}
                  </Text>
                  <If when={!t().needsKey || t().hasKey}>
                    <Ico
                      icon={Check}
                      size={11}
                      class={active() ? "text-emerald-300" : "text-emerald-600"}
                    />
                  </If>
                </View>
              );
            }}
          </Each>
        </View>

        {/* Voice Selection */}
        <View class="rounded-xl border border-border bg-sidebar p-4 gap-3">
          <Text class="text-[12px] font-semibold text-muted-foreground">
            音色与语速（{activePreset()?.name ?? selectedEngine()}）
          </Text>

          <If when={voiceSuggestions().length > 0}>
            <View class="flex-row flex-wrap gap-1.5">
              <Each of={voiceSuggestions()}>
                {(v) => (
                  <View
                    onPress={() => selectedVoice.set(v().id)}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      selectedVoice() === v().id
                        ? "rounded-lg bg-sip-dot/12 border border-sip-dot/40 px-2.5 py-1 active:opacity-75"
                        : "rounded-lg border border-border bg-card hover:bg-accent px-2.5 py-1 active:opacity-75"
                    }
                  >
                    <Text class="text-[11px] text-foreground">{v().label}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>

          <View class="flex-row items-center gap-3">
            <View class="flex-1 gap-1">
              <Text class="text-[11px] text-muted-foreground">自定义音色 ID</Text>
              <View class="rounded-lg border border-border bg-card px-3 py-1.5">
                <Input
                  value={selectedVoice()}
                  placeholder="输入音色 ID（支持复刻音色）"
                  onChange={(e) => selectedVoice.set(e.value)}
                  class="text-[12px] text-foreground"
                />
              </View>
            </View>
            <View class="gap-1">
              <Text class="text-[11px] text-muted-foreground">默认语速</Text>
              <View class="flex-row items-center gap-1">
                <Each of={[0.85, 1.0, 1.15, 1.3, 1.5]}>
                  {(r) => (
                    <View
                      onPress={() => ttsRate.set(r())}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        ttsRate() === r()
                          ? "rounded-md border border-transparent bg-primary px-2 py-1 items-center justify-center active:opacity-75"
                          : "rounded-md border border-border bg-card hover:bg-accent px-2 py-1 items-center justify-center active:opacity-75"
                      }
                    >
                      <Text
                        class={
                          ttsRate() === r()
                            ? "text-[11px] font-mono text-primary-foreground"
                            : "text-[11px] font-mono text-muted-foreground"
                        }
                      >
                        {r()}x
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </View>

          <If when={Boolean(activePreset()?.needsKey)}>
            <View class="gap-1">
              <Text class="text-[11px] text-muted-foreground">朗读密钥</Text>
              <View class="rounded-lg border border-border bg-card px-3 py-1.5">
                <Input
                  value={ttsKeyInput()}
                  masked
                  placeholder="留空使用同名模型的密钥"
                  onChange={(e) => ttsKeyInput.set(e.value)}
                  class="text-[12px] text-foreground"
                />
              </View>
            </View>
          </If>

          <View class="flex-row justify-end">
            <SipButton
              label="保存朗读设置"
              loadingLabel="保存中…"
              size="md"
              variant="primary"
              loading={saving}
              onPress={saveTtsSettings}
            />
          </View>
        </View>
      </View>
    </View>
  );
}

export function SettingsVoicePanel() {
  const activeTab = () => (settingsSubTab() === "tts" ? "tts" : "asr");

  return (
    <View class="gap-4">
      <SettingsSegmentedTabs
        tabs={[
          { id: "asr", label: "语音识别（转写）" },
          { id: "tts", label: "朗读与音色（TTS）" },
        ]}
        value={activeTab}
        onChange={(id) => settingsSubTab.set(id)}
      />

      <If when={activeTab() === "tts"} else={<SettingsAsrSection />}>
        <SettingsTtsSection />
      </If>
    </View>
  );
}
