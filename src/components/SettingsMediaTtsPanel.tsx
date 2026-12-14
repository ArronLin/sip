/**
 * [INPUT]: SelectionSettings 配置常用、更多和隐藏。 recognition 读取本机默认模型。SIP_ACCENT 与 SIP_THEMES 提供外观与主题预设。depends on nsh primitives (AudioPlayer, cleanup, colorScheme, computed, signal, Text, View), Input from "nsh/base", sipApi, appStore, FONT_OPTIONS, Icons
 * [OUTPUT]: SettingsReadingSection 集中设置「外观与主题」（5 套四字主题与浅/深/系统切换）、侧栏五大功能显隐（金句/生词本/X书签/学习统计/动态开关）、默认双语显示模式与排印样式、以及选区工具。exports SettingsAsrSection (local + cloud audio recognition models), and SettingsTtsSection (read-aloud TTS engines with live audio preview)
 * [POS]: Reading/Subtitles, ASR Audio Models, and TTS Read-Aloud sections inside standalone SettingsView
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { COHERE_ID, recognition } from "../store/transcription";
import { SelectionSettings } from "./SelectionTools";
import { getSipTheme, SIP_ACCENT, SIP_THEMES } from "../utils/tokens";
import { AudioPlayer, cleanup, colorScheme, computed, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  activeChannel,
  activeColorMode,
  activeTasks,
  activeThemeId,
  notify,
  selectChannel,
  setAppColorMode,
  setAppTheme,
  sipSettings,
  unifiedSettings,
  updateSipTypography,
} from "../store/appStore";
import type { SipColorMode } from "../types";
import { FONT_OPTIONS } from "../utils/fonts";
import {
  Check,
  Cloud,
  Columns2,
  Cpu,
  Download,
  Ico,
  Mic,
  Monitor,
  Moon,
  Palette,
  Rows2,
  Square,
  Sun,
  Volume2,
} from "./Icons";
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

export function SettingsReadingSection() {
  const s = sipSettings;

  function ToggleChip(props: { testID?:string; label: string; checked: () => boolean; onToggle: () => void }) {
    return (
      <View
        testID={props.testID}
        onPress={props.onToggle}
        role="button"
        style={{ cursor: "pointer" }}
        class={
          props.checked()
            ? "flex-row items-center gap-1.5 rounded-lg border border-transparent bg-primary hover:bg-[#2F2D2A] px-3 py-1.5 active:opacity-75"
            : "flex-row items-center gap-1.5 rounded-lg border border-border bg-sidebar hover:bg-accent px-3 py-1.5 active:opacity-75"
        }
      >
        <If when={props.checked()}>
          <Ico icon={Check} size={11} class="text-emerald-300 dark:text-emerald-700" />
        </If>
        <Text
          class={
            props.checked()
              ? "text-[12px] font-medium text-primary-foreground"
              : "text-[12px] text-muted-foreground"
          }
        >
          {props.label}
        </Text>
      </View>
    );
  }

  return (
    <View class="gap-5">
      {/* Appearance & Theme Card */}
      <View
        testID="settings-appearance-card"
        class="rounded-2xl border border-border bg-card p-5 gap-4"
      >
        <View class="flex-row flex-wrap items-center justify-between gap-3">
          <View class="flex-row items-center gap-2">
            <Ico icon={Palette} size={15} class={SIP_ACCENT.icon} />
            <Text class="text-[14px] font-semibold text-foreground">外观与主题</Text>
            <Text testID="appearance-status-text" class="text-[11.5px] text-muted-foreground">
              {`· ${getSipTheme(activeThemeId()).name} · ${
                activeColorMode() === "dark"
                  ? "深色"
                  : activeColorMode() === "light"
                    ? "浅色"
                    : `跟随系统（${colorScheme() === "dark" ? "深色" : "浅色"}）`
              }`}
            </Text>
          </View>
          <View class="flex-row items-center gap-1 rounded-lg bg-muted p-0.5">
            <Each
              of={[
                { id: "system" as SipColorMode, label: "跟随系统", icon: Monitor },
                { id: "light" as SipColorMode, label: "浅色", icon: Sun },
                { id: "dark" as SipColorMode, label: "深色", icon: Moon },
              ]}
            >
              {(m) => {
                const active = () => activeColorMode() === m().id;
                return (
                  <View
                    testID={`appearance-mode-${m().id}`}
                    onPress={() => void setAppColorMode(m().id)}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      active()
                        ? "flex-row items-center gap-1.5 rounded-md bg-background border border-border px-2.5 py-1 active:opacity-75"
                        : "flex-row items-center gap-1.5 rounded-md border border-transparent px-2.5 py-1 hover:bg-accent active:opacity-75"
                    }
                  >
                    <Ico
                      icon={m().icon}
                      size={12}
                      class={active() ? "text-foreground" : "text-muted-foreground"}
                    />
                    <Text
                      class={
                        active()
                          ? "text-[11.5px] font-medium text-foreground"
                          : "text-[11.5px] text-muted-foreground"
                      }
                    >
                      {m().label}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>

        <View class="flex-row flex-wrap gap-2.5">
          <Each of={SIP_THEMES}>
            {(t) => {
              const active = () => activeThemeId() === t().id;
              const pal = () => t()[colorScheme()];
              return (
                <View
                  testID={`theme-card-${t().id}`}
                  onPress={() => void setAppTheme(t().id)}
                  role="button"
                  style={{ width: 224, cursor: "pointer" }}
                  class={
                    active()
                      ? "rounded-xl border border-sip-dot bg-card p-3 gap-2 active:opacity-80"
                      : "rounded-xl border border-border bg-background hover:bg-secondary p-3 gap-2 active:opacity-80"
                  }
                >
                  <View class="flex-row items-center justify-between gap-2">
                    <View class="flex-row items-center gap-1">
                      <View
                        class="w-3.5 h-3.5 rounded-full border"
                        style={{ backgroundColor: pal().paper, borderColor: pal().border }}
                      />
                      <View
                        class="w-3.5 h-3.5 rounded-full border"
                        style={{ backgroundColor: pal().list, borderColor: pal().border }}
                      />
                      <View
                        class="w-3.5 h-3.5 rounded-full"
                        style={{ backgroundColor: pal().border }}
                      />
                      <View
                        class="w-3.5 h-3.5 rounded-full"
                        style={{ backgroundColor: pal().accentDot }}
                      />
                    </View>
                    <Text
                      class={
                        active()
                          ? `text-[10.5px] font-medium ${SIP_ACCENT.text}`
                          : t().isDefault
                            ? "text-[10px] font-medium text-muted-foreground"
                            : "text-[10px] text-transparent"
                      }
                    >
                      {active() ? "✓ 使用中" : t().isDefault ? "默认" : " "}
                    </Text>
                  </View>
                  <View class="gap-0.5">
                    <View class="flex-row items-center gap-1.5">
                      <Text class="text-[13px] font-semibold text-foreground">{t().name}</Text>
                      <Text class="text-[10.5px] text-muted-foreground">{t().subtitle}</Text>
                    </View>
                    <Text class="line-clamp-1 text-[11px] text-muted-foreground">
                      {t().description}
                    </Text>
                  </View>
                </View>
              );
            }}
          </Each>
        </View>
      </View>

      {/* Typography Card */}
      <View class="rounded-2xl border border-border bg-card p-5 gap-4">
        <Text class="text-[14px] font-semibold text-foreground">
          正文排版与字体
        </Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={FONT_OPTIONS}>
            {(f) => {
              const active = () => s().fontFamily === f().id;
              return (
                  <View
                    onPress={() => void updateSipTypography({ fontFamily: f().id })}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      active()
                        ? "rounded-xl border border-transparent bg-primary hover:opacity-90 px-3.5 py-2 items-center justify-center active:opacity-75"
                        : "rounded-xl border border-border bg-sidebar hover:bg-accent px-3.5 py-2 items-center justify-center active:opacity-75"
                    }
                  >
                  <Text
                    class={
                      active()
                        ? "text-[12px] font-medium text-primary-foreground"
                        : "text-[12px] text-muted-foreground"
                    }
                  >
                    {f().label}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>

        <View class="flex-row flex-wrap gap-6 pt-1">
          <View class="gap-1.5">
            <Text class="text-[11px] font-medium text-muted-foreground">正文字号</Text>
            <View class="flex-row items-center gap-2">
              <View
                onPress={() => void updateSipTypography({ fontSize: Math.max(14, s().fontSize - 1) })}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg border border-border hover:bg-accent active:opacity-75 px-3 py-1"
              >
                <Text class="text-[12px] text-foreground">A-</Text>
              </View>
              <Text class="text-[12px] font-mono text-foreground">
                {s().fontSize}px
              </Text>
              <View
                onPress={() => void updateSipTypography({ fontSize: Math.min(24, s().fontSize + 1) })}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg border border-border hover:bg-accent active:opacity-75 px-3 py-1"
              >
                <Text class="text-[12px] text-foreground">A+</Text>
              </View>
            </View>
          </View>

          <View class="gap-1.5">
            <Text class="text-[11px] font-medium text-muted-foreground">字幕字号</Text>
            <View class="flex-row items-center gap-2">
              <View
                onPress={() =>
                  void updateSipTypography({
                    subtitleFontSize: Math.max(12, (s().subtitleFontSize || 15) - 1),
                  })
                }
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg border border-border hover:bg-accent active:opacity-75 px-3 py-1"
              >
                <Text class="text-[12px] text-foreground">A-</Text>
              </View>
              <Text class="text-[12px] font-mono text-foreground">
                {s().subtitleFontSize || 15}px
              </Text>
              <View
                onPress={() =>
                  void updateSipTypography({
                    subtitleFontSize: Math.min(22, (s().subtitleFontSize || 15) + 1),
                  })
                }
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg border border-border hover:bg-accent active:opacity-75 px-3 py-1"
              >
                <Text class="text-[12px] text-foreground">A+</Text>
              </View>
            </View>
          </View>
        </View>
      </View>

      {/* Bilingual Subtitles & Workspace Layout */}
      <View class="rounded-2xl border border-border bg-card p-5 gap-4">
        <Text class="text-[14px] font-semibold text-foreground">
          双语字幕与布局
        </Text>
        <View class="flex-row flex-wrap gap-2">
          <ToggleChip
            label="画面叠加双语字幕"
            checked={() => s().videoSubtitleOverlay !== false}
            onToggle={() =>
              void updateSipTypography({
                videoSubtitleOverlay: !(s().videoSubtitleOverlay !== false),
              })
            }
          />
          <ToggleChip
            label="中文在上"
            checked={() => s().subtitleOrder !== "orig-first"}
            onToggle={() =>
              void updateSipTypography({
                subtitleOrder: s().subtitleOrder === "orig-first" ? "zh-first" : "orig-first",
              })
            }
          />
          <View
            onPress={() =>
              void updateSipTypography({
                mediaLayout: s().mediaLayout === "below" ? "side" : "below",
              })
            }
            role="button"
            style={{ cursor: "pointer" }}
            class="flex-row items-center gap-1.5 rounded-lg border border-border bg-sidebar hover:bg-accent active:opacity-75 px-3 py-1.5"
          >
            <Ico icon={s().mediaLayout === "below" ? Rows2 : Columns2} size={12} class="text-muted-foreground" />
            <Text class="text-[12px] text-muted-foreground">
              布局：{s().mediaLayout === "below" ? "上播下字幕" : "左播右字幕"}
            </Text>
          </View>
        </View>
      </View>

      <View class="rounded-2xl border border-border bg-card p-5 gap-2">
        <SelectionSettings/>
      </View>

      {/* Sidebar & Stream Customization */}
      <View class="rounded-2xl border border-border bg-card p-5 gap-3.5">
        <Text class="text-[14px] font-semibold text-foreground">
          侧栏与列表显示
        </Text>
        <View class="flex-row flex-wrap gap-2">
          <ToggleChip
            testID="toggle-show-highlights"
            label="显示「金句」"
            checked={() => s().showHighlights}
            onToggle={() => {
              const next = !s().showHighlights;
              void updateSipTypography({ showHighlights: next });
              if (!next && activeChannel().mode === "highlights") {
                void selectChannel({ mode: "qiaomu", label: "今日精选" });
              }
            }}
          />
          <ToggleChip
            testID="toggle-show-vocab"
            label="显示「生词本」"
            checked={() => s().showVocab}
            onToggle={() => {
              const next = !s().showVocab;
              void updateSipTypography({ showVocab: next });
              if (!next && activeChannel().mode === "vocab") {
                void selectChannel({ mode: "qiaomu", label: "今日精选" });
              }
            }}
          />
          <ToggleChip
            testID="toggle-show-x-bookmarks"
            label="显示「X 书签」"
            checked={() => s().showXBookmarks !== false}
            onToggle={() => {
              const next = !(s().showXBookmarks !== false);
              void updateSipTypography({ showXBookmarks: next });
              if (!next && activeChannel().mode === "x_bookmarks") {
                void selectChannel({ mode: "qiaomu", label: "今日精选" });
              }
            }}
          />
          <ToggleChip
            testID="toggle-show-stats"
            label="显示「学习统计」"
            checked={() => s().showStats !== false}
            onToggle={() => {
              const next = !(s().showStats !== false);
              void updateSipTypography({ showStats: next });
              if (!next && activeChannel().mode === "stats") {
                void selectChannel({ mode: "qiaomu", label: "今日精选" });
              }
            }}
          />
          <ToggleChip
            testID="toggle-show-social"
            label="启用「动态」（X / 微博 / RSSHub）"
            checked={() => s().showSocial !== false}
            onToggle={() => {
              const next = !(s().showSocial !== false);
              void updateSipTypography({ showSocial: next });
              if (!next && activeChannel().mode === "social") {
                void selectChannel({ mode: "qiaomu", label: "今日精选" });
              }
            }}
          />
          <ToggleChip
            label="列表显示缩略图"
            checked={() => s().showThumbnails}
            onToggle={() => void updateSipTypography({ showThumbnails: !s().showThumbnails })}
          />
          <ToggleChip
            label="列表显示摘要"
            checked={() => s().showSummary}
            onToggle={() => void updateSipTypography({ showSummary: !s().showSummary })}
          />
          <ToggleChip
            label="紧凑列表密度"
            checked={() => s().listDensity === "compact"}
            onToggle={() =>
              void updateSipTypography({
                listDensity: s().listDensity === "compact" ? "comfortable" : "compact",
              })
            }
          />
        </View>
      </View>

      {/* Default Foreign-Language Bilingual Mode & Translation Style (Read-Frog inspired) */}
      <View class="pt-3 border-t border-[#ECE9E1] dark:border-[#24231F] gap-2.5">
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="gap-0.5">
            <Text class="text-[12px] font-medium text-muted-foreground">
              外文默认显示模式
            </Text>
            <Text class="text-[11px] text-muted-foreground">
              阅读非中文文章或动态时默认套用，随时可用顶栏或按 T 切换
            </Text>
          </View>
          <View class="flex-row items-center gap-1 rounded-lg bg-muted p-0.5">
            <Each
              of={[
                { id: "bilingual" as const, label: "双语对照" },
                { id: "zh" as const, label: "仅中文" },
                { id: "orig" as const, label: "仅原文" },
              ]}
            >
              {(opt) => {
                const curMode = () =>
                  s().bilingualDefaultMode ?? (s().autoBilingual === false ? "orig" : "bilingual");
                const active = () => curMode() === opt().id;
                return (
                  <View
                    testID={opt().id === "bilingual" ? "toggle-auto-bilingual" : `default-bilingual-${opt().id}`}
                    onPress={() =>
                      void updateSipTypography({
                        bilingualDefaultMode: opt().id,
                        autoBilingual: opt().id !== "orig",
                      })
                    }
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      active()
                        ? "rounded-md bg-card border border-border px-2.5 py-1"
                        : "rounded-md border border-transparent px-2.5 py-1 hover:opacity-85 active:opacity-75"
                    }
                  >
                    <Text
                      class={
                        active()
                          ? "text-[11.5px] font-medium text-foreground"
                          : "text-[11.5px] text-muted-foreground"
                      }
                    >
                      {opt().label}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>

        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <Text class="text-[12px] font-medium text-muted-foreground">
            默认译文排印样式
          </Text>
          <View class="flex-row items-center gap-1 rounded-lg bg-muted p-0.5">
            <Each
              of={[
                { id: "subtle" as const, label: "雅致纯排" },
                { id: "tint" as const, label: "温润批注" },
                { id: "paper" as const, label: "柔纸微底" },
                { id: "blur" as const, label: "学习遮罩" },
              ]}
            >
              {(opt) => {
                const active = () => (s().bilingualStyle ?? "subtle") === opt().id;
                return (
                  <View
                    onPress={() => void updateSipTypography({ bilingualStyle: opt().id })}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      active()
                        ? "rounded-md bg-card border border-border px-2.5 py-1"
                        : "rounded-md border border-transparent px-2.5 py-1 hover:opacity-85 active:opacity-75"
                    }
                  >
                    <Text
                      class={
                        active()
                          ? "text-[11.5px] font-medium text-foreground"
                          : "text-[11.5px] text-muted-foreground"
                      }
                    >
                      {opt().label}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      </View>
    </View>
  );
}

export function SettingsAsrSection() {
  const sub = computed(() => (unifiedSettings()?.subcast ?? {}) as Record<string, unknown>);
  const asrEngine = computed(
    () => unifiedSettings()?.useCohere ? "local" : (typeof sub().asrEngine === "string" && sub().asrEngine) || "local"
  );
  const asrModel = computed(
    () => recognition(unifiedSettings(),"local").model
  );
  const selectedCloudAsr = signal(asrEngine()==="local"?"doubao":String(asrEngine()));
  const asrKeyInput = signal("");
  const saving = signal(false);

  async function saveAsrMode(engine: string, model?: string) {
    const u = unifiedSettings();
    if (!u) return;
    try {
      const local = engine === "local" ? model || asrModel() : undefined;
      const saved = await sipApi.saveSettings(local === COHERE_ID ? { useCohere:true } : {
        useCohere:false,
        subcast:{ ...u.subcast, asrEngine:engine, ...(local ? {asrModel:local} : {}) },
      });
      unifiedSettings.set(saved);
      const choice = recognition(saved);
      notify(choice.unavailable ? "请先配置云端服务，当前使用"+choice.label : "已选择"+choice.label);
    } catch(e) { notify("保存失败："+String(e),"error"); }
  }

  async function saveCloudAsrKey() {
    const u = unifiedSettings();
    if (!u || saving()) return;
    saving.set(true);
    try {
      const id = selectedCloudAsr();
      const payload: Parameters<typeof sipApi.saveSettings>[0] = {
        useCohere:false,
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
              : "flex-1 rounded-2xl border border-border bg-card hover:bg-accent p-4 gap-1 active:opacity-80"
          }
        >
          <View class="flex-row items-center gap-2">
            <Ico icon={Cpu} size={15} class={SIP_ACCENT.icon} />
            <Text class="text-[14px] font-semibold text-foreground">
              本机离线模型
            </Text>
          </View>
          <Text class="text-[12px] text-muted-foreground">
            下载后可离线使用
          </Text>
        </View>
        <View
          onPress={() => void saveAsrMode(selectedCloudAsr())}
          role="button"
          style={{ cursor: "pointer" }}
          class={
            asrEngine() !== "local"
              ? "flex-1 rounded-2xl border-2 border-sip-dot bg-card p-4 gap-1 active:opacity-80"
              : "flex-1 rounded-2xl border border-border bg-card hover:bg-accent p-4 gap-1 active:opacity-80"
          }
        >
          <View class="flex-row items-center gap-2">
            <Ico icon={Cloud} size={15} class={SIP_ACCENT.icon} />
            <Text class="text-[14px] font-semibold text-foreground">
              云端加速识别
            </Text>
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
          <Text class="text-[14px] font-semibold text-foreground">
            本机模型库
          </Text>
        </View>
        <Each of={unifiedSettings()?.localModels ?? []}>
          {(m) => {
            const active = () => m().installed && asrEngine() === "local" && asrModel() === m().id;
            const task = () => activeTasks().find(t=>t.id==="model:"+m().id && !t.done);
            return (
              <View
                class={
                  active()
                    ? "flex-row items-center justify-between rounded-xl border border-sip-dot/50 bg-sip-dot/10 px-4 py-3 gap-3"
                    : "flex-row items-center justify-between rounded-xl border border-border px-4 py-3 gap-3"
                }
              >
                <View
                  onPress={() => { if(m().installed) void saveAsrMode("local", m().id); }}
                  role="button"
                  class="flex-1 gap-0.5"
                >
                  <View class="flex-row items-center gap-2">
                    <Text class="text-[13px] font-semibold text-foreground">
                      {m().name}
                    </Text>
                    <Text class="text-[11px] font-mono text-muted-foreground">{m().sizeMb} MB</Text>
                    <If when={active()}>
                      <Text class="text-[10px] font-semibold text-sip-accent">
                        当前选中
                      </Text>
                    </If>
                  </View>
                  <Text class="text-[12px] text-muted-foreground">{m().note}</Text>
                </View>
                <If
                  when={m().installed}
                  else={
                    <SipButton
                      label="下载"
                      loading={()=>Boolean(task())}
                      loadingLabel={task()?.stage==="checking"?"校验中":`下载 ${Math.floor((task()?.progress||0)*100)}%`}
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
        <Text class="text-[14px] font-semibold text-foreground">
          云端语音识别服务配置
        </Text>
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={unifiedSettings()?.asrPresets ?? []}>
            {(a) => {
              const active = () => selectedCloudAsr() === a().id;
              return (
                <View
                  onPress={() => selectedCloudAsr.set(a().id)}
                  role="button"
                  class={
                    active()
                      ? "flex-row items-center justify-center gap-1 rounded-lg border border-transparent bg-primary px-3 py-1.5"
                      : "flex-row items-center justify-center gap-1 rounded-lg border border-border bg-sidebar px-3 py-1.5"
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
                    <Ico icon={Check} size={11} class={active() ? "text-emerald-300" : "text-emerald-600"} />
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
    const p = unifiedSettings()?.ttsPresets?.find((t) => t.id === id);
    if (p?.voice) selectedVoice.set(p.voice);
    ttsKeyInput.set("");
  }

  async function saveTtsSettings() {
    const u = unifiedSettings();
    if (!u || saving()) return;
    saving.set(true);
    try {
      const id = selectedEngine();
      const prevServices =
        ((u.subcast.ttsServices as Record<string, Record<string, unknown>>) ?? {});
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
            <Text class="text-[14px] font-semibold text-foreground">
              朗读引擎
            </Text>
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
                  class={
                    active()
                      ? "flex-row items-center justify-center gap-1 rounded-lg border border-transparent bg-primary px-3 py-1.5"
                      : "flex-row items-center justify-center gap-1 rounded-lg border border-border bg-sidebar px-3 py-1.5"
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
                    <Ico icon={Check} size={11} class={active() ? "text-emerald-300" : "text-emerald-600"} />
                  </If>
                </View>
              );
            }}
          </Each>
        </View>

        {/* Voice Selection */}
        <View class="rounded-xl border border-border bg-sidebar p-4 gap-3">
          <Text class="text-[12px] font-semibold text-muted-foreground">
            音色与语速（{String(sub().ttsEngine || "edge")}）
          </Text>

          <If when={voiceSuggestions().length > 0}>
            <View class="flex-row flex-wrap gap-1.5">
              <Each of={voiceSuggestions()}>
                {(v) => (
                  <View
                    onPress={() => selectedVoice.set(v().id)}
                    role="button"
                    class={
                      selectedVoice() === v().id
                        ? "rounded-lg bg-sip-dot/12 border border-sip-dot/40 px-2.5 py-1"
                        : "rounded-lg border border-border bg-card px-2.5 py-1"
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
                      class={
                        ttsRate() === r()
                          ? "rounded-md border border-transparent bg-primary px-2 py-1 items-center justify-center"
                          : "rounded-md border border-border bg-card px-2 py-1 items-center justify-center"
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
              <Text class="text-[11px] text-muted-foreground">
                朗读密钥
              </Text>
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
