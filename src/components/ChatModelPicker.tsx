/**
 * [INPUT]: Popup 在根层显示菜单。SIP_ACCENT 提供品牌橙。normalizeModelId 归一化模型 ID。depends on nsh primitives (computed, signal, Scroll, Text, View), appStore (activeChatProviderId, activeChatModel, localAgents, unifiedSettings, switchChatModel, openSettingsPage), Icons
 * [OUTPUT]: exports ChatModelPicker SubCast-style inline model & local-agent switcher (with agent model tiers & normalized cloud models) for AI Q&A composers
 * [POS]: Embedded directly inside both Video/Podcast AI Q&A (MediaCompanionPanel) and Article AI Dialogue (ArticleReader)
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Popup, popupAnchor } from "./Popup";
import { normalizeModelId } from "./ProviderModelCatalog";
import { splitModelId } from "./SettingsPrimitives";
import { SIP_ACCENT } from "../utils/tokens";
import { computed, effect, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import {
  activeChatModel,
  activeChatProviderId,
  agentsScanning,
  escapeDismissTick,
  localAgents,
  notify,
  openSettingsPage,
  scanLocalAgents,
  switchChatModel,
  unifiedSettings,
} from "../store/appStore";
import {
  Check,
  ChevronsUpDown,
  Cpu,
  Ico,
  RefreshCw,
  Search,
  Settings,
  Terminal,
  X,
} from "./Icons";

function shortModelName(m: string): string {
  const parts = m.split("/");
  return parts[parts.length - 1] || m;
}

export function ChatModelPicker() {
  const openAnchor = popupAnchor();
  const open = signal(false);
  const searchQuery = signal("");
  const expandedAgents = signal<Record<string, boolean>>({});
  let lastEscTick = escapeDismissTick();

  function closePicker() {
    open.set(false);
    searchQuery.set("");
  }

  effect(() => {
    const t = escapeDismissTick();
    if (t !== lastEscTick) {
      lastEscTick = t;
      closePicker();
    }
  });

  const currentLabel = computed(() => {
    const pid = activeChatProviderId() || "deepseek";
    const mdl = activeChatModel();
    if (pid.startsWith("cli-")) {
      const ag = localAgents().find((a) => a.id === pid);
      const name = ag?.name || pid.replace(/^cli-/, "");
      return mdl ? `${name} · ${shortModelName(mdl)}` : `${name}（本地 Agent）`;
    }
    const prov = unifiedSettings()?.providers.find((p) => p.id === pid);
    const name = prov?.name || pid;
    const finalModel = mdl || prov?.model || "";
    return finalModel ? `${name} · ${shortModelName(finalModel)}` : name;
  });

  const isLocalAgent = computed(() => activeChatProviderId().startsWith("cli-"));

  const readyProviders = computed(() => {
    const all = unifiedSettings()?.providers ?? [];
    const cur = activeChatProviderId();
    // Show providers that have a key, need no key (Ollama/LM Studio/Magpie/B站免费), or are currently active
    return all.filter((p) => p.hasKey || !p.needsKey || p.id === cur);
  });

  function agentModelsFor(agId: string): string[] {
    const provs = (unifiedSettings()?.subcast?.providers as Record<string, Record<string, unknown>> | undefined) ?? {};
    const saved = provs[agId];
    const list = Array.isArray(saved?.models)
      ? (saved.models as unknown[]).filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : [];
    return Array.from(new Set(list));
  }

  function providerModelsFor(p: { id: string; model: string; models: string[] }): string[] {
    const combined = [p.model, ...p.models]
      .map((x) => normalizeModelId(p.id, x || ""))
      .filter(Boolean);
    const unique = Array.from(new Set(combined));
    return unique.length > 0 ? unique : [""];
  }

  const totalOptionsCount = computed(() => {
    let count = localAgents().length;
    for (const ag of localAgents()) {
      count += agentModelsFor(ag.id).length;
    }
    for (const p of readyProviders()) {
      count += providerModelsFor(p).length;
    }
    return count;
  });

  const searchHits = computed(() => {
    const q = searchQuery().trim().toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    const hits: { providerId: string; model: string; title: string; sub?: string; isAgent: boolean }[] = [];
    for (const ag of localAgents()) {
      const agHay = `${ag.name} ${ag.id} agent 本机`.toLowerCase();
      if (tokens.every((t) => agHay.includes(t))) {
        hits.push({ providerId: ag.id, model: "", title: `${ag.name}（自带默认）`, isAgent: true });
      }
      for (const mdl of agentModelsFor(ag.id)) {
        const hay = `${ag.name} ${ag.id} ${mdl}`.toLowerCase();
        if (tokens.every((t) => hay.includes(t))) {
          const parts = splitModelId(mdl);
          hits.push({
            providerId: ag.id,
            model: mdl,
            title: `${ag.name} · ${parts.shortName}`,
            sub: parts.namespace || undefined,
            isAgent: true,
          });
        }
      }
    }
    for (const p of readyProviders()) {
      for (const m of providerModelsFor(p)) {
        const hay = `${p.name} ${p.id} ${m}`.toLowerCase();
        if (tokens.every((t) => hay.includes(t))) {
          const parts = splitModelId(m);
          hits.push({
            providerId: p.id,
            model: m,
            title: m ? `${p.name} · ${parts.shortName}` : p.name,
            sub: parts.namespace || undefined,
            isAgent: false,
          });
        }
      }
    }
    return hits.slice(0, 40);
  });

  async function pick(providerId: string, model: string, label: string) {
    closePicker();
    await switchChatModel(providerId, model);
    notify(`已切换 AI 模型为：${label}`);
  }

  return (
    <View class="relative">
      {/* Compact Trigger Pill inside Chat Composer Bar */}
      <View ref={openAnchor.ref}
        onPress={() => {
          open.update((v) => !v);
          if (localAgents().length === 0) void scanLocalAgents(true);
        }}
        role="button"
        class="flex-row items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 active:bg-muted"
      >
        <Ico
          icon={isLocalAgent() ? Terminal : Cpu}
          size={12}
          class={SIP_ACCENT.text}
        />
        <Text class="line-clamp-1 text-[11px] font-medium text-muted-foreground max-w-[168px]">
          {currentLabel()}
        </Text>
        <Ico icon={ChevronsUpDown} size={11} class="text-muted-foreground" />
      </View>

      {/* Upward Floating Picker Popover */}
      <If when={open()}>
        <Popup anchor={openAnchor} close={closePicker} above>
          <View
            class="rounded-xl border border-border bg-card overflow-hidden flex-col"
            style={{ width: 312, maxHeight: 380 }}
          >
            <View class="flex-row items-center justify-between px-3 py-2 border-b border-border bg-sidebar">
              <Text class="text-[11px] font-semibold text-muted-foreground">
                随时切换模型 / 本地 Agent
              </Text>
              <View
                onPress={() => void scanLocalAgents(false)}
                role="button"
                class="flex-row items-center gap-1 px-1.5 py-0.5 rounded hover:bg-muted"
              >
                <Ico icon={RefreshCw} size={10} class="text-muted-foreground" />
                <Text class="text-[10px] text-muted-foreground">
                  {agentsScanning() ? "扫描中…" : "扫描本机"}
                </Text>
              </View>
            </View>

            <If when={totalOptionsCount() > 8}>
              <View class="flex-row items-center gap-2 px-3 py-1.5 border-b border-border bg-card">
                <Ico icon={Search} size={12} class="text-muted-foreground" />
                <View class="flex-1 min-w-0">
                  <Input
                    value={searchQuery()}
                    placeholder="搜索模型或 Agent…"
                    onChange={(e) => searchQuery.set(e.value)}
                    class="text-[11.5px] text-foreground"
                  />
                </View>
                <If when={searchQuery().length > 0}>
                  <View
                    onPress={() => searchQuery.set("")}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="rounded p-0.5 hover:bg-muted"
                  >
                    <Ico icon={X} size={11} class="text-muted-foreground" />
                  </View>
                </If>
              </View>
            </If>

            <Scroll class="flex-1" contentClass="p-2 gap-2.5">
              <If
                when={searchQuery().trim().length === 0}
                else={
                  <View class="gap-1">
                    <If
                      when={searchHits().length > 0}
                      else={
                        <Text class="px-2 py-4 text-center text-[11.5px] text-muted-foreground">
                          没有匹配「{searchQuery()}」的模型
                        </Text>
                      }
                    >
                      <Each of={searchHits()}>
                        {(hit) => {
                          const selected = () =>
                            activeChatProviderId() === hit().providerId &&
                            (hit().model
                              ? activeChatModel() === hit().model ||
                                normalizeModelId(hit().providerId, activeChatModel()) === hit().model
                              : !activeChatModel());
                          return (
                            <View
                              onPress={() => void pick(hit().providerId, hit().model, hit().title)}
                              role="button"
                              class={
                                selected()
                                  ? "flex-row items-center justify-between gap-2 rounded-lg bg-muted px-2.5 py-1.5"
                                  : "flex-row items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 hover:bg-accent active:bg-muted"
                              }
                            >
                              <View class="flex-row items-center gap-2 flex-1 min-w-0">
                                <Ico
                                  icon={hit().isAgent ? Terminal : Cpu}
                                  size={12}
                                  class={selected() ? SIP_ACCENT.text : "text-muted-foreground"}
                                />
                                <View class="flex-1 min-w-0">
                                  <Text class="line-clamp-1 text-[11.5px] text-foreground">
                                    {hit().title}
                                  </Text>
                                  <If when={Boolean(hit().sub)}>
                                    <Text class="line-clamp-1 text-[10px] text-muted-foreground">
                                      {hit().sub}
                                    </Text>
                                  </If>
                                </View>
                              </View>
                              <If when={selected()}>
                                <Ico icon={Check} size={12} class={SIP_ACCENT.icon} />
                              </If>
                            </View>
                          );
                        }}
                      </Each>
                    </If>
                  </View>
                }
              >
                {/* Section 1: Local CLI Coding Agents (Zero API Key!) */}
                <View class="gap-1">
                  <Text class="px-2 text-[10px] font-semibold text-muted-foreground">
                    本机 AI Agent（复用订阅，免 API Key）
                  </Text>
                  <If
                    when={localAgents().length > 0}
                    else={
                      <Text class="px-2 py-1 text-[11px] text-muted-foreground">
                        {agentsScanning()
                          ? "正在检测 Claude Code / Codex / Gemini…"
                          : "暂未检测到本机 CLI Agent"}
                      </Text>
                    }
                  >
                    <Each of={localAgents()}>
                      {(ag) => {
                        const allAgentModels = () => agentModelsFor(ag().id);
                        const isExpanded = () => Boolean(expandedAgents()[ag().id]);
                        const shownModels = () => {
                          const all = allAgentModels();
                          if (all.length <= 4) return all;
                          if (isExpanded()) return all.slice(0, 30);
                          const activeM = activeChatProviderId() === ag().id ? activeChatModel() : "";
                          const provs = (unifiedSettings()?.subcast?.providers as Record<string, Record<string, unknown>> | undefined) ?? {};
                          const savedDef = typeof provs[ag().id]?.model === "string" ? String(provs[ag().id]?.model) : "";
                          const keep = Array.from(new Set([activeM, savedDef].filter((x) => x && all.includes(x))));
                          return keep;
                        };
                        const selectedDefault = () => activeChatProviderId() === ag().id && !activeChatModel();
                        return (
                          <View class="gap-0.5">
                            <View
                              onPress={() => void pick(ag().id, "", ag().name)}
                              role="button"
                              class={
                                selectedDefault()
                                  ? "flex-row items-center justify-between rounded-lg bg-muted px-2.5 py-1.5"
                                  : "flex-row items-center justify-between rounded-lg px-2.5 py-1.5 active:bg-muted"
                              }
                            >
                              <View class="flex-row items-center gap-2 flex-1 overflow-hidden">
                                <Ico
                                  icon={Terminal}
                                  size={12}
                                  class={selectedDefault() ? SIP_ACCENT.text : "text-muted-foreground"}
                                />
                                <View class="flex-1 overflow-hidden">
                                  <Text class="line-clamp-1 text-[12px] font-medium text-foreground">
                                    {ag().name}
                                  </Text>
                                  <Text class="line-clamp-1 text-[10px] text-muted-foreground">
                                    {ag().login === "needsLogin" ? "需先在终端登录" : ag().version || "已就绪"}
                                  </Text>
                                </View>
                              </View>
                              <If when={selectedDefault()}>
                                <Ico icon={Check} size={12} class={SIP_ACCENT.icon} />
                              </If>
                            </View>
                            <Each of={shownModels()}>
                              {(mdl) => {
                                const selectedM = () => activeChatProviderId() === ag().id && activeChatModel() === mdl();
                                const shortM = () => splitModelId(mdl()).shortName;
                                return (
                                  <View
                                    onPress={() => void pick(ag().id, mdl(), `${ag().name} · ${shortM()}`)}
                                    role="button"
                                    class={
                                      selectedM()
                                        ? "flex-row items-center justify-between rounded-lg bg-muted pl-6 pr-2.5 py-1"
                                        : "flex-row items-center justify-between rounded-lg pl-6 pr-2.5 py-1 active:bg-muted"
                                    }
                                  >
                                    <Text class="flex-1 line-clamp-1 text-[11px] font-mono text-muted-foreground">
                                      {shortM()}
                                    </Text>
                                    <If when={selectedM()}>
                                      <Ico icon={Check} size={11} class={SIP_ACCENT.icon} />
                                    </If>
                                  </View>
                                );
                              }}
                            </Each>
                            <If when={allAgentModels().length > 4}>
                              <View
                                onPress={() =>
                                  expandedAgents.update((prev) => ({
                                    ...prev,
                                    [ag().id]: !prev[ag().id],
                                  }))
                                }
                                role="button"
                                style={{ cursor: "pointer" }}
                                class="pl-6 pr-2.5 py-1 rounded-lg hover:bg-accent"
                              >
                                <Text class="text-[10.5px] text-sip-accent">
                                  {isExpanded()
                                    ? "收起档位"
                                    : `展开全部 ${allAgentModels().length} 个档位（或上方搜索）`}
                                </Text>
                              </View>
                            </If>
                          </View>
                        );
                      }}
                    </Each>
                  </If>
                </View>

                {/* Section 2: Cloud & Local API Models */}
                <View class="gap-1">
                  <Text class="px-2 text-[10px] font-semibold text-muted-foreground">
                    云端与本机 API 模型
                  </Text>
                  <Each of={readyProviders()}>
                    {(p) => {
                      const models = () => providerModelsFor(p());
                      return (
                        <View class="gap-0.5">
                          <Each of={models()}>
                            {(m) => {
                              const selected = () =>
                                activeChatProviderId() === p().id &&
                                (normalizeModelId(p().id, activeChatModel()) === m() ||
                                  (!activeChatModel() && m() === normalizeModelId(p().id, p().model)));
                              return (
                                <View
                                  onPress={() =>
                                    void pick(
                                      p().id,
                                      m(),
                                      m() ? `${p().name} · ${shortModelName(m())}` : p().name
                                    )
                                  }
                                  role="button"
                                  class={
                                    selected()
                                      ? "flex-row items-center justify-between rounded-lg bg-muted px-2.5 py-1.5"
                                      : "flex-row items-center justify-between rounded-lg px-2.5 py-1.5 active:bg-muted"
                                  }
                                >
                                  <View class="flex-1 overflow-hidden">
                                    <Text class="line-clamp-1 text-[12px] text-foreground">
                                      {p().name}
                                      {m() ? ` · ${shortModelName(m())}` : ""}
                                    </Text>
                                  </View>
                                  <If when={selected()}>
                                    <Ico icon={Check} size={12} class={SIP_ACCENT.icon} />
                                  </If>
                                </View>
                              );
                            }}
                          </Each>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </If>
            </Scroll>

            {/* Footer Shortcut to Full Settings > AI Models */}
            <View
              onPress={() => {
                closePicker();
                openSettingsPage("ai");
              }}
              role="button"
              class="flex-row items-center justify-between px-3 py-2 border-t border-border bg-sidebar active:bg-muted"
            >
              <View class="flex-row items-center gap-1.5">
                <Ico icon={Settings} size={12} class="text-muted-foreground" />
                <Text class="text-[11px] font-medium text-muted-foreground">
                  配置更多模型、API Key 与 Agent…
                </Text>
              </View>
              <Text class="text-[11px] text-sip-accent">前往</Text>
            </View>
          </View>
        </Popup>
      </If>
    </View>
  );
}
