/**
 * [INPUT]: SIP_ACCENT 提供品牌橙。depends on nsh primitives (cleanup, computed, signal, Text, View), sipApi, appStore, AgentPoolStatus, Icons, SipButton
 * [OUTPUT]: exports SettingsAiAgents local CLI Agent discovery, concurrency cap (1..6), live pool status & reset, model-tier fetching, and connection test card
 * [POS]: Mounted as Section 1 inside SettingsAiPanel
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { SIP_ACCENT } from "../utils/tokens";
import { cleanup, computed, signal, Text, View } from "nsh";
import { sipApi } from "../api/client";
import {
  agentsScanning,
  localAgents,
  notify,
  reloadSettings,
  scanLocalAgents,
  switchChatModel,
  unifiedSettings,
} from "../store/appStore";
import type { AgentPoolStatus } from "../types";
import { Check, Ico, RefreshCw, RotateCcw, Terminal } from "./Icons";
import { AgentModelSelector } from "./AgentModelSelector";
import { BrandIcon, resolveProviderEfforts } from "./BrandIcon";
import { SipButton } from "./SipButton";

export function SettingsAiAgents() {
  const switchingAgentId = signal<string | null>(null);
  const fetchingAgentKind = signal<string | null>(null);
  const resettingPool = signal(false);
  const resetDone = signal(false);
  const poolStatuses = signal<AgentPoolStatus[]>([]);
  const testingId = signal<string | null>(null);
  const agentResults = signal<Record<string, { ok: boolean; text: string }>>({});

  async function refreshPoolStatus() {
    try {
      const res = await sipApi.getAgentPoolStatus();
      poolStatuses.set(res.pools);
    } catch {
      // Ignore transient status fetch errors
    }
  }
  void refreshPoolStatus();
  const poolPoll = setInterval(() => void refreshPoolStatus(), 2500);
  cleanup(() => clearInterval(poolPoll));

  const sub = computed(() => (unifiedSettings()?.subcast ?? {}) as Record<string, unknown>);
  const cliConcurrency = computed(() => {
    const raw = sub().cliMaxConcurrency;
    return typeof raw === "number" ? Math.min(6, Math.max(1, Math.round(raw))) : 3;
  });
  const poolTotals = computed(() => {
    let active = 0;
    let queued = 0;
    for (const p of poolStatuses()) {
      active += p.active;
      queued += p.queued;
    }
    return { active, queued };
  });
  const defaultProviderId = computed(
    () => (typeof sub().defaultProvider === "string" && sub().defaultProvider) || "deepseek"
  );

  async function setCliConcurrency(n: number) {
    const u = unifiedSettings();
    if (!u) return;
    try {
      const saved = await sipApi.saveSettings({
        subcast: { ...u.subcast, cliMaxConcurrency: n },
      });
      unifiedSettings.set(saved);
      void refreshPoolStatus();
      notify(`本机 Agent 并发上限已设为 ${n} 路`);
    } catch (e) {
      notify(`设置失败：${String(e)}`, "error");
    }
  }

  async function handleResetPool() {
    if (resettingPool()) return;
    resettingPool.set(true);
    try {
      const res = await sipApi.resetAgentPool();
      poolStatuses.set(res.pools);
      resetDone.set(true);
      setTimeout(() => resetDone.set(false), 2400);
      notify("已重置本机 AI 连接并释放所有并发锁");
    } catch (e) {
      notify(`重置失败：${String(e)}`, "error");
    } finally {
      resettingPool.set(false);
    }
  }

  async function pullAgentModels(kind: string, name: string) {
    if (fetchingAgentKind()) return;
    fetchingAgentKind.set(kind);
    try {
      const res = await sipApi.fetchAgentModels(kind);
      await reloadSettings();
      notify(`已拉取 ${name} ${res.savedIds.length} 个可用模型档位`);
    } catch (e) {
      notify(`拉取 ${name} 模型失败：${String(e)}`, "error");
    } finally {
      fetchingAgentKind.set(null);
    }
  }

  function effortsForAgent(agId: string): string[] {
    return resolveProviderEfforts(sub(), unifiedSettings()?.providers, agId);
  }

  async function selectAgentDefaultModel(agId: string, agName: string, modelId: string) {
    const u = unifiedSettings();
    if (!u) return;
    const prevProvs = ((u.subcast.providers as Record<string, Record<string, unknown>>) ?? {});
    const prevOne = prevProvs[agId] ?? {};
    const nextModel = modelId.trim();
    const nextEfforts = resolveProviderEfforts(sub(), u.providers, agId, nextModel);
    const prevEffort = typeof prevOne.effort === "string" ? prevOne.effort : "";
    const nextEffort = prevEffort && nextEfforts.includes(prevEffort) ? prevEffort : "";
    try {
      const saved = await sipApi.saveSettings({
        subcast: {
          ...u.subcast,
          providers: {
            ...prevProvs,
            [agId]: { ...prevOne, id: agId, protocol: "cli", model: nextModel, effort: nextEffort },
          },
        },
      });
      unifiedSettings.set(saved);
      notify(nextModel ? `已设 ${agName} 默认模型：${nextModel}` : `已恢复 ${agName} 自带默认模型`);
    } catch (e) {
      notify(`保存失败：${String(e)}`, "error");
    }
  }

  async function selectAgentDefaultEffort(agId: string, agName: string, effort: string) {
    const u = unifiedSettings();
    if (!u) return;
    const prevProvs = ((u.subcast.providers as Record<string, Record<string, unknown>>) ?? {});
    const prevOne = prevProvs[agId] ?? {};
    const nextEffort = effort.trim();
    try {
      const saved = await sipApi.saveSettings({
        subcast: {
          ...u.subcast,
          providers: { ...prevProvs, [agId]: { ...prevOne, id: agId, protocol: "cli", effort: nextEffort } },
        },
      });
      unifiedSettings.set(saved);
      notify(nextEffort ? `已设 ${agName} 推理档：${nextEffort}` : `已恢复 ${agName} 默认推理档`);
    } catch (e) {
      notify(`保存失败：${String(e)}`, "error");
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

  async function testAgent(providerId: string) {
    if (testingId()) return;
    testingId.set(providerId);
    agentResults.update((prev) => {
      const next = { ...prev };
      delete next[providerId];
      return next;
    });
    try {
      const res = await sipApi.testLlm(providerId);
      const outcome = {
        ok: res.ok,
        text: `${res.ok ? "连接成功" : "需检查"} · ${res.model} (${res.ms} ms)${res.reply ? ` — ${res.reply}` : ""}`,
      };
      agentResults.update((prev) => ({ ...prev, [providerId]: outcome }));
      notify(res.ok ? `测试连通成功（${res.ms} ms）` : outcome.text, res.ok ? "info" : "error");
    } catch (e) {
      const outcome = { ok: false, text: `连接失败：${String(e)}` };
      agentResults.update((prev) => ({ ...prev, [providerId]: outcome }));
      notify(outcome.text, "error");
    } finally {
      testingId.set(null);
    }
  }

  return (
    <View class="rounded-2xl border border-border bg-card p-5 gap-3.5">
      <View class="flex-row items-center justify-between gap-3">
        <View class="gap-0.5 flex-1">
          <View class="flex-row items-center gap-2">
            <Ico icon={Terminal} size={14} class={SIP_ACCENT.icon} />
            <Text class="text-[14px] font-semibold text-foreground">
              本机 AI Agent
            </Text>
            <Text class="text-[12px] text-muted-foreground">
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

      <View class="flex-row flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-sidebar px-3.5 py-2">
        <View class="flex-row items-center gap-2 flex-wrap">
          <Text class="text-[11.5px] font-medium text-muted-foreground">并发上限</Text>
          <View class="flex-row items-center gap-1">
            {[1, 2, 3, 4, 5, 6].map((n) => {
              const active = () => cliConcurrency() === n;
              return (
                <View
                  onPress={() => void setCliConcurrency(n)}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class={
                    active()
                      ? "rounded-md bg-primary px-2 py-0.5 active:opacity-75"
                      : "rounded-md border border-border bg-card hover:bg-accent px-2 py-0.5 active:opacity-75"
                  }
                >
                  <Text class={active() ? "text-[11px] font-mono font-medium text-primary-foreground" : "text-[11px] font-mono text-muted-foreground"}>
                    {`${n}`}
                  </Text>
                </View>
              );
            })}
          </View>
          <Text class="text-[11px] text-muted-foreground">
            {poolTotals().active > 0 || poolTotals().queued > 0
              ? `运行中 ${poolTotals().active} · 排队 ${poolTotals().queued}`
              : "连接正常 · 超限自动排队"}
          </Text>
        </View>
        <SipButton
          label="重置 AI 连接"
          loadingLabel="重置中…"
          doneLabel="已重置"
          icon={RotateCcw}
          size="xs"
          variant="secondary"
          loading={resettingPool}
          done={resetDone}
          onPress={() => void handleResetPool()}
        />
      </View>

      <If
        when={localAgents().length > 0}
        else={
          <View class="rounded-xl bg-sidebar border border-dashed border-border px-4 py-4">
            <Text class="text-[12px] text-muted-foreground">
              {agentsScanning()
                ? "正在查找本机工具…"
                : "未找到本机工具，可在下方添加云端模型。"}
            </Text>
          </View>
        }
      >
        <View class="rounded-xl border border-border bg-sidebar overflow-hidden">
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
                      ? "border-t border-border px-3.5 py-2.5 gap-2"
                      : "px-3.5 py-2.5 gap-2"
                  }
                >
                  <View class="flex-row items-center justify-between gap-3">
                    <View class="flex-row items-center gap-2.5 flex-1 min-w-0">
                      <BrandIcon providerId={ag().id} preferProvider size={17} />
                      <View
                        class={
                          rowResult()?.ok === false || ag().login === "needsLogin"
                            ? "w-2 h-2 rounded-full bg-amber-500"
                            : rowResult()?.ok === true || ag().login === "ready"
                              ? "w-2 h-2 rounded-full bg-emerald-500"
                              : "w-2 h-2 rounded-full bg-slate-400 dark:bg-slate-500"
                        }
                        style={{ flexShrink: 0 }}
                      />
                      <Text class="text-[13px] font-medium text-foreground">
                        {ag().name}
                      </Text>
                      <If when={cleanVer().length > 0}>
                        <Text class="text-[11px] font-mono text-muted-foreground">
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
                        label="拉取模型"
                        loadingLabel="拉取中…"
                        size="xs"
                        variant="secondary"
                        loading={() => fetchingAgentKind() === ag().kind}
                        disabled={() => Boolean(fetchingAgentKind()) && fetchingAgentKind() !== ag().kind}
                        onPress={() => void pullAgentModels(ag().kind, ag().name)}
                      />
                      <SipButton
                        label="测试"
                        loadingLabel="测试中…"
                        size="xs"
                        variant="secondary"
                        loading={() => testingId() === ag().id}
                        disabled={() => Boolean(testingId()) && testingId() !== ag().id}
                        onPress={() => void testAgent(ag().id)}
                      />
                      <SipButton
                        label={() => (isDef() ? "当前默认" : "设为默认")}
                        loadingLabel="切换中…"
                        icon={isDef() ? Check : undefined}
                        size="xs"
                        variant={() => (isDef() ? "accent" : "primary")}
                        loading={() => switchingAgentId() === ag().id}
                        disabled={() => isDef()}
                        onPress={() => void setAgentDefault(ag().id, ag().name)}
                      />
                    </View>
                  </View>
                  <AgentModelSelector
                    agentId={() => ag().id}
                    agentName={() => ag().name}
                    models={() => {
                      const provs = (sub().providers as Record<string, Record<string, unknown>> | undefined) ?? {};
                      const raw = provs[ag().id]?.models;
                      return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
                    }}
                    selectedModel={() => {
                      const provs = (sub().providers as Record<string, Record<string, unknown>> | undefined) ?? {};
                      const val = provs[ag().id]?.model;
                      return typeof val === "string" ? val : "";
                    }}
                    onSelectModel={(mdl) => selectAgentDefaultModel(ag().id, ag().name, mdl)}
                    efforts={() => effortsForAgent(ag().id)}
                    selectedEffort={() => {
                      const provs = (sub().providers as Record<string, Record<string, unknown>> | undefined) ?? {};
                      const val = provs[ag().id]?.effort;
                      return typeof val === "string" ? val : "";
                    }}
                    onSelectEffort={(lvl) => selectAgentDefaultEffort(ag().id, ag().name, lvl)}
                  />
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
  );
}
