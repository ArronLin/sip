/**
 * [INPUT]: depends on nsh primitives (View), appStore (settingsSubTab), SettingsSegmentedTabs, SocialSettingsCard, XBookmarksSettings
 * [OUTPUT]: exports SettingsSocialPanel uniting social platform connectors and X Bookmarks sync under clean segmented sub-tabs
 * [POS]: Mounted as Settings › 社交与 X 书签 inside SettingsView
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { View } from "nsh";
import { settingsSubTab } from "../store/appStore";
import { SettingsSegmentedTabs } from "./SettingsPrimitives";
import { SocialSettingsCard } from "./SocialSettingsCard";
import { XBookmarksSettings } from "./XBookmarksSettings";

export function SettingsSocialPanel() {
  const activeTab = () => (settingsSubTab() === "x_bookmarks" ? "x_bookmarks" : "connectors");

  return (
    <View class="gap-4">
      <SettingsSegmentedTabs
        tabs={[
          { id: "connectors", label: "社交平台连接" },
          { id: "x_bookmarks", label: "X 书签同步" },
        ]}
        value={activeTab}
        onChange={(id) => settingsSubTab.set(id)}
      />

      <If when={activeTab() === "x_bookmarks"} else={<SocialSettingsCard />}>
        <XBookmarksSettings />
      </If>
    </View>
  );
}
