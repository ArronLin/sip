/**
 * [INPUT]: depends on nsh primitives (computed, Scroll, signal, Text, View), Input from "nsh/base", Icons, SIP_ACCENT, splitModelId from SettingsPrimitives
 * [OUTPUT]: exports AgentModelSelector with progressive disclosure (inline chips for <=6 models, collapsible searchable picker with family filters for >6 models)
 * [POS]: Embedded inside SettingsAiAgents rows to prevent flat chip-wall explosions on agents like OpenCode
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { SIP_ACCENT } from "../utils/tokens";
import { Check, ChevronDown, ChevronUp, Ico, Search, X } from "./Icons";
import { splitModelId } from "./SettingsPrimitives";

const INLINE_THRESHOLD = 6;
const MAX_VISIBLE_ROWS = 80;

const FAMILY_HINTS = [
  { id: "deepseek", label: "DeepSeek" },
  { id: "glm", label: "GLM" },
  { id: "claude", label: "Claude" },
  { id: "gpt", label: "GPT" },
  { id: "gemini", label: "Gemini" },
  { id: "qwen", label: "Qwen" },
  { id: "kimi", label: "Kimi" },
  { id: "minimax", label: "MiniMax" },
  { id: "llama", label: "Llama" },
] as const;

export function AgentModelSelector(props: {
  agentId: () => string;
  agentName: () => string;
  models: () => string[];
  selectedModel: () => string;
  onSelectModel: (modelId: string) => Promise<void>;
}) {
  const open = signal(false);
  const query = signal("");
  const activeFamily = signal("all");

  const totalCount = computed(() => props.models().length);
  const selectedParts = computed(() => splitModelId(props.selectedModel()));

  const familyFilters = computed(() => {
    const list = props.models();
    if (list.length <= 10) return [];
    const found: { id: string; label: string }[] = [{ id: "all", label: "全部" }];
    for (const fam of FAMILY_HINTS) {
      if (list.some((m) => m.toLowerCase().includes(fam.id))) {
        found.push({ id: fam.id, label: fam.label });
        if (found.length >= 7) break;
      }
    }
    return found.length > 1 ? found : [];
  });

  const filteredModels = computed(() => {
    const list = props.models();
    const fam = activeFamily();
    const q = query().trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    return list.filter((m) => {
      const low = m.toLowerCase();
      if (fam !== "all" && !low.includes(fam)) return false;
      if (tokens.length === 0) return true;
      return tokens.every((t) => low.includes(t));
    });
  });

  const visibleModels = computed(() => filteredModels().slice(0, MAX_VISIBLE_ROWS));
  const hiddenCount = computed(() => Math.max(0, filteredModels().length - MAX_VISIBLE_ROWS));

  function toggleDrawer() {
    const next = !open();
    open.set(next);
    if (!next) {
      query.set("");
      activeFamily.set("all");
    }
  }

  async function chooseModel(modelId: string) {
    await props.onSelectModel(modelId);
    open.set(false);
    query.set("");
    activeFamily.set("all");
  }

  return (
    <If when={totalCount() > 0}>
      <If
        when={totalCount() <= INLINE_THRESHOLD}
        else={
          <View class="gap-2 pt-0.5">
            {/* Compact summary strip + expand button */}
            <View class="flex-row items-center justify-between gap-2 flex-wrap">
              <View class="flex-row items-center gap-1.5 flex-1 min-w-0 flex-wrap">
                <Text class="text-[11px] text-muted-foreground">当前档位：</Text>
                <If
                  when={Boolean(props.selectedModel())}
                  else={
                    <View class="rounded-md border border-border bg-card px-2 py-0.5">
                      <Text class="text-[11px] text-muted-foreground">Agent 自带默认</Text>
                    </View>
                  }
                >
                  <View class="flex-row items-center gap-1 rounded-md bg-[#E96F1A]/12 border border-sip-dot/40 pl-2 pr-1 py-0.5">
                    <Text class="text-[11px] font-mono font-medium text-sip-accent">
                      {selectedParts().shortName}
                    </Text>
                    <If when={Boolean(selectedParts().namespace)}>
                      <Text class="text-[10px] text-muted-foreground">
                        · {selectedParts().namespace}
                      </Text>
                    </If>
                    <View
                      testID={`agent-model-clear-${props.agentId()}`}
                      onPress={() => void chooseModel("")}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded p-0.5 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] active:opacity-75"
                    >
                      <Ico icon={X} size={10} class="text-muted-foreground" />
                    </View>
                  </View>
                </If>
              </View>

              <View
                testID={`agent-models-toggle-${props.agentId()}`}
                onPress={toggleDrawer}
                role="button"
                style={{ cursor: "pointer", flexShrink: 0 }}
                class="flex-row items-center gap-1 rounded-md border border-border bg-card hover:bg-accent px-2.5 py-1 active:opacity-75"
              >
                <Text class="text-[11px] font-medium text-foreground">
                  {open() ? "收起模型" : `选择模型 (${totalCount()})`}
                </Text>
                <Ico
                  icon={open() ? ChevronUp : ChevronDown}
                  size={11}
                  class="text-muted-foreground"
                />
              </View>
            </View>

            {/* Expandable Searchable Model Picker */}
            <If when={open()}>
              <View class="rounded-xl border border-border bg-card p-3 gap-2">
                <View class="flex-row items-center gap-2 rounded-lg border border-border bg-sidebar px-2.5 py-1.5">
                  <Ico icon={Search} size={13} class="text-muted-foreground" />
                  <View class="flex-1 min-w-0">
                    <Input
                      testID={`agent-model-search-${props.agentId()}`}
                      value={query()}
                      placeholder={`搜索 ${totalCount()} 个模型（空格多词，如 deepseek high）…`}
                      onChange={(e) => query.set(e.value)}
                      class="text-[12px] text-foreground"
                    />
                  </View>
                  <If when={query().length > 0}>
                    <View
                      onPress={() => query.set("")}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded p-0.5 hover:bg-accent active:opacity-75"
                    >
                      <Ico icon={X} size={12} class="text-muted-foreground" />
                    </View>
                  </If>
                  <Text class="text-[10.5px] font-mono text-muted-foreground" style={{ flexShrink: 0 }}>
                    {filteredModels().length} / {totalCount()}
                  </Text>
                </View>

                <If when={familyFilters().length > 0}>
                  <View class="flex-row flex-wrap items-center gap-1">
                    <Each of={familyFilters()}>
                      {(fam) => {
                        const active = () => activeFamily() === fam().id;
                        return (
                          <View
                            onPress={() => activeFamily.set(fam().id)}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class={
                              active()
                                ? "rounded-full border border-transparent bg-primary px-2.5 py-0.5 active:opacity-75"
                                : "rounded-full border border-border bg-sidebar hover:bg-accent px-2.5 py-0.5 active:opacity-75"
                            }
                          >
                            <Text
                              class={
                                active()
                                  ? "text-[10.5px] font-medium text-primary-foreground"
                                  : "text-[10.5px] text-muted-foreground"
                              }
                            >
                              {fam().label}
                            </Text>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                </If>

                <Scroll style={{ maxHeight: 230 }} contentClass="gap-1">
                  <If when={!query().trim() && activeFamily() === "all"}>
                    <View
                      onPress={() => void chooseModel("")}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        !props.selectedModel()
                          ? "flex-row items-center justify-between gap-2 rounded-lg bg-[#FAF5F0] dark:bg-[#241F1B] border border-[#E7D8CC] dark:border-[#3A2E25] px-2.5 py-1.5"
                          : "flex-row items-center justify-between gap-2 rounded-lg border border-transparent hover:bg-accent px-2.5 py-1.5 active:opacity-75"
                      }
                    >
                      <Text class="text-[11.5px] font-medium text-foreground">
                        使用 {props.agentName()} 自带默认模型
                      </Text>
                      <If when={!props.selectedModel()}>
                        <Ico icon={Check} size={12} class={SIP_ACCENT.icon} />
                      </If>
                    </View>
                  </If>

                  <If
                    when={visibleModels().length > 0}
                    else={
                      <View class="py-5 items-center">
                        <Text class="text-[11.5px] text-muted-foreground">
                          没有匹配「{query() || activeFamily()}」的模型
                        </Text>
                      </View>
                    }
                  >
                    <Each of={visibleModels()}>
                      {(mdl, idx) => {
                        const parts = () => splitModelId(mdl());
                        const selected = () => props.selectedModel() === mdl();
                        return (
                          <View
                            testID={`agent-model-opt-${props.agentId()}-${idx()}`}
                            onPress={() => void chooseModel(mdl())}
                            role="button"
                            style={{ cursor: "pointer" }}
                            class={
                              selected()
                                ? "flex-row items-center justify-between gap-2 rounded-lg bg-[#FAF5F0] dark:bg-[#241F1B] border border-[#E7D8CC] dark:border-[#3A2E25] px-2.5 py-1.5"
                                : "flex-row items-center justify-between gap-2 rounded-lg border border-transparent hover:bg-accent px-2.5 py-1.5 active:opacity-75"
                            }
                          >
                            <View class="flex-1 min-w-0 flex-row items-center gap-2">
                              <Text class="line-clamp-1 text-[11.5px] font-mono font-medium text-foreground">
                                {parts().shortName}
                              </Text>
                              <If when={Boolean(parts().namespace)}>
                                <View class="rounded bg-muted px-1.5 py-0.5" style={{ flexShrink: 0 }}>
                                  <Text class="text-[9.5px] font-mono text-muted-foreground">
                                    {parts().namespace}
                                  </Text>
                                </View>
                              </If>
                            </View>
                            <If when={selected()}>
                              <Ico icon={Check} size={12} class={SIP_ACCENT.icon} />
                            </If>
                          </View>
                        );
                      }}
                    </Each>
                    <If when={hiddenCount() > 0}>
                      <View class="py-1.5 items-center">
                        <Text class="text-[11px] text-muted-foreground">
                          还有 {hiddenCount()} 个模型未显示，请输入关键词进一步缩小范围
                        </Text>
                      </View>
                    </If>
                  </If>
                </Scroll>
              </View>
            </If>
          </View>
        }
      >
        {/* Small model count (<=6): compact single-line chips */}
        <View class="flex-row flex-wrap items-center gap-1 pt-0.5">
          <Text class="text-[10.5px] text-muted-foreground">可用档位：</Text>
          <Each of={props.models()}>
            {(mdl) => {
              const selected = () => props.selectedModel() === mdl();
              const parts = () => splitModelId(mdl());
              return (
                <View
                  onPress={() => void props.onSelectModel(selected() ? "" : mdl())}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class={
                    selected()
                      ? "rounded-md bg-[#E96F1A]/12 border border-sip-dot/40 px-2 py-0.5 active:opacity-75"
                      : "rounded-md border border-border bg-card hover:bg-accent px-2 py-0.5 active:opacity-75"
                  }
                >
                  <Text
                    class={
                      selected()
                        ? "text-[10.5px] font-mono font-medium text-sip-accent"
                        : "text-[10.5px] font-mono text-muted-foreground"
                    }
                  >
                    {parts().shortName}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
    </If>
  );
}
