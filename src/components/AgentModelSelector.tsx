/**
 * [INPUT]: MagpieModelPickerPanel, MagpieEffortPicker, isNamedFreeModel from MagpieModelPicker; BrandIcon, inferBrandId, inferVendorGroup from BrandIcon; Popup/popupAnchor from Popup; splitModelId from SettingsPrimitives; nsh primitives; escapeDismissTick from appStore; Icons
 * [OUTPUT]: exports AgentModelSelector — yetone/magpie-style compact model pill + adjacent effort pill with two-column icon-rail picker, favorites, vendor grouping, and custom model id entry
 * [POS]: Embedded inside SettingsAiAgents rows to provide Magpie-grade model & reasoning-effort selection without chip-wall clutter
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, effect, signal, Text, View } from "nsh";
import { escapeDismissTick } from "../store/appStore";
import { BrandIcon, inferBrandId, inferVendorGroup } from "./BrandIcon";
import { ChevronDown, Ico } from "./Icons";
import {
  isNamedFreeModel,
  MagpieEffortPicker,
  MagpieModelPickerPanel,
  type MagpiePickerOption,
} from "./MagpieModelPicker";
import { Popup, popupAnchor } from "./Popup";
import { splitModelId } from "./SettingsPrimitives";

export function AgentModelSelector(props: {
  agentId: () => string;
  agentName: () => string;
  models: () => string[];
  selectedModel: () => string;
  onSelectModel: (modelId: string) => Promise<void>;
  efforts?: () => string[];
  selectedEffort?: () => string;
  onSelectEffort?: (effort: string) => Promise<void>;
}) {
  const anchor = popupAnchor();
  const open = signal(false);
  let lastEsc = escapeDismissTick();

  effect(() => {
    const t = escapeDismissTick();
    if (t !== lastEsc) {
      lastEsc = t;
      open.set(false);
    }
  });

  const totalCount = computed(() => props.models().length);
  const selectedParts = computed(() => splitModelId(props.selectedModel()));
  const availableEfforts = computed(() => props.efforts?.() ?? []);
  const currentEffort = computed(() => props.selectedEffort?.() ?? "");

  const pickerOptions = computed<MagpiePickerOption[]>(() => {
    const agId = props.agentId();
    const agName = props.agentName();
    const agBrand = inferBrandId(agId, "", true);

    const opts: MagpiePickerOption[] = [
      {
        id: `${agId}::`,
        providerId: agId,
        model: "",
        label: "Default",
        note: `使用 ${agName} 自带默认模型`,
        group: "",
        iconBrand: agBrand,
        isDefault: true,
        isAgent: true,
      },
    ];

    for (const mdl of props.models()) {
      const parts = splitModelId(mdl);
      const vg = inferVendorGroup(mdl, agName);
      opts.push({
        id: `${agId}::${mdl}`,
        providerId: agId,
        model: mdl,
        label: parts.shortName,
        note: parts.namespace ? `${parts.namespace} · via ${agName}` : vg.group !== agName ? `${vg.group} · via ${agName}` : undefined,
        group: vg.group,
        groupIconBrand: vg.brand ?? agBrand,
        iconBrand: inferBrandId(agId, mdl, false),
        isFree: isNamedFreeModel(mdl, parts.shortName),
        isAgent: true,
      });
    }

    return opts;
  });

  const selectedOptionId = computed(() => `${props.agentId()}::${props.selectedModel()}`);

  async function chooseModel(modelId: string) {
    open.set(false);
    await props.onSelectModel(modelId);
  }

  return (
    <If when={totalCount() > 0 || availableEfforts().length > 0}>
      <View class="flex-row flex-wrap items-center gap-2 pt-0.5">
        {/* Magpie-Style Compact Model Trigger Pill */}
        <If when={totalCount() > 0}>
          <View class="relative">
            <View
              ref={anchor.ref}
              testID={`agent-models-toggle-${props.agentId()}`}
              onPress={() => open.update((v) => !v)}
              role="button"
              style={{ cursor: "pointer" }}
              class={
                open()
                  ? "flex-row items-center gap-1.5 rounded-lg border border-primary/50 bg-card px-2.5 py-1"
                  : "flex-row items-center gap-1.5 rounded-lg border border-border bg-card hover:bg-accent px-2.5 py-1 active:opacity-75"
              }
            >
              <BrandIcon
                providerId={props.agentId()}
                modelId={props.selectedModel()}
                preferProvider={!props.selectedModel()}
                size={14}
              />
              <Text class="line-clamp-1 text-[11.5px] font-medium text-foreground max-w-[200px]">
                {props.selectedModel() ? selectedParts().shortName : "Default"}
              </Text>
              <If when={!props.selectedModel()}>
                <Text class="text-[10.5px] text-muted-foreground">({totalCount()})</Text>
              </If>
              <Ico icon={ChevronDown} size={11} class="text-muted-foreground" />
            </View>

            <If when={open()}>
              <Popup anchor={anchor} close={() => open.set(false)}>
                <MagpieModelPickerPanel
                  options={pickerOptions}
                  selectedId={selectedOptionId}
                  onSelect={(opt) => void chooseModel(opt.model)}
                  allowCustomModelId
                  onPickCustomModelId={(raw) => void chooseModel(raw)}
                  searchTestID={`agent-model-search-${props.agentId()}`}
                  placeholder="筛选模型，或输入任意模型 ID…"
                  width={436}
                  maxHeight={380}
                />
              </Popup>
            </If>
          </View>
        </If>

        {/* Magpie-Style Adjacent Effort Pill */}
        <If when={availableEfforts().length > 0 && Boolean(props.onSelectEffort)}>
          <MagpieEffortPicker
            levels={availableEfforts}
            value={currentEffort}
            onChange={(lvl) => void props.onSelectEffort?.(lvl)}
            label="effort"
            testIDPrefix={`agent-effort-chip-${props.agentId()}`}
          />
        </If>
      </View>
    </If>
  );
}
