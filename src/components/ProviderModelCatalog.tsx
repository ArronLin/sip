/**
 * [INPUT]: SIP_ACCENT 提供品牌橙。depends on nsh primitives (computed, Scroll, signal, Text, View), Input from "nsh/base", sipApi.fetchProviderModels, RemoteModelInfo, Icons, SipButton
 * [OUTPUT]: exports ProviderModelCatalog inline saved-model manager + remote catalog fetcher with live search and quick-add
 * [POS]: Embedded inside SettingsAiPanel's active provider card so OpenRouter and OpenAI-compatible gateways support remote model discovery, filtering, pinning, and removal
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { SIP_ACCENT } from "../utils/tokens";
import { computed, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import { notify } from "../store/appStore";
import type { RemoteModelInfo } from "../types";
import { Check, ChevronDown, Plus, RefreshCw, Search, X, Ico } from "./Icons";
import { SipButton } from "./SipButton";

const MAX_VISIBLE_RESULTS = 60;

const QUICK_FILTERS = [
  { id: "all", label: "全部" },
  { id: "free", label: "免费" },
  { id: "claude", label: "Claude" },
  { id: "gpt", label: "GPT" },
  { id: "gemini", label: "Gemini" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "qwen", label: "Qwen" },
] as const;

function formatContext(len?: number): string {
  if (!len || len <= 0) return "";
  if (len >= 1_000_000) {
    const m = len / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (len >= 1_000) {
    return `${Math.round(len / 1_000)}K`;
  }
  return `${len}`;
}

export interface ProviderModelCatalogProps {
  providerId: () => string;
  providerName: () => string;
  baseUrl: () => string;
  apiKeyDraft: () => string;
  selectedModel: () => string;
  savedModels: () => string[];
  onSelectModel: (modelId: string) => void;
  onUpdateSavedModels: (nextModels: string[], setAsCurrentModel?: string) => Promise<void>;
}

export function ProviderModelCatalog(props: ProviderModelCatalogProps) {
  const catalogByProvider = signal<Record<string, RemoteModelInfo[]>>({});
  const fetchingProvider = signal<string | null>(null);
  const fetchErrorByProvider = signal<Record<string, string>>({});
  const drawerOpenByProvider = signal<Record<string, boolean>>({});
  const searchQuery = signal("");
  const activeFilter = signal<(typeof QUICK_FILTERS)[number]["id"]>("all");
  const mutatingModelId = signal<string | null>(null);

  const currentCatalog = computed(() => catalogByProvider()[props.providerId()] ?? []);
  const isFetching = computed(() => fetchingProvider() === props.providerId());
  const currentError = computed(() => fetchErrorByProvider()[props.providerId()] ?? "");
  const isDrawerOpen = computed(() => Boolean(drawerOpenByProvider()[props.providerId()]));

  const savedSet = computed(() => new Set(props.savedModels().map((m) => m.trim())));

  const canQuickAddDraft = computed(() => {
    const typed = props.selectedModel().trim();
    return typed.length > 0 && !savedSet().has(typed);
  });

  const filteredAll = computed(() => {
    const list = currentCatalog();
    const q = searchQuery().trim().toLowerCase();
    const f = activeFilter();
    return list.filter((m) => {
      if (f === "free" && !m.isFree) return false;
      if (f !== "all" && f !== "free") {
        const hay = `${m.id} ${m.name}`.toLowerCase();
        if (!hay.includes(f)) return false;
      }
      if (!q) return true;
      const tokens = q.split(/\s+/).filter(Boolean);
      const hay = `${m.id} ${m.name}${m.isFree ? " free 免费" : ""}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  });

  const visibleResults = computed(() => filteredAll().slice(0, MAX_VISIBLE_RESULTS));
  const hiddenCount = computed(() => Math.max(0, filteredAll().length - MAX_VISIBLE_RESULTS));

  async function pullModels() {
    const pid = props.providerId();
    if (fetchingProvider()) return;
    fetchingProvider.set(pid);
    fetchErrorByProvider.update((prev) => ({ ...prev, [pid]: "" }));
    try {
      const res = await sipApi.fetchProviderModels(
        pid,
        props.baseUrl().trim() || undefined,
        props.apiKeyDraft().trim() || undefined
      );
      catalogByProvider.update((prev) => ({ ...prev, [pid]: res.models }));
      drawerOpenByProvider.update((prev) => ({ ...prev, [pid]: true }));
      searchQuery.set("");
      activeFilter.set("all");
      if (res.models.length === 0) {
        fetchErrorByProvider.update((prev) => ({
          ...prev,
          [pid]: "接口已连通，但未返回可用模型列表，可直接在上方手动填写模型名。",
        }));
      } else {
        notify(`已拉取 ${props.providerName()} ${res.models.length} 个模型`);
      }
    } catch (e) {
      const msg = String(e);
      fetchErrorByProvider.update((prev) => ({ ...prev, [pid]: msg }));
      notify(`拉取模型列表失败：${msg}`, "error");
    } finally {
      fetchingProvider.set(null);
    }
  }

  function toggleDrawer() {
    const pid = props.providerId();
    drawerOpenByProvider.update((prev) => ({ ...prev, [pid]: !prev[pid] }));
  }

  async function toggleSavedModel(modelId: string) {
    const id = modelId.trim();
    if (!id || mutatingModelId()) return;
    mutatingModelId.set(id);
    try {
      const current = props.savedModels();
      if (current.includes(id)) {
        const next = current.filter((m) => m !== id);
        await props.onUpdateSavedModels(next);
      } else {
        const next = [...current, id];
        await props.onUpdateSavedModels(next);
      }
    } finally {
      mutatingModelId.set(null);
    }
  }

  async function pickAndAddModel(modelId: string) {
    const id = modelId.trim();
    if (!id || mutatingModelId()) return;
    mutatingModelId.set(id);
    try {
      const current = props.savedModels();
      const next = current.includes(id) ? current : [...current, id];
      props.onSelectModel(id);
      await props.onUpdateSavedModels(next, id);
    } finally {
      mutatingModelId.set(null);
    }
  }

  return (
    <View class="gap-2.5">
      {/* Header: Saved Models + Pull Remote Catalog Action */}
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-[11px] font-medium text-[#6E6B65] dark:text-[#9C978E]">
          常用模型（点击选用，自动同步至问答切换器）
        </Text>
        <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
          <If when={currentCatalog().length > 0}>
            <View
              onPress={toggleDrawer}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center gap-1 rounded-md border border-[#E2DFD7] dark:border-[#2E2C28] bg-white dark:bg-[#1C1B18] hover:bg-[#F4F3EF] dark:hover:bg-[#242320] px-2 py-1 active:opacity-75"
            >
              <Text class="text-[11px] text-[#5C5952] dark:text-[#B5B0A6]">
                {isDrawerOpen() ? "收起搜索" : `搜索模型 (${currentCatalog().length})`}
              </Text>
              <Ico icon={ChevronDown} size={11} class="text-[#8A867E]" />
            </View>
          </If>
          <SipButton
            label={() =>
              currentCatalog().length > 0 ? "刷新模型" : "拉取模型列表"
            }
            loadingLabel="拉取中…"
            icon={RefreshCw}
            size="xs"
            variant="secondary"
            loading={isFetching}
            onPress={() => void pullModels()}
          />
        </View>
      </View>

      {/* Saved Model Chips (with inline remove + quick-add current input) */}
      <View class="flex-row flex-wrap items-center gap-1.5">
        <Each of={props.savedModels()}>
          {(m) => {
            const active = () => props.selectedModel().trim() === m();
            return (
              <View
                class={
                  active()
                    ? "flex-row items-center gap-1 rounded-md bg-[#E96F1A]/12 border border-[#E96F1A]/40 pl-2 pr-1 py-0.5"
                    : "flex-row items-center gap-1 rounded-md border border-[#E2DFD7] dark:border-[#2E2C28] bg-white dark:bg-[#1C1B18] hover:bg-[#F4F3EF] dark:hover:bg-[#242320] pl-2 pr-1 py-0.5"
                }
              >
                <View
                  onPress={() => props.onSelectModel(m())}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class="active:opacity-75"
                >
                  <Text
                    class={
                      active()
                        ? "text-[11px] font-mono font-medium text-[#AF490C] dark:text-[#FFA45C]"
                        : "text-[11px] font-mono text-[#4A4741] dark:text-[#C5C0B6]"
                    }
                  >
                    {m()}
                  </Text>
                </View>
                <View
                  onPress={() => void toggleSavedModel(m())}
                  role="button"
                  style={{ cursor: "pointer" }}
                  class="rounded p-0.5 hover:bg-[#E7E5DF] dark:hover:bg-[#322F2A] active:opacity-75"
                >
                  <Ico icon={X} size={10} class="text-[#8A867E]" />
                </View>
              </View>
            );
          }}
        </Each>
        <If when={canQuickAddDraft()}>
          <View
            onPress={() => void toggleSavedModel(props.selectedModel())}
            role="button"
            style={{ cursor: "pointer" }}
            class="flex-row items-center gap-1 rounded-md border border-dashed border-[#E96F1A]/45 bg-[#E96F1A]/5 hover:bg-[#E96F1A]/10 px-2 py-0.5 active:opacity-75"
          >
            <Ico icon={Plus} size={10} class={SIP_ACCENT.icon} />
            <Text class="text-[11px] text-[#AF490C] dark:text-[#FFA45C]">
              添加到常用
            </Text>
          </View>
        </If>
        <If when={props.savedModels().length === 0 && !canQuickAddDraft()}>
          <Text class="text-[11px] text-[#9A958C]">
            暂无常用模型，点击右侧「拉取模型列表」搜索添加，或在上方直接输入模型 ID。
          </Text>
        </If>
      </View>

      {/* Inline Error Banner (Proximity Feedback) */}
      <If when={currentError().length > 0}>
        <View class="rounded-lg bg-red-50 dark:bg-red-950/45 border border-red-200 dark:border-red-900 px-3 py-2">
          <Text class="text-[11.5px] text-red-700 dark:text-red-300">{currentError()}</Text>
        </View>
      </If>

      {/* Remote Catalog Search & Quick-Add Box */}
      <If when={isDrawerOpen() && currentCatalog().length > 0}>
        <View class="rounded-xl border border-[#E2DFD7] dark:border-[#2E2C28] bg-white dark:bg-[#1A1917] p-3 gap-2.5">
          {/* Search Input Row */}
          <View class="flex-row items-center gap-2 rounded-lg border border-[#DDD9D0] dark:border-[#33312C] bg-[#FAF9F7] dark:bg-[#141311] px-2.5 py-1.5">
            <Ico icon={Search} size={13} class="text-[#8A867E]" />
            <View class="flex-1 min-w-0">
              <Input
                value={searchQuery()}
                placeholder={`在 ${currentCatalog().length} 个模型中搜索，如 claude / gemini / gpt / deepseek / free…`}
                onChange={(e) => searchQuery.set(e.value)}
                class="text-[12px] text-[#1C1B18] dark:text-[#F5F2EB]"
              />
            </View>
            <If when={searchQuery().length > 0}>
              <View
                onPress={() => searchQuery.set("")}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded p-0.5 hover:bg-[#E7E5DF] dark:hover:bg-[#2C2A26] active:opacity-75"
              >
                <Ico icon={X} size={12} class="text-[#8A867E]" />
              </View>
            </If>
            <Text class="text-[10.5px] text-[#8A867E]" style={{ flexShrink: 0 }}>
              {filteredAll().length} / {currentCatalog().length}
            </Text>
          </View>

          {/* Quick Vendor / Free Filters for Large Catalogs (e.g. OpenRouter) */}
          <If when={currentCatalog().length > 16}>
            <View class="flex-row flex-wrap items-center gap-1">
              <Each of={QUICK_FILTERS as unknown as { id: (typeof QUICK_FILTERS)[number]["id"]; label: string }[]}>
                {(flt) => {
                  const selected = () => activeFilter() === flt().id;
                  return (
                    <View
                      onPress={() => activeFilter.set(flt().id)}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class={
                        selected()
                          ? "rounded-full bg-[#181715] dark:bg-[#F5F4F2] px-2.5 py-0.5 active:opacity-75"
                          : "rounded-full bg-[#F5F3EE] dark:bg-[#242320] hover:bg-[#EAE7E0] dark:hover:bg-[#2D2B27] px-2.5 py-0.5 active:opacity-75"
                      }
                    >
                      <Text
                        class={
                          selected()
                            ? "text-[10.5px] font-medium text-white dark:text-[#1C1B18]"
                            : "text-[10.5px] text-[#5C5952] dark:text-[#B5B0A6]"
                        }
                      >
                        {flt().label}
                      </Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>

          {/* Scrollable Model Results */}
          <If
            when={visibleResults().length > 0}
            else={
              <View class="py-5 items-center">
                <Text class="text-[12px] text-[#8A867E]">
                  没有匹配「{searchQuery() || activeFilter()}」的模型，换个关键词试试
                </Text>
              </View>
            }
          >
            <Scroll style={{ maxHeight: 270 }} contentClass="gap-1">
              <Each of={visibleResults()}>
                {(item) => {
                  const added = () => savedSet().has(item().id);
                  const isCurrent = () => props.selectedModel().trim() === item().id;
                  const ctxText = () => formatContext(item().contextLength);
                  const showTitle = () =>
                    item().name && item().name.toLowerCase() !== item().id.toLowerCase();
                  return (
                    <View
                      class={
                        isCurrent()
                          ? "flex-row items-center justify-between gap-2.5 rounded-lg bg-[#FAF5F0] dark:bg-[#241F1B] border border-[#E7D8CC] dark:border-[#3A2E25] px-2.5 py-2"
                          : "flex-row items-center justify-between gap-2.5 rounded-lg border border-transparent hover:bg-[#FAF9F7] dark:hover:bg-[#22201D] px-2.5 py-2"
                      }
                    >
                      <View class="flex-1 min-w-0 gap-0.5">
                        <View class="flex-row items-center gap-1.5 flex-wrap">
                          <Text class="line-clamp-1 text-[12px] font-mono font-medium text-[#1C1B18] dark:text-[#F5F2EB]">
                            {item().id}
                          </Text>
                          <If when={ctxText().length > 0}>
                            <View class="rounded bg-[#F2F0EB] dark:bg-[#2A2824] px-1.5 py-0.5">
                              <Text class="text-[9.5px] font-mono text-[#6E6B65] dark:text-[#A8A39A]">
                                {ctxText()}
                              </Text>
                            </View>
                          </If>
                          <If when={item().isFree}>
                            <View class="rounded bg-emerald-50 dark:bg-emerald-950/60 px-1.5 py-0.5">
                              <Text class="text-[9.5px] font-medium text-emerald-700 dark:text-emerald-300">
                                免费
                              </Text>
                            </View>
                          </If>
                        </View>
                        <If when={showTitle()}>
                          <Text class="line-clamp-1 text-[11px] text-[#8A867E]">
                            {item().name}
                          </Text>
                        </If>
                      </View>

                      <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                        <View
                          onPress={() => void pickAndAddModel(item().id)}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            isCurrent()
                              ? "rounded-md bg-[#E96F1A]/12 border border-[#E96F1A]/35 px-2 py-1"
                              : "rounded-md border border-[#E2DFD7] dark:border-[#2E2C28] bg-white dark:bg-[#1C1B18] hover:bg-[#F2EFE8] dark:hover:bg-[#282622] px-2 py-1 active:opacity-75"
                          }
                        >
                          <Text
                            class={
                              isCurrent()
                                ? "text-[11px] font-medium text-[#AF490C] dark:text-[#FFA45C]"
                                : "text-[11px] text-[#4A4741] dark:text-[#C5C0B6]"
                            }
                          >
                            {isCurrent() ? "当前模型" : "选用"}
                          </Text>
                        </View>
                        <View
                          onPress={() => void toggleSavedModel(item().id)}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            added()
                              ? "flex-row items-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-950/55 border border-emerald-200 dark:border-emerald-900 px-2 py-1 active:opacity-75"
                              : "flex-row items-center gap-1 rounded-md bg-[#181715] dark:bg-[#F5F4F2] hover:opacity-90 px-2 py-1 active:opacity-75"
                          }
                        >
                          <Ico
                            icon={added() ? Check : Plus}
                            size={11}
                            class={
                              added()
                                ? "text-emerald-700 dark:text-emerald-300"
                                : "text-white dark:text-[#1C1B18]"
                            }
                          />
                          <Text
                            class={
                              added()
                                ? "text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
                                : "text-[11px] font-medium text-white dark:text-[#1C1B18]"
                            }
                          >
                            {added() ? "已添加" : "添加"}
                          </Text>
                        </View>
                      </View>
                    </View>
                  );
                }}
              </Each>
              <If when={hiddenCount() > 0}>
                <View class="py-2 items-center">
                  <Text class="text-[11px] text-[#8A867E]">
                    还有 {hiddenCount()} 个匹配模型未展开，输入更精确关键词即可秒查
                  </Text>
                </View>
              </If>
            </Scroll>
          </If>
        </View>
      </If>
    </View>
  );
}
