/**
 * [INPUT]: depends on nsh primitives (View), SettingsBrainMcpSection, SettingsAnkiCard
 * [OUTPUT]: exports SettingsIntegrationsPanel uniting external MCP Agent connections and AnkiConnect vocabulary sync
 * [POS]: Mounted as Settings › 外部连接 inside SettingsView
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { View } from "nsh";
import { SettingsAnkiCard } from "./SettingsAnkiCard";
import { SettingsBrainMcpSection } from "./SettingsBrainMcpPanel";

export function SettingsIntegrationsPanel() {
  return (
    <View class="gap-5">
      <SettingsBrainMcpSection />
      <SettingsAnkiCard />
    </View>
  );
}
