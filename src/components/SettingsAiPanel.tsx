/**
 * [INPUT]: SIP_ACCENT 提供品牌橙。SettingsAiAgents 管理本机 CLI Agent 并发与模型档位。SettingsAiScenarios 提供多场景模型分配。normalizeModelId 归一化模型 ID。depends on nsh primitives, Input from "nsh/base", sipApi, appStore, Icons, SipButton, ProviderModelCatalog
 * [OUTPUT]: exports SettingsAiPanel full SubCast-grade AI Models, Cloud/Local Providers, Scenario Routing & Automation preferences panel
 * [POS]: AI section inside the standalone SettingsView
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { SIP_ACCENT } from "../utils/tokens";
import { computed, effect, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  localAgents,
  notify,
  settingsSubTab,
  sipSettings,
  switchChatModel,
  unifiedSettings,
  updateSipTypography,
} from "../store/appStore";
import {
  Check,
  Cpu,
  Feather,
  Ico,
  SlidersHorizontal,
} from "./Icons";
import { normalizeModelId, ProviderModelCatalog } from "./ProviderModelCatalog";
import { SettingsAiAgents } from "./SettingsAiAgents";
import { SettingsAiScenarios } from "./SettingsAiScenarios";
import { SettingsSegmentedTabs, SettingsSwitchRow, splitModelId } from "./SettingsPrimitives";
import { SipButton } from "./SipButton";

export function SettingsAiPanel() {
  const selectedProvider = signal("deepseek");
  const apiKeyInput = signal("");
  const customBaseUrl = signal("");
  const customModel = signal("");
  const savingMode = signal<"none" | "save" | "default" | "deepseek">("none");
  const savedDoneMode = signal<"none" | "save" | "default" | "deepseek">("none");
  const testingId = signal<string | null>(null);
  const cloudTestResult = signal<{ ok: boolean; text: string } | null>(null);

  let doneTimer: ReturnType<typeof setTimeout> | null = null;
  function flashDone(mode: "save" | "default" | "deepseek") {
    savedDoneMode.set(mode);
    if (doneTimer) clearTimeout(doneTimer);
    doneTimer = setTimeout(() => savedDoneMode.set("none"), 2600);
  }

  const sub = computed(() => (unifiedSettings()?.subcast ?? {}) as Record<string, unknown>);
  const activeProv = computed(() =>
    unifiedSettings()?.providers?.find((p) => p.id === selectedProvider())
  );

  let hydrated = false;
  effect(() => {
    const u = unifiedSettings();
    if (hydrated || !u) return;
    hydrated = true;
    const rawDef = sub().defaultProvider;
    const defId = typeof rawDef === "string" && rawDef ? rawDef : "deepseek";
    const initId = u.providers?.some((p) => p.id === defId) ? defId : (u.providers?.[0]?.id ?? "deepseek");
    selectProv(initId);
  });

  const activeTab = () => {
    const cur = settingsSubTab();
    return cur === "scenarios" || cur === "automation" ? cur : "engines";
  };

  const defaultSummary = computed(() => {
    const rawDp = sub().defaultProvider;
    const dp = typeof rawDp === "string" && rawDp ? rawDp : "deepseek";
    const rawDm = sub().defaultModel;
    const dm = typeof rawDm === "string" ? rawDm : "";
    if (dp.startsWith("cli-")) {
      const ag = localAgents().find((a) => a.id === dp);
      const provs = (sub().providers as Record<string, Record<string, unknown>> | undefined) ?? {};
      const agM = typeof provs[dp]?.model === "string" ? String(provs[dp].model) : "";
      const m = dm || agM;
      return `${ag?.name || dp.replace(/^cli-/, "")}${m ? ` · ${splitModelId(m).shortName}` : "（本机 Agent）"}`;
    }
    const prov = unifiedSettings()?.providers?.find((p) => p.id === dp);
    const m = dm || prov?.model || "";
    return `${prov?.name || dp}${m ? ` · ${splitModelId(m).shortName}` : ""}`;
  });

  const readyCloudCount = computed(
    () => (unifiedSettings()?.providers ?? []).filter((p) => p.hasKey || !p.needsKey).length
  );

  function selectProv(id: string) {
    selectedProvider.set(id);
    apiKeyInput.set("");
    cloudTestResult.set(null);
    const p = unifiedSettings()?.providers?.find((x) => x.id === id);
    const savedProvs = (sub().providers as Record<string, Record<string, unknown>> | undefined) ?? {};
    const saved = savedProvs[id] ?? {};
    customBaseUrl.set(
      (typeof saved.baseUrl === "string" && saved.baseUrl) || p?.baseUrl || ""
    );
    customModel.set((typeof saved.model === "string" && saved.model) || p?.model || "");
  }

  async function saveProvider(setAsDefault: boolean) {
    const u = unifiedSettings();
    if (!u || savingMode() !== "none") return;
    const mode = setAsDefault ? "default" : "save";
    savingMode.set(mode);
    try {
      const pid = selectedProvider();
      const prevProvs =
        ((u.subcast.providers as Record<string, Record<string, unknown>>) ?? {});
      const prevOne = prevProvs[pid] ?? {};
      const chosenModel = normalizeModelId(pid, customModel().trim() || activeProv()?.model || "");
      const prevModelsRaw = Array.isArray(prevOne.models)
        ? (prevOne.models as unknown[]).filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        : (activeProv()?.models ?? []);
      const prevModels = Array.from(new Set(prevModelsRaw.map((m) => normalizeModelId(pid, m)).filter(Boolean)));
      const nextModels =
        chosenModel && !prevModels.includes(chosenModel)
          ? [...prevModels, chosenModel]
          : prevModels;
      const nextSubcast: Record<string, unknown> = {
        ...u.subcast,
        providers: {
          ...prevProvs,
          [pid]: {
            ...prevOne,
            id: pid,
            baseUrl: customBaseUrl().trim() || activeProv()?.baseUrl || "",
            model: chosenModel,
            models: nextModels,
          },
        },
      };
      if (setAsDefault) {
        nextSubcast.defaultProvider = pid;
        nextSubcast.chatProvider = pid;
        nextSubcast.chatModel = chosenModel;
      }
      const payload: Parameters<typeof sipApi.saveSettings>[0] = { subcast: nextSubcast };
      if (apiKeyInput().trim() !== "") {
        payload.apiKey = { provider: pid, key: apiKeyInput().trim() };
      }
      const saved = await sipApi.saveSettings(payload);
      unifiedSettings.set(saved);
      apiKeyInput.set("");
      if (setAsDefault) {
        await switchChatModel(pid, customModel().trim() || activeProv()?.model || "");
      }
      flashDone(mode);
      notify(
        setAsDefault
          ? `已保存并设为默认（${activeProv()?.name ?? pid}）`
          : `已保存 ${activeProv()?.name ?? pid} 配置`
      );
    } catch (e) {
      notify(`保存失败：${String(e)}`, "error");
    } finally {
      savingMode.set("none");
    }
  }

  async function updateProviderModels(nextModels: string[], setAsCurrentModel?: string) {
    const u = unifiedSettings();
    if (!u) return;
    const pid = selectedProvider();
    const prevProvs =
      ((u.subcast.providers as Record<string, Record<string, unknown>>) ?? {});
    const prevOne = prevProvs[pid] ?? {};
    const deduped = Array.from(new Set(nextModels.map((m) => normalizeModelId(pid, m)).filter(Boolean)));
    const nextModelVal = normalizeModelId(pid, setAsCurrentModel ?? (customModel().trim() || activeProv()?.model || ""));
    const nextSubcast: Record<string, unknown> = {
      ...u.subcast,
      providers: {
        ...prevProvs,
        [pid]: {
          ...prevOne,
          id: pid,
          baseUrl: customBaseUrl().trim() || activeProv()?.baseUrl || "",
          model: nextModelVal,
          models: deduped,
        },
      },
    };
    try {
      const saved = await sipApi.saveSettings({ subcast: nextSubcast });
      unifiedSettings.set(saved);
      if (setAsCurrentModel) {
        customModel.set(setAsCurrentModel);
        notify(`已选用并添加模型：${setAsCurrentModel}`);
      } else {
        notify(`已更新 ${activeProv()?.name ?? pid} 常用模型列表（${deduped.length} 个）`);
      }
    } catch (e) {
      notify(`保存模型列表失败：${String(e)}`, "error");
    }
  }

  async function applyDeepSeekEverywhere() {
    const u = unifiedSettings();
    if (!u || savingMode() !== "none") return;
    savingMode.set("deepseek");
    try {
      const prevTts =
        ((u.subcast.ttsServices as Record<string, Record<string, unknown>>) ?? {});
      const prevDsVoice =
        typeof prevTts.deepseek?.voice === "string" && prevTts.deepseek.voice.trim()
          ? prevTts.deepseek.voice.trim()
          : "stella";
      const deepseekVoice = prevDsVoice === "tide" ? "tide" : "stella";
      const saved = await sipApi.saveSettings({
        subcast: {
          ...u.subcast,
          defaultProvider: "deepseek",
          defaultModel: "",
          chatProvider: "deepseek",
          chatModel: "",
          guideProvider: "",
          translateProvider: "",
          translateMode: "auto",
          asrEngine: "deepseek",
          ttsEngine: "deepseek",
          ttsVoice: deepseekVoice,
          ttsServices: {
            ...prevTts,
            deepseek: {
              ...(prevTts.deepseek ?? {}),
              voice: deepseekVoice,
            },
          },
        },
      });
      unifiedSettings.set(saved);
      await switchChatModel("deepseek", "");
      flashDone("deepseek");
      notify("已一键切换全局问答、导读、精翻、转写与朗读为 DeepSeek");
    } catch (e) {
      notify(`切换失败：${String(e)}`, "error");
    } finally {
      savingMode.set("none");
    }
  }

  async function runConnectionTest(providerId: string, model?: string) {
    if (testingId()) return;
    testingId.set(providerId);
    cloudTestResult.set(null);
    try {
      // Save pending key before testing if user typed one
      if (providerId === selectedProvider() && apiKeyInput().trim()) {
        await saveProvider(false);
      }
      const res = await sipApi.testLlm(providerId, model);
      const outcome = {
        ok: res.ok,
        text: `${res.ok ? "连接成功" : "需检查"} · ${res.model} (${res.ms} ms)${res.reply ? ` — ${res.reply}` : ""}`,
      };
      cloudTestResult.set(outcome);
      notify(res.ok ? `测试连通成功（${res.ms} ms）` : outcome.text, res.ok ? "info" : "error");
    } catch (e) {
      const outcome = { ok: false, text: `连接失败：${String(e)}` };
      cloudTestResult.set(outcome);
      notify(outcome.text, "error");
    } finally {
      testingId.set(null);
    }
  }

  return (
    <View class="gap-4">
      {/* Compact Global Engine Overview Bar */}
      <View class="rounded-2xl border border-border bg-card px-5 py-3.5 flex-row flex-wrap items-center justify-between gap-3">
        <View class="flex-1 min-w-0 gap-0.5">
          <View class="flex-row items-center gap-2">
            <Ico icon={Feather} size={14} class={SIP_ACCENT.icon} />
            <Text class="text-[13px] font-semibold text-foreground">
              当前默认：{defaultSummary()}
            </Text>
          </View>
          <Text class="text-[11.5px] text-muted-foreground">
            已发现 {localAgents().length} 个本机 Agent · {readyCloudCount()} 个可用云端/本地接口
          </Text>
        </View>
        <SipButton
          testID="ai-quick-deepseek"
          label="一键切 DeepSeek"
          loadingLabel="切换中…"
          doneLabel="已切换"
          size="xs"
          variant="secondary"
          loading={() => savingMode() === "deepseek"}
          done={() => savedDoneMode() === "deepseek"}
          onPress={applyDeepSeekEverywhere}
        />
      </View>

      <SettingsSegmentedTabs
        tabs={[
          { id: "engines", label: "模型与 Agent" },
          { id: "scenarios", label: "按场景分配" },
          { id: "automation", label: "自动生成" },
        ]}
        value={activeTab}
        onChange={(id) => settingsSubTab.set(id)}
      />

      {/* Tab 1: Engines (Local CLI Agents + Cloud & Local API Providers) */}
      <If when={activeTab() === "engines"}>
        <View class="gap-5">
          <SettingsAiAgents />

          {/* Cloud & Local API Providers */}
          <View class="rounded-2xl border border-border bg-card p-5 gap-4">
            <View class="flex-row items-center gap-2">
              <Ico icon={Cpu} size={14} class={SIP_ACCENT.icon} />
              <Text class="text-[14px] font-semibold text-foreground">
                云端与本机模型
              </Text>
              <Text class="text-[12px] text-muted-foreground">
                · 支持 OpenRouter、OpenAI、Anthropic 及 Ollama
              </Text>
            </View>

            {/* Provider Chips */}
            <View class="flex-row flex-wrap gap-1.5">
              <Each of={unifiedSettings()?.providers ?? []}>
                {(p) => {
                  const active = () => selectedProvider() === p().id;
                  return (
                    <View
                      onPress={() => selectProv(p().id)}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        active()
                          ? "flex-row items-center gap-1.5 rounded-lg border border-transparent bg-primary px-3 py-1.5 active:opacity-75"
                          : "flex-row items-center gap-1.5 rounded-lg border border-border bg-sidebar hover:bg-[#F0EEE8] dark:hover:bg-[#1F1E1B] px-3 py-1.5 active:opacity-75"
                      }
                    >
                      <Text
                        class={
                          active()
                            ? "text-[12px] font-medium text-primary-foreground"
                            : "text-[12px] text-muted-foreground"
                        }
                      >
                        {p().name}
                      </Text>
                      <If when={p().hasKey || !p().needsKey}>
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

            {/* Active Provider Editor */}
            <View class="rounded-xl border border-border bg-sidebar p-4 gap-3">
              <View class="flex-row items-center justify-between">
                <Text class="text-[13px] font-semibold text-foreground">
                  {activeProv()?.name ?? selectedProvider()} 配置
                </Text>
                <Text class="text-[11px] text-muted-foreground">
                  {activeProv()?.hasKey
                    ? "已保存密钥"
                    : activeProv()?.needsKey
                      ? "未填密钥"
                      : "免密钥（免费 / 本机）"}
                </Text>
              </View>

              <If when={activeProv()?.needsKey !== false}>
                <View class="gap-1">
                  <Text class="text-[11px] font-medium text-muted-foreground">
                    API Key（留空则保留现有密钥）
                  </Text>
                  <View class="rounded-lg border border-border bg-card px-3 py-2">
                    <Input
                      value={apiKeyInput()}
                      masked
                      placeholder="sk-..."
                      onChange={(e) => apiKeyInput.set(e.value)}
                      class="text-[13px] text-foreground"
                    />
                  </View>
                </View>
              </If>

              <View class="flex-row gap-3">
                <View class="flex-1 gap-1">
                  <Text class="text-[11px] font-medium text-muted-foreground">
                    接口地址 (Base URL)
                  </Text>
                  <View class="rounded-lg border border-border bg-card px-3 py-1.5">
                    <Input
                      value={customBaseUrl()}
                      placeholder={activeProv()?.baseUrl || "https://.../v1"}
                      onChange={(e) => customBaseUrl.set(e.value)}
                      class="text-[12px] text-foreground"
                    />
                  </View>
                </View>
                <View class="flex-1 gap-1">
                  <Text class="text-[11px] font-medium text-muted-foreground">
                    默认模型名
                  </Text>
                  <View class="rounded-lg border border-border bg-card px-3 py-1.5">
                    <Input
                      value={customModel()}
                      placeholder={activeProv()?.model || "如 deepseek-chat"}
                      onChange={(e) => customModel.set(e.value)}
                      class="text-[12px] text-foreground"
                    />
                  </View>
                </View>
              </View>

              {/* Saved Models + Remote Model Pull / Search / Quick-Add */}
              <ProviderModelCatalog
                providerId={() => selectedProvider()}
                providerName={() => activeProv()?.name ?? selectedProvider()}
                baseUrl={() => customBaseUrl()}
                apiKeyDraft={() => apiKeyInput()}
                selectedModel={() => customModel()}
                savedModels={() => activeProv()?.models ?? []}
                onSelectModel={(m) => customModel.set(m)}
                onUpdateSavedModels={updateProviderModels}
              />

              <If when={cloudTestResult()}>
                {(res) => (
                  <View
                    class={
                      res().ok
                        ? "rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 px-3 py-2"
                        : "rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3 py-2"
                    }
                  >
                    <Text
                      class={
                        res().ok
                          ? "text-[12px] text-emerald-800 dark:text-emerald-300"
                          : "text-[12px] text-red-700 dark:text-red-300"
                      }
                    >
                      {res().text}
                    </Text>
                  </View>
                )}
              </If>

              <View class="flex-row items-center justify-between pt-1">
                <SipButton
                  label="测试连接"
                  loadingLabel="测试连接中…"
                  size="sm"
                  variant="secondary"
                  loading={() => testingId() === selectedProvider()}
                  disabled={() => Boolean(testingId()) && testingId() !== selectedProvider()}
                  onPress={() => runConnectionTest(selectedProvider(), customModel())}
                />
                <View class="flex-row items-center gap-2">
                  <SipButton
                    label="仅保存"
                    loadingLabel="保存中…"
                    doneLabel="已保存"
                    size="sm"
                    variant="secondary"
                    loading={() => savingMode() === "save"}
                    done={() => savedDoneMode() === "save"}
                    onPress={() => saveProvider(false)}
                  />
                  <SipButton
                    label="保存并设为默认"
                    loadingLabel="保存中…"
                    doneLabel="已设为默认"
                    size="sm"
                    variant="primary"
                    loading={() => savingMode() === "default"}
                    done={() => savedDoneMode() === "default"}
                    onPress={() => saveProvider(true)}
                  />
                </View>
              </View>
            </View>
          </View>
        </View>
      </If>

      {/* Tab 2: Per-Scenario Model Assignment */}
      <If when={activeTab() === "scenarios"}>
        <SettingsAiScenarios />
      </If>

      {/* Tab 3: AI Auto-Generation & Background Automation Preferences */}
      <If when={activeTab() === "automation"}>
        <View class="gap-5">
          <View class="rounded-2xl border border-border bg-card p-5 gap-3.5">
            <View class="flex-row items-center gap-2">
              <Ico icon={SlidersHorizontal} size={14} class={SIP_ACCENT.icon} />
              <Text class="text-[14px] font-semibold text-foreground">AI 内容生成</Text>
              <Text class="text-[12px] text-muted-foreground">· 打开单集或阅读页时自动运行</Text>
            </View>
            <View class="rounded-xl border border-border bg-sidebar overflow-hidden">
              <SettingsSwitchRow
                title="打开卡片自动生成"
                desc="关闭后仍可查看已有卡片或手动生成"
                checked={() => Boolean(sipSettings().autoGenerateCards)}
                onToggle={() =>
                  void updateSipTypography({ autoGenerateCards: !sipSettings().autoGenerateCards })
                }
              />
              <SettingsSwitchRow
                borderedTop
                title="打开精读自动生成"
                desc="没有精读时，打开单集自动生成"
                checked={() => Boolean(sipSettings().autoGenerateDeep)}
                onToggle={() =>
                  void updateSipTypography({ autoGenerateDeep: !sipSettings().autoGenerateDeep })
                }
              />
              <SettingsSwitchRow
                borderedTop
                title="打开导读自动生成"
                desc="打开单集时补全要点和时间轴"
                checked={() => Boolean(sipSettings().autoGenerateGuide)}
                onToggle={() =>
                  void updateSipTypography({ autoGenerateGuide: !sipSettings().autoGenerateGuide })
                }
              />
            </View>
          </View>

          <View class="rounded-2xl border border-border bg-card p-5 gap-3.5">
            <View class="flex-row items-center gap-2">
              <Ico icon={SlidersHorizontal} size={14} class={SIP_ACCENT.icon} />
              <Text class="text-[14px] font-semibold text-foreground">外语与字幕自动化</Text>
              <Text class="text-[12px] text-muted-foreground">· 控制外语内容与字幕获取</Text>
            </View>
            <View class="rounded-xl border border-border bg-sidebar overflow-hidden">
              <SettingsSwitchRow
                title="外语字幕自动翻译"
                desc="打开英文视频或播客字幕时自动生成中文对照"
                checked={() => sipSettings().autoTranslateSubtitles !== false}
                onToggle={() =>
                  void updateSipTypography({
                    autoTranslateSubtitles: !(sipSettings().autoTranslateSubtitles !== false),
                  })
                }
              />
              <SettingsSwitchRow
                borderedTop
                title="外语标题自动双语"
                desc="翻译信息流与节目标题，以及随机漫步的标题和简介"
                checked={() => sipSettings().autoTranslateTitles !== false}
                onToggle={() =>
                  void updateSipTypography({
                    autoTranslateTitles: !(sipSettings().autoTranslateTitles !== false),
                  })
                }
              />
              <SettingsSwitchRow
                borderedTop
                title="打开节目自动获取字幕"
                desc="查找官方和社区字幕，关闭后可手动获取"
                checked={() => sipSettings().autoFetchSubtitles !== false}
                onToggle={() =>
                  void updateSipTypography({
                    autoFetchSubtitles: !(sipSettings().autoFetchSubtitles !== false),
                  })
                }
              />
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
