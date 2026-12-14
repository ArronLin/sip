/**
 * [INPUT]: SIP_ACCENT 提供品牌橙。depends on WatchFolders, nsh primitives, Input from "nsh/base", sipApi, appStore, bookStore, Icons, SipButton
 * [OUTPUT]: exports SettingsBooksSection managing Book Library storage & link mode, 6 starter books restore, custom font import, lookup/translation defaults, Calibre path, AnkiConnect sync, and Kindle config
 * [POS]: Dedicated「书籍与设备」category panel inside standalone SettingsView
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { SIP_ACCENT } from "../utils/tokens";
import { WatchFolders } from "./WatchFolders";
import { WebDavSettings } from "./WebDavSettings";
import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import { notify } from "../store/appStore";
import {
  bookAppearance,
  books,
  calibreModalOpen,
  importCustomFontViaPicker,
  kindleModalBookId,
  reloadBooks,
  restoreStarterLibrary,
  updateBookAppearance,
} from "../store/bookStore";
import {
  ArrowLeftRight,
  BookMarked,
  BookOpen,
  Check,
  FolderSync,
  Ico,
  Languages,
  RefreshCw,
  Upload,
} from "./Icons";
import { SipButton } from "./SipButton";

export function SettingsBooksSection() {
  const customDir = signal(bookAppearance().customLibraryDir || "");
  const ankiUrl = signal("http://127.0.0.1:8765");
  const ankiDeck = signal("Sip · 细品生词本");
  const ankiTesting = signal(false);
  const ankiSyncing = signal(false);
  const ankiStatus = signal<string | null>(null);
  const restoring = signal(false);

  return (
    <View class="gap-5">
      <WebDavSettings />
      <WatchFolders/>
      {/* Storage & Import Strategy */}
      <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-4">
        <View class="flex-row items-center gap-2">
          <Ico icon={BookOpen} size={14} class={SIP_ACCENT.icon} />
          <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
            书籍存储
          </Text>
        </View>

        <View class="flex-row gap-2.5">
          {(
            [
              ["copy", "复制到书库", "移动原文件后仍可阅读"],
              ["link", "保留原位置", "节省空间，请勿移动原文件"],
            ] as const
          ).map(([mode, title, desc]) => (
            <View
              onPress={() => void updateBookAppearance({ importMode: mode })}
              role="button"
              style={{ cursor: "pointer" }}
              class={
                bookAppearance().importMode === mode
                  ? "flex-1 rounded-xl border-2 border-[#E96F1A] bg-[#FAF9F7] dark:bg-[#221D19] p-3.5 gap-1 active:opacity-80"
                  : "flex-1 rounded-xl border border-[#E7E5DF] dark:border-[#2C2A27] bg-[#FAF9F7]/60 dark:bg-[#141311] p-3.5 gap-1 hover:bg-[#FAF9F7] active:opacity-80"
              }
            >
              <Text class="text-[13px] font-semibold text-[#181715] dark:text-[#F5F4F0]">{title}</Text>
              <Text class="text-[11.5px] leading-[17px] text-[#75716B]">{desc}</Text>
            </View>
          ))}
        </View>

        <View class="gap-1.5">
          <Text class="text-[11.5px] font-medium text-[#6E6B65] dark:text-[#9C978E]">
            书库位置（留空使用默认目录）
          </Text>
          <View class="flex-row items-center gap-2">
            <View class="flex-1">
              <Input
                value={customDir()}
                onChange={(e) => { const v = e.value; customDir.set(v) }}
                placeholder="~/Library/Application Support/ai.qiaomu.sip/books"
                class="h-9 rounded-lg border border-[#DDD9D0] dark:border-[#33312C] bg-[#FAF9F7] dark:bg-[#141311] px-3 text-[12.5px]"
              />
            </View>
            <SipButton
              label="浏览…" onPress={async()=>{
                try{const {path}=await sipApi.pickLocalFolder("选择书库位置"); if(path)customDir.set(path);}
                catch(e){notify(String(e),"error");}
              }}/>
            <SipButton
              label="保存"
              size="sm"
              variant="primary"
              onPress={async () => {
                await updateBookAppearance({ customLibraryDir: customDir().trim() });
                notify("已更新书库目录");
              }}
            />
          </View>
        </View>

        <View class="flex-row items-center gap-2 pt-0.5">
          <SipButton
            label="恢复示例书"
            loading={() => restoring()}
            icon={RefreshCw}
            size="sm"
            variant="secondary"
            onPress={async () => {
              restoring.set(true);
              try {
                await restoreStarterLibrary();
              } finally {
                restoring.set(false);
              }
            }}
          />
          <SipButton
            label="导入阅读字体"
            icon={Upload}
            size="sm"
            variant="secondary"
            onPress={() => void importCustomFontViaPicker()}
          />
        </View>
      </View>

      {/* Selection Translation & Lookup Defaults */}
      <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-3.5">
        <View class="flex-row items-center gap-2">
          <Ico icon={Languages} size={14} class={SIP_ACCENT.icon} />
          <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
            划词翻译
          </Text>
        </View>
        <View class="flex-row items-center justify-between">
          <Text class="text-[12.5px] text-[#55524C] dark:text-[#B5B1AA]">翻译引擎</Text>
          <View class="flex-row gap-1.5">
            <SipButton
              label="Google 翻译"
              size="xs"
              variant={bookAppearance().translateEngine === "google" ? "primary" : "secondary"}
              onPress={() => void updateBookAppearance({ translateEngine: "google" })}
            />
            <SipButton
              label="AI 语境翻译"
              size="xs"
              variant={bookAppearance().translateEngine === "ai" ? "primary" : "secondary"}
              onPress={() => void updateBookAppearance({ translateEngine: "ai" })}
            />
          </View>
        </View>
        <View class="flex-row items-center justify-between">
          <Text class="text-[12.5px] text-[#55524C] dark:text-[#B5B1AA]">目标语言</Text>
          <View class="flex-row gap-1.5">
            {(
              [
                ["zh-CN", "简体中文"],
                ["zh-TW", "繁體中文"],
                ["en", "English"],
                ["ja", "日本語"],
              ] as const
            ).map(([code, lbl]) => (
              <SipButton
                label={lbl}
                size="xs"
                variant={bookAppearance().translateTo === code ? "primary" : "secondary"}
                onPress={() => void updateBookAppearance({ translateTo: code })}
              />
            ))}
          </View>
        </View>
      </View>

      {/* Desktop Power Tools: Calibre & Kindle */}
      <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-3">
        <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
          Calibre 与阅读器
        </Text>
        <View class="flex-row flex-wrap gap-2">
          <SipButton
            label="从 Calibre 导入"
            icon={BookMarked}
            size="sm"
            variant="secondary"
            onPress={() => calibreModalOpen.set(true)}
          />
          <SipButton
            label="Kindle / KOReader 双向同步"
            icon={ArrowLeftRight}
            size="sm"
            variant="secondary"
            onPress={() => {
              const first = books()[0];
              kindleModalBookId.set(first ? first.id : "__sync__");
            }}
          />
        </View>
      </View>
      {/* AnkiConnect Real-Time Sync */}
      <View class="rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-3.5">
        <View class="flex-row items-center gap-2">
          <Ico icon={Check} size={14} class={SIP_ACCENT.icon} />
          <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
            同步生词到 Anki
          </Text>
          <Text class="text-[11.5px] text-[#8E8A84]">· 插件码 2055492159</Text>
        </View>
        <View class="flex-row gap-2">
          <View class="flex-1">
            <Input
              value={ankiUrl()}
              onChange={(e) => { const v = e.value; ankiUrl.set(v) }}
              placeholder="http://127.0.0.1:8765"
              class="h-9 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#1D1C1A] px-3 text-[12.5px]"
            />
          </View>
          <View class="flex-1">
            <Input
              value={ankiDeck()}
              onChange={(e) => { const v = e.value; ankiDeck.set(v) }}
              placeholder="牌组名（如 Sip · 细品生词本）"
              class="h-9 rounded-lg border border-[#E4E0D8] dark:border-[#302E2A] bg-white dark:bg-[#1D1C1A] px-3 text-[12.5px]"
            />
          </View>
        </View>
        <View class="flex-row items-center gap-2">
          <SipButton
            label="测试连接"
            loading={() => ankiTesting()}
            variant="secondary"
            onPress={async () => {
              ankiTesting.set(true);
              ankiStatus.set(null);
              try {
                const res = await sipApi.ankiSync({
                  url: ankiUrl().trim(),
                  deck: ankiDeck().trim(),
                  testOnly: true,
                });
                ankiStatus.set(`✓ 连接成功（AnkiConnect v${String(res.version ?? 6)}）`);
              } catch (e) {
                ankiStatus.set(`连接失败：${String(e)}`);
              } finally {
                ankiTesting.set(false);
              }
            }}
          />
          <SipButton
            label="同步全部生词"
            loading={() => ankiSyncing()}
            variant="primary"
            onPress={async () => {
              ankiSyncing.set(true);
              ankiStatus.set(null);
              try {
                const res = await sipApi.ankiSync({
                  url: ankiUrl().trim(),
                  deck: ankiDeck().trim(),
                });
                ankiStatus.set(`✓ 同步完成：新增 ${res.added ?? 0} 词，跳过已存在 ${res.skipped ?? 0} 词`);
                notify(`已同步 ${res.added ?? 0} 个生词到 Anki`);
              } catch (e) {
                ankiStatus.set(`同步失败：${String(e)}`);
              } finally {
                ankiSyncing.set(false);
              }
            }}
          />
        </View>
        <If when={Boolean(ankiStatus())}>
          <Text class="text-[12px] text-[#55524C] dark:text-[#B5B1AA]">{ankiStatus()}</Text>
        </If>
      </View>

    </View>
  );
}
