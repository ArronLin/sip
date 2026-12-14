/**
 * [INPUT]: SelectionSettings 配置常用、更多和隐藏。 recognition 读取本机默认模型。SIP_ACCENT 提供品牌橙。depends on nsh primitives (AudioPlayer, cleanup, computed, signal, Text, View), Input from "nsh/base", sipApi, appStore, FONT_OPTIONS, Icons
 * [OUTPUT]: SettingsReadingSection 集中设置侧栏、默认双语显示模式与排印样式、以及选区工具。exports SettingsAsrSection (local + cloud audio recognition models), and SettingsTtsSection (read-aloud TTS engines with live audio preview)
 * [POS]: Reading/Subtitles, ASR Audio Models, and TTS Read-Aloud sections inside standalone SettingsView
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { COHERE_ID, recognition } from "../store/transcription";
import { SelectionSettings } from "./SelectionTools";
import { SIP_ACCENT } from "../utils/tokens";
import { AudioPlayer, cleanup, computed, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  activeChannel,
  activeTasks,
  notify,
  selectChannel,
  sipSettings,
  unifiedSettings,
  updateSipTypography,
} from "../store/appStore";
import { FONT_OPTIONS } from "../utils/fonts";
import {
  Check,
  Cloud,
  Columns2,
  Cpu,
  Download,
  Ico,
  Mic,
  Rows2,
  Square,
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
            ? "flex-row items-center gap-1.5 rounded-lg border border-transparent bg-[#181715] dark:bg-[#F5F4F2] hover:bg-[#2F2D2A] px-3 py-1.5 active:opacity-75"
            : "flex-row items-center gap-1.5 rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] bg-[#FAF9F7] dark:bg-[#141311] hover:bg-[#EFECE6] px-3 py-1.5 active:opacity-75"
        }
      >
        <If when={props.checked()}>
          <Ico icon={Check} size={11} class="text-emerald-300 dark:text-emerald-700" />
        </If>
        <Text
          class={
            props.checked()
              ? "text-[12px] font-medium text-[#FFFFFF] dark:text-[#1C1B18]"
              : "text-[12px] text-[#4A4741] dark:text-[#C5C0B6]"
          }
        >
          {props.label}
        </Text>
      </View>
    );
  }

  return (
    <View class="gap-5">
      {/* Typography Card */}
      <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-4">
        <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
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
                        ? "rounded-xl border border-transparent bg-[#181715] dark:bg-[#F5F4F2] hover:bg-[#2F2D2A] px-3.5 py-2 active:opacity-75"
                        : "rounded-xl border border-[#E2DFD7] dark:border-[#2E2C28] bg-[#FAF9F7] dark:bg-[#141311] hover:bg-[#EFECE6] px-3.5 py-2 active:opacity-75"
                    }
                  >
                  <Text
                    class={
                      active()
                        ? "text-[12px] font-medium text-[#FFFFFF] dark:text-[#1C1B18]"
                        : "text-[12px] text-[#4A4741] dark:text-[#C5C0B6]"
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
            <Text class="text-[11px] font-medium text-[#8A867E]">正文字号</Text>
            <View class="flex-row items-center gap-2">
              <View
                onPress={() => void updateSipTypography({ fontSize: Math.max(14, s().fontSize - 1) })}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] hover:bg-[#F4F3EF] dark:hover:bg-[#242320] active:opacity-75 px-3 py-1"
              >
                <Text class="text-[12px] text-[#1C1B18] dark:text-[#F5F2EB]">A-</Text>
              </View>
              <Text class="text-[12px] font-mono text-[#1C1B18] dark:text-[#F5F2EB]">
                {s().fontSize}px
              </Text>
              <View
                onPress={() => void updateSipTypography({ fontSize: Math.min(24, s().fontSize + 1) })}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] hover:bg-[#F4F3EF] dark:hover:bg-[#242320] active:opacity-75 px-3 py-1"
              >
                <Text class="text-[12px] text-[#1C1B18] dark:text-[#F5F2EB]">A+</Text>
              </View>
            </View>
          </View>

          <View class="gap-1.5">
            <Text class="text-[11px] font-medium text-[#8A867E]">字幕字号</Text>
            <View class="flex-row items-center gap-2">
              <View
                onPress={() =>
                  void updateSipTypography({
                    subtitleFontSize: Math.max(12, (s().subtitleFontSize || 15) - 1),
                  })
                }
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] hover:bg-[#F4F3EF] dark:hover:bg-[#242320] active:opacity-75 px-3 py-1"
              >
                <Text class="text-[12px] text-[#1C1B18] dark:text-[#F5F2EB]">A-</Text>
              </View>
              <Text class="text-[12px] font-mono text-[#1C1B18] dark:text-[#F5F2EB]">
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
                class="rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] hover:bg-[#F4F3EF] dark:hover:bg-[#242320] active:opacity-75 px-3 py-1"
              >
                <Text class="text-[12px] text-[#1C1B18] dark:text-[#F5F2EB]">A+</Text>
              </View>
            </View>
          </View>
        </View>
      </View>

      {/* Bilingual Subtitles & Workspace Layout */}
      <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-4">
        <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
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
            class="flex-row items-center gap-1.5 rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] bg-[#FAF9F7] dark:bg-[#141311] hover:bg-[#EFECE6] active:opacity-75 px-3 py-1.5"
          >
            <Ico icon={s().mediaLayout === "below" ? Rows2 : Columns2} size={12} class="text-[#5C5952]" />
            <Text class="text-[12px] text-[#4A4741] dark:text-[#C5C0B6]">
              布局：{s().mediaLayout === "below" ? "上播下字幕" : "左播右字幕"}
            </Text>
          </View>
        </View>
      </View>

      <View class="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#1A1917] p-5 gap-2">
        <SelectionSettings/>
      </View>

      {/* Sidebar & Stream Customization */}
      <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-3.5">
        <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
          侧栏与列表显示
        </Text>
        <View class="flex-row flex-wrap gap-2">
          <ToggleChip
            label="显示「金句」"
            checked={() => s().showHighlights}
            onToggle={() => void updateSipTypography({ showHighlights: !s().showHighlights })}
          />
          <ToggleChip
            label="显示「生词本」"
            checked={() => s().showVocab}
            onToggle={() => void updateSipTypography({ showVocab: !s().showVocab })}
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
            <Text class="text-[12px] font-medium text-[#4A4741] dark:text-[#CFCBC2]">
              外文默认显示模式
            </Text>
            <Text class="text-[11px] text-[#8E8A84]">
              阅读非中文文章或动态时默认套用，随时可用顶栏或按 T 切换
            </Text>
          </View>
          <View class="flex-row items-center gap-1 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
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
                        ? "rounded-md bg-white dark:bg-[#181715] border border-[#E5E2DA] dark:border-[#34312C] px-2.5 py-1"
                        : "rounded-md border border-transparent px-2.5 py-1 hover:opacity-85 active:opacity-75"
                    }
                  >
                    <Text
                      class={
                        active()
                          ? "text-[11.5px] font-medium text-[#181715] dark:text-[#F5F4F0]"
                          : "text-[11.5px] text-[#7A7670] dark:text-[#96928B]"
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
          <Text class="text-[12px] font-medium text-[#4A4741] dark:text-[#CFCBC2]">
            默认译文排印样式
          </Text>
          <View class="flex-row items-center gap-1 rounded-lg bg-[#F2EFE8] dark:bg-[#25231F] p-0.5">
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
                        ? "rounded-md bg-white dark:bg-[#181715] border border-[#E5E2DA] dark:border-[#34312C] px-2.5 py-1"
                        : "rounded-md border border-transparent px-2.5 py-1 hover:opacity-85 active:opacity-75"
                    }
                  >
                    <Text
                      class={
                        active()
                          ? "text-[11.5px] font-medium text-[#181715] dark:text-[#F5F4F0]"
                          : "text-[11.5px] text-[#7A7670] dark:text-[#96928B]"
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
              ? "flex-1 rounded-2xl border-2 border-[#E96F1A] bg-white dark:bg-[#1A1917] p-4 gap-1 active:opacity-80"
              : "flex-1 rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] hover:bg-[#FAF9F7] p-4 gap-1 active:opacity-80"
          }
        >
          <View class="flex-row items-center gap-2">
            <Ico icon={Cpu} size={15} class={SIP_ACCENT.icon} />
            <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
              本机离线模型
            </Text>
          </View>
          <Text class="text-[12px] text-[#7A766E]">
            下载后可离线使用
          </Text>
        </View>
        <View
          onPress={() => void saveAsrMode(selectedCloudAsr())}
          role="button"
          style={{ cursor: "pointer" }}
          class={
            asrEngine() !== "local"
              ? "flex-1 rounded-2xl border-2 border-[#E96F1A] bg-white dark:bg-[#1A1917] p-4 gap-1 active:opacity-80"
              : "flex-1 rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] hover:bg-[#FAF9F7] p-4 gap-1 active:opacity-80"
          }
        >
          <View class="flex-row items-center gap-2">
            <Ico icon={Cloud} size={15} class={SIP_ACCENT.icon} />
            <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
              云端加速识别
            </Text>
          </View>
          <Text class="text-[12px] text-[#7A766E]">
            速度更快，支持豆包、DeepSeek、Groq 等
          </Text>
        </View>
      </View>

      {/* Local Models List */}
      <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-3">
        <View class="flex-row items-center gap-2">
          <Ico icon={Mic} size={14} class={SIP_ACCENT.icon} />
          <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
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
                    ? "flex-row items-center justify-between rounded-xl border border-[#E96F1A]/50 bg-[#FAF6F0] dark:bg-[#221D18] px-4 py-3 gap-3"
                    : "flex-row items-center justify-between rounded-xl border border-[#ECEAE3] dark:border-[#262420] px-4 py-3 gap-3"
                }
              >
                <View
                  onPress={() => { if(m().installed) void saveAsrMode("local", m().id); }}
                  role="button"
                  class="flex-1 gap-0.5"
                >
                  <View class="flex-row items-center gap-2">
                    <Text class="text-[13px] font-semibold text-[#1C1B18] dark:text-[#F5F2EB]">
                      {m().name}
                    </Text>
                    <Text class="text-[11px] font-mono text-[#8A867E]">{m().sizeMb} MB</Text>
                    <If when={active()}>
                      <Text class="text-[10px] font-semibold text-[#AF490C] dark:text-[#FFA45C]">
                        当前选中
                      </Text>
                    </If>
                  </View>
                  <Text class="text-[12px] text-[#7A766E]">{m().note}</Text>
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
      <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-3.5">
        <Text class="text-[14px] font-semibold text-[#1C1B18] dark:text-[#F5F2EB]">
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
                      ? "flex-row items-center gap-1 rounded-lg bg-[#181715] dark:bg-[#F5F4F2] px-3 py-1.5"
                      : "flex-row items-center gap-1 rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] bg-[#FAF9F7] dark:bg-[#141311] px-3 py-1.5"
                  }
                >
                  <Text
                    class={
                      active()
                        ? "text-[12px] font-medium text-[#FFFFFF] dark:text-[#1C1B18]"
                        : "text-[12px] text-[#4A4741] dark:text-[#C5C0B6]"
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
          <View class="flex-1 rounded-lg border border-[#DDD9D0] dark:border-[#33312C] bg-[#FAF9F7] dark:bg-[#141311] px-3 py-2">
            <Input
              value={asrKeyInput()}
              masked
              placeholder={`输入 ${selectedCloudAsr()} 识别服务 API Key（留空则复用已有密钥）`}
              onChange={(e) => asrKeyInput.set(e.value)}
              class="text-[12px] text-[#1C1B18] dark:text-[#F5F2EB]"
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
      <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-4">
        <View class="flex-row items-center justify-between gap-2">
          <View class="flex-row items-center gap-2 flex-1">
            <Ico icon={Volume2} size={14} class={SIP_ACCENT.icon} />
            <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
              朗读引擎
            </Text>
            <Text class="text-[12px] text-[#8E8A84]">· 推荐免费的 Edge 在线语音</Text>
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
                      ? "flex-row items-center gap-1 rounded-lg bg-[#181715] dark:bg-[#F5F4F2] px-3 py-1.5"
                      : "flex-row items-center gap-1 rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] bg-[#FAF9F7] dark:bg-[#141311] px-3 py-1.5"
                  }
                >
                  <Text
                    class={
                      active()
                        ? "text-[12px] font-medium text-[#FFFFFF] dark:text-[#1C1B18]"
                        : "text-[12px] text-[#4A4741] dark:text-[#C5C0B6]"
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
        <View class="rounded-xl border border-[#ECEAE3] dark:border-[#262420] bg-[#FAF9F7] dark:bg-[#141311] p-4 gap-3">
          <Text class="text-[12px] font-semibold text-[#4A4741] dark:text-[#C5C0B6]">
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
                        ? "rounded-lg bg-[#E96F1A]/15 border border-[#E96F1A]/40 px-2.5 py-1"
                        : "rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] bg-white dark:bg-[#1C1B18] px-2.5 py-1"
                    }
                  >
                    <Text class="text-[11px] text-[#1C1B18] dark:text-[#F5F2EB]">{v().label}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>

          <View class="flex-row items-center gap-3">
            <View class="flex-1 gap-1">
              <Text class="text-[11px] text-[#8A867E]">自定义音色 ID</Text>
              <View class="rounded-lg border border-[#DDD9D0] dark:border-[#33312C] bg-white dark:bg-[#1A1917] px-3 py-1.5">
                <Input
                  value={selectedVoice()}
                  placeholder="输入音色 ID（支持复刻音色）"
                  onChange={(e) => selectedVoice.set(e.value)}
                  class="text-[12px] text-[#1C1B18] dark:text-[#F5F2EB]"
                />
              </View>
            </View>
            <View class="gap-1">
              <Text class="text-[11px] text-[#8A867E]">默认语速</Text>
              <View class="flex-row items-center gap-1">
                <Each of={[0.85, 1.0, 1.15, 1.3, 1.5]}>
                  {(r) => (
                    <View
                      onPress={() => ttsRate.set(r())}
                      role="button"
                      class={
                        ttsRate() === r()
                          ? "rounded-md bg-[#181715] dark:bg-[#F5F4F2] px-2 py-1"
                          : "rounded-md border border-[#E2DFD7] dark:border-[#2E2C28] bg-white dark:bg-[#1C1B18] px-2 py-1"
                      }
                    >
                      <Text
                        class={
                          ttsRate() === r()
                            ? "text-[11px] font-mono text-[#FFFFFF] dark:text-[#1C1B18]"
                            : "text-[11px] font-mono text-[#4A4741] dark:text-[#C5C0B6]"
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
              <Text class="text-[11px] text-[#8A867E]">
                朗读密钥
              </Text>
              <View class="rounded-lg border border-[#DDD9D0] dark:border-[#33312C] bg-white dark:bg-[#1A1917] px-3 py-1.5">
                <Input
                  value={ttsKeyInput()}
                  masked
                  placeholder="留空使用同名模型的密钥"
                  onChange={(e) => ttsKeyInput.set(e.value)}
                  class="text-[12px] text-[#1C1B18] dark:text-[#F5F2EB]"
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
