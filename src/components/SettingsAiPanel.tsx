/**
 * [INPUT]: SIP_ACCENT 提供品牌橙。depends on nsh primitives, Input from "nsh/base", sipApi, appStore, Icons, SipButton, ProviderModelCatalog
 * [OUTPUT]: exports SettingsAiPanel full SubCast-grade AI Models, remote model discovery & Local CLI Agents configuration panel
 * [POS]: AI section inside the standalone SettingsView
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { SIP_ACCENT } from "../utils/tokens";
import { computed, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  agentsScanning,
  localAgents,
  notify,
  scanLocalAgents,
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
  RefreshCw,
  SlidersHorizontal,
  Terminal,
} from "./Icons";
import { ProviderModelCatalog } from "./ProviderModelCatalog";
import { SipButton } from "./SipButton";

export function SettingsAiPanel() {
  const selectedProvider = signal("deepseek");
  const apiKeyInput = signal("");
  const customBaseUrl = signal("");
  const customModel = signal("");
  const savingMode = signal<"none" | "save" | "default" | "deepseek">("none");
  const savedDoneMode = signal<"none" | "save" | "default" | "deepseek">("none");
  const switchingAgentId = signal<string | null>(null);
  const testingId = signal<string | null>(null);
  const agentResults = signal<Record<string, { ok: boolean; text: string }>>({});
  const cloudTestResult = signal<{ ok: boolean; text: string } | null>(null);

  let doneTimer: ReturnType<typeof setTimeout> | null = null;
  function flashDone(mode: "save" | "default" | "deepseek") {
    savedDoneMode.set(mode);
    if (doneTimer) clearTimeout(doneTimer);
    doneTimer = setTimeout(() => savedDoneMode.set("none"), 2600);
  }

  const sub = computed(() => (unifiedSettings()?.subcast ?? {}) as Record<string, unknown>);
  const defaultProviderId = computed(
    () => (typeof sub().defaultProvider === "string" && sub().defaultProvider) || "deepseek"
  );
  const activeProv = computed(() =>
    unifiedSettings()?.providers?.find((p) => p.id === selectedProvider())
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
      const chosenModel = customModel().trim() || activeProv()?.model || "";
      const prevModels = Array.isArray(prevOne.models)
        ? (prevOne.models as unknown[]).filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        : (activeProv()?.models ?? []);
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
    const deduped = Array.from(new Set(nextModels.map((m) => m.trim()).filter(Boolean)));
    const nextModelVal = setAsCurrentModel ?? (customModel().trim() || activeProv()?.model || "");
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

  async function setAgentDefault(agId: string, agName: string) {
    const u = unifiedSettings();
    if (!u || switchingAgentId()) return;
    switchingAgentId.set(agId);
    try {
      const saved = await sipApi.saveSettings({
        subcast: {
          ...u.subcast,
          defaultProvider: agId,
          chatProvider: agId,
          chatModel: "",
        },
      });
      unifiedSettings.set(saved);
      await switchChatModel(agId, "");
      notify(`已将默认 AI 切换为本地 Agent：${agName}`);
    } catch (e) {
      notify(`切换失败：${String(e)}`, "error");
    } finally {
      switchingAgentId.set(null);
    }
  }

  async function runConnectionTest(providerId: string, model?: string) {
    if (testingId()) return;
    const isCli = providerId.startsWith("cli-");
    testingId.set(providerId);
    if (isCli) {
      agentResults.update((prev) => {
        const next = { ...prev };
        delete next[providerId];
        return next;
      });
    } else {
      cloudTestResult.set(null);
    }
    try {
      // Save pending key before testing if user typed one
      if (!isCli && providerId === selectedProvider() && apiKeyInput().trim()) {
        await saveProvider(false);
      }
      const res = await sipApi.testLlm(providerId, model);
      const outcome = {
        ok: res.ok,
        text: `${res.ok ? "连接成功" : "需检查"} · ${res.model} (${res.ms} ms)${res.reply ? ` — ${res.reply}` : ""}`,
      };
      if (isCli) {
        agentResults.update((prev) => ({ ...prev, [providerId]: outcome }));
      } else {
        cloudTestResult.set(outcome);
      }
      notify(res.ok ? `测试连通成功（${res.ms} ms）` : outcome.text, res.ok ? "info" : "error");
    } catch (e) {
      const outcome = { ok: false, text: `连接失败：${String(e)}` };
      if (isCli) {
        agentResults.update((prev) => ({ ...prev, [providerId]: outcome }));
      } else {
        cloudTestResult.set(outcome);
      }
      notify(outcome.text, "error");
    } finally {
      testingId.set(null);
    }
  }

  return (
    <View class="gap-5">
      {/* Section 1: Local CLI Coding Agents (compact macOS grouped list) */}
      <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-3.5">
        <View class="flex-row items-center justify-between gap-3">
          <View class="gap-0.5 flex-1">
            <View class="flex-row items-center gap-2">
              <Ico icon={Terminal} size={14} class={SIP_ACCENT.icon} />
              <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
                本机 AI Agent
              </Text>
              <Text class="text-[12px] text-[#8E8A84]">
                · 使用已登录的账号
              </Text>
            </View>
          </View>
          <SipButton
            label="重新扫描"
            loadingLabel="扫描中…"
            icon={RefreshCw}
            size="xs"
            variant="secondary"
            loading={agentsScanning}
            onPress={() => scanLocalAgents(false)}
          />
        </View>

        <If
          when={localAgents().length > 0}
          else={
            <View class="rounded-xl bg-[#FAF9F7] dark:bg-[#141311] border border-dashed border-[#DDD9D0] dark:border-[#2E2C28] px-4 py-4">
              <Text class="text-[12px] text-[#8E8A84]">
                {agentsScanning()
                  ? "正在查找本机工具…"
                  : "未找到本机工具，可在下方添加云端模型。"}
              </Text>
            </View>
          }
        >
          <View class="rounded-xl border border-[#ECEAE3] dark:border-[#262420] bg-[#FAF9F7] dark:bg-[#141311] overflow-hidden">
            <Each of={localAgents()}>
              {(ag, idx) => {
                const isDef = () => defaultProviderId() === ag().id;
                const rowResult = () => agentResults()[ag().id];
                const cleanVer = () =>
                  (ag().version || "")
                    .replace(/\([^)]*\)/g, "")
                    .replace(/^[a-zA-Z0-9_-]+\s+/, "")
                    .trim();
                return (
                  <View
                    class={
                      idx() > 0
                        ? "border-t border-[#ECEAE3] dark:border-[#262420] px-3.5 py-2.5 gap-2"
                        : "px-3.5 py-2.5 gap-2"
                    }
                  >
                    <View class="flex-row items-center justify-between gap-3">
                      <View class="flex-row items-center gap-2.5 flex-1 min-w-0">
                        <View
                          class={
                            ag().login === "needsLogin"
                              ? "w-2 h-2 rounded-full bg-amber-500"
                              : "w-2 h-2 rounded-full bg-emerald-500"
                          }
                          style={{ flexShrink: 0 }}
                        />
                        <Text class="text-[13px] font-medium text-[#181715] dark:text-[#F5F2EB]">
                          {ag().name}
                        </Text>
                        <If when={cleanVer().length > 0}>
                          <Text class="text-[11px] font-mono text-[#94908A]">
                            {cleanVer()}
                          </Text>
                        </If>
                        <If when={ag().login === "needsLogin"}>
                          <View class="rounded-full bg-amber-100 dark:bg-amber-950/60 px-2 py-0.5">
                            <Text class="text-[10px] text-amber-800 dark:text-amber-300">
                              需先登录
                            </Text>
                          </View>
                        </If>
                      </View>
                      <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                        <SipButton
                          label="测试"
                          loadingLabel="测试中…"
                          size="xs"
                          variant="secondary"
                          loading={() => testingId() === ag().id}
                          disabled={() => Boolean(testingId()) && testingId() !== ag().id}
                          onPress={() => runConnectionTest(ag().id)}
                        />
                        <SipButton
                          label={() => (isDef() ? "当前默认" : "设为默认")}
                          loadingLabel="切换中…"
                          icon={isDef() ? Check : undefined}
                          size="xs"
                          variant={() => (isDef() ? "accent" : "primary")}
                          loading={() => switchingAgentId() === ag().id}
                          disabled={() => isDef()}
                          onPress={() => setAgentDefault(ag().id, ag().name)}
                        />
                      </View>
                    </View>
                    <If when={Boolean(rowResult())}>
                      <View
                        class={
                          rowResult()!.ok
                            ? "rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 px-3 py-1.5"
                            : "rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3 py-1.5"
                        }
                      >
                        <Text
                          class={
                            rowResult()!.ok
                              ? "text-[11.5px] text-emerald-800 dark:text-emerald-300"
                              : "text-[11.5px] text-red-700 dark:text-red-300"
                          }
                        >
                          {rowResult()!.text}
                        </Text>
                      </View>
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>

      {/* Section 2: One-Click DeepSeek Everywhere */}
      <View class="rounded-2xl border border-[#E7DFD2] dark:border-[#362C22] bg-[#FAF6F0] dark:bg-[#1E1A16] px-5 py-3.5 flex-row items-center justify-between gap-4">
        <View class="flex-1 gap-0.5">
          <View class="flex-row items-center gap-1.5">
            <Ico icon={Feather} size={14} class={SIP_ACCENT.icon} />
            <Text class="text-[13.5px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
              一键全部改用 DeepSeek
            </Text>
          </View>
          <Text class="text-[12px] text-[#7A766E] dark:text-[#9C978E]">
            将问答、导读、翻译与语音统一切换为 DeepSeek。
          </Text>
        </View>
        <SipButton
          label="一键切换"
          loadingLabel="切换中…"
          doneLabel="已切换"
          size="sm"
          variant="primary"
          loading={() => savingMode() === "deepseek"}
          done={() => savedDoneMode() === "deepseek"}
          onPress={applyDeepSeekEverywhere}
        />
      </View>

      {/* Section 3: Cloud & Local API Providers */}
      <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-4">
        <View class="flex-row items-center gap-2">
          <Ico icon={Cpu} size={14} class={SIP_ACCENT.icon} />
          <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
            云端与本机模型
          </Text>
          <Text class="text-[12px] text-[#8E8A84]">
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
                        ? "flex-row items-center gap-1.5 rounded-lg border border-transparent bg-[#181715] dark:bg-[#F5F4F2] px-3 py-1.5 active:opacity-75"
                        : "flex-row items-center gap-1.5 rounded-lg border border-[#E7E5DF] dark:border-[#2E2C28] bg-[#FAF9F7] dark:bg-[#141311] hover:bg-[#F0EEE8] dark:hover:bg-[#1F1E1B] px-3 py-1.5 active:opacity-75"
                    }
                  >
                  <Text
                    class={
                      active()
                        ? "text-[12px] font-medium text-[#FFFFFF] dark:text-[#1C1B18]"
                        : "text-[12px] text-[#4A4741] dark:text-[#C5C0B6]"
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
        <View class="rounded-xl border border-[#ECEAE3] dark:border-[#262420] bg-[#FAF9F7] dark:bg-[#141311] p-4 gap-3">
          <View class="flex-row items-center justify-between">
            <Text class="text-[13px] font-semibold text-[#1C1B18] dark:text-[#F5F2EB]">
              {activeProv()?.name ?? selectedProvider()} 配置
            </Text>
            <Text class="text-[11px] text-[#8A867E]">
              {activeProv()?.hasKey
                ? "已保存密钥"
                : activeProv()?.needsKey
                  ? "未填密钥"
                  : "免密钥（免费 / 本机）"}
            </Text>
          </View>

          <If when={activeProv()?.needsKey !== false}>
            <View class="gap-1">
              <Text class="text-[11px] font-medium text-[#6E6B65] dark:text-[#9C978E]">
                API Key（留空则保留现有密钥）
              </Text>
              <View class="rounded-lg border border-[#DDD9D0] dark:border-[#33312C] bg-white dark:bg-[#1A1917] px-3 py-2">
                <Input
                  value={apiKeyInput()}
                  masked
                  placeholder="sk-..."
                  onChange={(e) => apiKeyInput.set(e.value)}
                  class="text-[13px] text-[#1C1B18] dark:text-[#F5F2EB]"
                />
              </View>
            </View>
          </If>

          <View class="flex-row gap-3">
            <View class="flex-1 gap-1">
              <Text class="text-[11px] font-medium text-[#6E6B65] dark:text-[#9C978E]">
                接口地址 (Base URL)
              </Text>
              <View class="rounded-lg border border-[#DDD9D0] dark:border-[#33312C] bg-white dark:bg-[#1A1917] px-3 py-1.5">
                <Input
                  value={customBaseUrl()}
                  placeholder={activeProv()?.baseUrl || "https://.../v1"}
                  onChange={(e) => customBaseUrl.set(e.value)}
                  class="text-[12px] text-[#1C1B18] dark:text-[#F5F2EB]"
                />
              </View>
            </View>
            <View class="flex-1 gap-1">
              <Text class="text-[11px] font-medium text-[#6E6B65] dark:text-[#9C978E]">
                默认模型名
              </Text>
              <View class="rounded-lg border border-[#DDD9D0] dark:border-[#33312C] bg-white dark:bg-[#1A1917] px-3 py-1.5">
                <Input
                  value={customModel()}
                  placeholder={activeProv()?.model || "如 deepseek-chat"}
                  onChange={(e) => customModel.set(e.value)}
                  class="text-[12px] text-[#1C1B18] dark:text-[#F5F2EB]"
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

      {/* Section 4: AI Auto-Generation & Background Automation Preferences */}
      <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-3.5">
        <View class="flex-row items-center gap-2">
          <Ico icon={SlidersHorizontal} size={14} class={SIP_ACCENT.icon} />
          <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
            自动生成与后台任务
          </Text>
          <Text class="text-[12px] text-[#8E8A84]">· 控制何时自动调用模型或翻译</Text>
        </View>

        <View class="rounded-xl border border-[#ECEAE3] dark:border-[#262420] bg-[#FAF9F7] dark:bg-[#141311] overflow-hidden">
          {(
            [
              {
                key: "autoGenerateCards" as const,
                title: "打开卡片自动生成",
                desc: "关闭后仍可查看已有卡片或手动生成",
                def: false,
              },
              {
                key: "autoGenerateDeep" as const,
                title: "打开精读自动生成",
                desc: "没有精读时，打开单集自动生成",
                def: false,
              },
              {
                key: "autoGenerateGuide" as const,
                title: "打开导读自动生成",
                desc: "打开单集时补全要点和时间轴",
                def: false,
              },
              {
                key: "autoTranslateSubtitles" as const,
                title: "外语字幕自动翻译",
                desc: "打开英文视频或播客字幕时自动生成中文对照",
                def: true,
              },
              {
                key: "autoTranslateTitles" as const,
                title: "外语标题自动双语",
                desc: "翻译信息流与节目标题，以及随机漫步的标题和简介",
                def: true,
              },
              {
                key: "autoFetchSubtitles" as const,
                title: "打开节目自动获取字幕",
                desc: "查找官方和社区字幕，关闭后可手动获取",
                def: true,
              },
            ] as const
          ).map((item, idx) => {
            const enabled = () => {
              const val = sipSettings()[item.key];
              return val === undefined ? item.def : Boolean(val);
            };
            return (
              <View
                onPress={() => void updateSipTypography({ [item.key]: !enabled() })}
                role="button"
                style={{ cursor: "pointer" }}
                class={
                  idx > 0
                    ? "flex-row items-center justify-between gap-4 border-t border-[#ECEAE3] dark:border-[#262420] px-3.5 py-2.5 hover:bg-[#F3F1EC] dark:hover:bg-[#1C1B18] active:opacity-80"
                    : "flex-row items-center justify-between gap-4 px-3.5 py-2.5 hover:bg-[#F3F1EC] dark:hover:bg-[#1C1B18] active:opacity-80"
                }
              >
                <View class="flex-1 min-w-0 gap-0.5">
                  <Text class="text-[13px] font-medium text-[#181715] dark:text-[#F5F2EB]">
                    {item.title}
                  </Text>
                  <Text class="text-[11.5px] text-[#8E8A84]">{item.desc}</Text>
                </View>
                <View
                  class={
                    enabled()
                      ? "rounded-full bg-[#E96F1A] dark:bg-[#FFA45C] justify-center px-0.5"
                      : "rounded-full bg-[#D8D4CC] dark:bg-[#35332E] justify-center px-0.5"
                  }
                  style={{ width: 34, height: 20, flexShrink: 0, alignItems: enabled() ? "flex-end" : "flex-start" }}
                >
                  <View class="rounded-full bg-white shadow-sm" style={{ width: 16, height: 16 }} />
                </View>
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}
