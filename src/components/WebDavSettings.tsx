/**
 * [INPUT]: SIP_ACCENT、nsh 原语、Input、ArtToggle、SipButton、Icons 与 bookStore 的 WebDAV 状态与同步接口。
 * [OUTPUT]: WebDavSettings 供「设置 → 书籍与同步」与书架弹窗复用；useWebDavSync 在桌面运行期间静默自动同步。
 * [POS]: 书籍 WebDAV 云同步配置卡片与后台调度钩子，已配置时默认收起表单只呈摘要，未配置时按服务商预设引导填写。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cleanup, effect, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import { notify } from "../store/appStore";
import {
  reloadWebDavStatus,
  syncWebDavNow,
  webDavStatus,
  webDavSyncing,
} from "../store/bookStore";
import type { WebDavPresetId } from "../types";
import { SIP_ACCENT } from "../utils/tokens";
import { ArtToggle } from "./ArtControls";
import { Cloud, Ico, RefreshCw } from "./Icons";
import { SipButton } from "./SipButton";

const PRESETS: readonly {
  id: WebDavPresetId;
  label: string;
  url: string;
  placeholder: string;
  userLabel: string;
  userPlaceholder: string;
  passLabel: string;
  passPlaceholder: string;
  hint: string;
}[] = [
  {
    id: "nutstore",
    label: "坚果云",
    url: "https://dav.jianguoyun.com/dav/",
    placeholder: "https://dav.jianguoyun.com/dav/",
    userLabel: "坚果云邮箱",
    userPlaceholder: "name@example.com",
    passLabel: "应用密码",
    passPlaceholder: "在坚果云网页版安全选项中生成",
    hint: "坚果云网页版 → 账户信息 → 安全选项 → 第三方应用管理，新建一个应用密码粘贴到下方即可。",
  },
  {
    id: "nextcloud",
    label: "Nextcloud",
    url: "",
    placeholder: "https://你的域名/remote.php/dav/files/用户名/",
    userLabel: "用户名",
    userPlaceholder: "Nextcloud 登录用户名",
    passLabel: "应用密码",
    passPlaceholder: "建议在安全设置中生成应用密码",
    hint: "支持 Nextcloud 与 ownCloud，填写 WebDAV 地址与账号即可。",
  },
  {
    id: "synology",
    label: "群晖 NAS",
    url: "",
    placeholder: "https://nas.example.com:5006",
    userLabel: "NAS 账号",
    userPlaceholder: "群晖用户名",
    passLabel: "密码",
    passPlaceholder: "群晖登录密码",
    hint: "需在群晖套件中心开启 WebDAV Server（默认 HTTPS 端口 5006）。",
  },
  {
    id: "alist",
    label: "Alist / OpenList",
    url: "",
    placeholder: "https://你的域名/dav",
    userLabel: "账号",
    userPlaceholder: "Alist 用户名",
    passLabel: "密码",
    passPlaceholder: "Alist 密码",
    hint: "可直接指向网盘里已有的电子书文件夹，Sip 会自动识别并按需下载阅读。",
  },
  {
    id: "custom",
    label: "其他",
    url: "",
    placeholder: "https://example.com/dav/",
    userLabel: "账号",
    userPlaceholder: "WebDAV 用户名",
    passLabel: "密码",
    passPlaceholder: "WebDAV 密码",
    hint: "支持任意标准 WebDAV 网盘或自建服务。",
  },
];

const fieldCls =
  "h-9 rounded-lg border border-[#DDD9D0] dark:border-[#33312C] bg-[#FAF9F7] dark:bg-[#141311] px-3 text-[12.5px] text-[#181715] dark:text-[#F5F4F0]";

function presetLabel(id: string): string {
  return PRESETS.find((p) => p.id === id)?.label ?? "WebDAV";
}

function formatSyncTime(ts: number): string {
  if (!ts) return "尚未同步";
  const diff = Date.now() - ts;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes()
  ).padStart(2, "0")}`;
}

export function useWebDavSync() {
  const first = setTimeout(() => {
    void reloadWebDavStatus().then((st) => {
      if (st?.configured && st.config.enabled && st.config.autoSync) {
        void syncWebDavNow(false);
      }
    });
  }, 8000);
  const interval = setInterval(() => {
    const st = webDavStatus();
    if (st?.configured && st.config.enabled && st.config.autoSync) {
      void syncWebDavNow(false);
    }
  }, 180_000);
  cleanup(() => {
    clearTimeout(first);
    clearInterval(interval);
  });
}

export function WebDavSettings(props: { inDialog?: boolean }) {
  if (!webDavStatus()) void reloadWebDavStatus();

  const preset = signal<string>("nutstore");
  const url = signal("https://dav.jianguoyun.com/dav/");
  const remoteDir = signal("/SipBooks");
  const username = signal("");
  const password = signal("");
  const enabled = signal(true);
  const autoSync = signal(true);
  const onDemandDownload = signal(true);

  const hydrated = signal(false);
  const editing = signal(false);
  const confirmDisconnect = signal(false);
  const testing = signal(false);
  const saving = signal(false);
  const disconnecting = signal(false);
  const feedback = signal<{ ok: boolean; text: string } | null>(null);

  function hydrateFromStatus(st = webDavStatus()) {
    if (!st) return;
    const nextPreset = st.config.preset || "nutstore";
    preset.set(nextPreset);
    url.set(st.config.url || (nextPreset === "nutstore" ? "https://dav.jianguoyun.com/dav/" : ""));
    remoteDir.set(st.config.remoteDir || "/SipBooks");
    username.set(st.config.username || "");
    password.set("");
    enabled.set(st.configured ? st.config.enabled : true);
    autoSync.set(st.config.autoSync !== false);
    onDemandDownload.set(st.config.onDemandDownload !== false);
  }

  effect(() => {
    const st = webDavStatus();
    if (!st || hydrated()) return;
    hydrated.set(true);
    hydrateFromStatus(st);
  });

  const activePreset = () => PRESETS.find((p) => p.id === preset()) ?? PRESETS[0];
  const configured = () => Boolean(webDavStatus()?.configured);
  const showForm = () => !configured() || editing();
  const busy = () => testing() || saving() || disconnecting() || webDavSyncing();

  function selectPreset(id: WebDavPresetId) {
    preset.set(id);
    const p = PRESETS.find((x) => x.id === id);
    if (p && p.url) {
      url.set(p.url);
    } else if (url() === "https://dav.jianguoyun.com/dav/") {
      url.set("");
    }
    feedback.set(null);
  }

  async function handleTest() {
    if (busy()) return;
    testing.set(true);
    feedback.set(null);
    try {
      const res = await sipApi.testWebDav({
        url: url().trim(),
        remoteDir: remoteDir().trim() || "/SipBooks",
        username: username().trim(),
        password: password() || undefined,
      });
      feedback.set({ ok: true, text: res.message });
    } catch (e) {
      feedback.set({ ok: false, text: `连接失败：${String(e)}` });
    } finally {
      testing.set(false);
    }
  }

  async function handleSave(andSync = false) {
    if (busy()) return;
    saving.set(true);
    feedback.set(null);
    confirmDisconnect.set(false);
    try {
      const st = await sipApi.saveWebDavConfig({
        enabled: enabled(),
        preset: preset(),
        url: url().trim(),
        remoteDir: remoteDir().trim() || "/SipBooks",
        username: username().trim(),
        password: password() || undefined,
        autoSync: autoSync(),
        onDemandDownload: onDemandDownload(),
      });
      webDavStatus.set(st);
      password.set("");
      editing.set(false);
      feedback.set({ ok: true, text: "✓ 已保存连接配置" });
      notify("已保存云同步配置");
      if (andSync && st.configured && st.config.enabled) {
        saving.set(false);
        const report = await syncWebDavNow(true);
        if (report) {
          feedback.set({ ok: true, text: `✓ 同步完成：${report.summary}` });
        }
        return;
      }
    } catch (e) {
      feedback.set({ ok: false, text: `保存失败：${String(e)}` });
      notify(`保存失败：${String(e)}`, "error");
    } finally {
      saving.set(false);
    }
  }

  async function handleSync() {
    if (busy()) return;
    feedback.set(null);
    const report = await syncWebDavNow(true);
    if (report) {
      feedback.set({ ok: true, text: `✓ 同步完成：${report.summary}` });
    } else if (webDavStatus()?.config.lastSyncError) {
      feedback.set({ ok: false, text: webDavStatus()!.config.lastSyncError });
    }
  }

  async function handleDisconnect() {
    if (busy()) return;
    disconnecting.set(true);
    feedback.set(null);
    try {
      const st = await sipApi.disconnectWebDav();
      webDavStatus.set(st);
      hydrateFromStatus(st);
      editing.set(false);
      confirmDisconnect.set(false);
      notify("已断开 WebDAV 连接，本地书籍与笔记已完整保留");
    } catch (e) {
      feedback.set({ ok: false, text: `断开失败：${String(e)}` });
    } finally {
      disconnecting.set(false);
    }
  }

  async function toggleEnabled(next: boolean) {
    enabled.set(next);
    if (configured()) {
      try {
        const st = await sipApi.saveWebDavConfig({ enabled: next });
        webDavStatus.set(st);
      } catch (e) {
        notify(String(e), "error");
      }
    }
  }

  async function toggleAutoSync(next: boolean) {
    autoSync.set(next);
    if (configured()) {
      try {
        const st = await sipApi.saveWebDavConfig({ autoSync: next });
        webDavStatus.set(st);
      } catch (e) {
        notify(String(e), "error");
      }
    }
  }

  async function toggleOnDemand(next: boolean) {
    onDemandDownload.set(next);
    if (configured()) {
      try {
        const st = await sipApi.saveWebDavConfig({ onDemandDownload: next });
        webDavStatus.set(st);
      } catch (e) {
        notify(String(e), "error");
      }
    }
  }

  const wrapperCls = props.inDialog
    ? "gap-4"
    : "rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-4";

  return (
    <View testID="webdav-settings" class={wrapperCls}>
      {/* Header */}
      <View class="flex-row items-center justify-between gap-3">
        <View class="flex-1 gap-1">
          <View class="flex-row items-center gap-2">
            <Ico icon={Cloud} size={14} class={SIP_ACCENT.icon} />
            <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
              云同步（WebDAV）
            </Text>
          </View>
          <Text class="text-[12px] leading-[18px] text-[#756F69] dark:text-[#BCB6AC]">
            用坚果云、群晖 NAS 或 Alist，在多台电脑间同步书籍、进度、划线笔记与 AI 伴读。
          </Text>
        </View>
        <If when={configured() && !editing()}>
          <SipButton
            testID="webdav-sync-now"
            label="立即同步"
            loadingLabel="同步中…"
            icon={RefreshCw}
            size="sm"
            variant="primary"
            loading={webDavSyncing}
            disabled={() => !enabled() || testing() || saving()}
            onPress={() => void handleSync()}
          />
        </If>
      </View>

      {/* Compact Status Card when already configured */}
      <If when={configured()}>
        <View class="rounded-xl bg-[#F6F5F1] dark:bg-[#23221E] px-3.5 py-2.5 flex-row items-center justify-between gap-3">
          <View class="flex-1 min-w-0 gap-0.5">
            <Text class="line-clamp-1 text-[12.5px] font-medium text-[#26231D] dark:text-[#F3F1EB]">
              {presetLabel(webDavStatus()?.config.preset || "")} · {webDavStatus()?.config.remoteDir || "/SipBooks"} · 已同步 {webDavStatus()?.syncedCount ?? 0} 本
              {(webDavStatus()?.cloudOnlyCount ?? 0) > 0
                ? `（${webDavStatus()?.cloudOnlyCount} 本云端按需下载）`
                : ""}
            </Text>
            <Text class="line-clamp-1 text-[11.5px] text-[#756F69] dark:text-[#A9A39A]">
              {enabled()
                ? `上次同步：${formatSyncTime(webDavStatus()?.config.lastSyncAt ?? 0)}${
                    webDavStatus()?.config.lastSyncSummary
                      ? ` · ${webDavStatus()?.config.lastSyncSummary}`
                      : ""
                  }`
                : "已暂停同步（本机书籍与笔记不受影响）"}
            </Text>
          </View>
          <View class="flex-row items-center gap-2">
            <SipButton
              testID="webdav-edit-toggle"
              label={editing() ? "收起" : "修改配置"}
              size="xs"
              variant="ghost"
              disabled={busy}
              onPress={() => {
                if (editing()) {
                  hydrateFromStatus();
                  confirmDisconnect.set(false);
                }
                editing.update((v) => !v);
                feedback.set(null);
              }}
            />
            <ArtToggle
              id="webdav-enabled"
              label="启用"
              value={() => enabled()}
              change={(v) => void toggleEnabled(v)}
            />
          </View>
        </View>
      </If>

      {/* Connection Form (expanded only before setup or when user clicks 修改配置) */}
      <If when={showForm()}>
        <View class="gap-3.5">
          {/* Provider Presets */}
          <View class="gap-1.5">
            <View class="flex-row flex-wrap items-center gap-1.5">
              {PRESETS.map((p) => (
                <View
                  testID={`webdav-preset-${p.id}`}
                  role="button"
                  style={{ cursor: "pointer" }}
                  onPress={() => selectPreset(p.id)}
                  class={
                    preset() === p.id
                      ? "rounded-lg bg-[#E96F1A]/12 border border-[#E96F1A]/50 px-2.5 py-1 active:opacity-80"
                      : "rounded-lg border border-[#E6E4DF] dark:border-[#2E2C28] bg-[#FAF9F7] dark:bg-[#141311] px-2.5 py-1 hover:bg-[#F3F1EC] dark:hover:bg-[#1E1D1A] active:opacity-80"
                  }
                >
                  <Text
                    class={
                      preset() === p.id
                        ? `text-[11.5px] font-medium ${SIP_ACCENT.text}`
                        : "text-[11.5px] text-[#55524C] dark:text-[#B5B1AA]"
                    }
                  >
                    {p.label}
                  </Text>
                </View>
              ))}
            </View>
            <Text class="text-[11.5px] leading-[17px] text-[#807970] dark:text-[#9E988F]">
              {activePreset().hint}
            </Text>
          </View>

          {/* 4 Plain-Language Fields */}
          <View class="gap-2.5">
            <View class="flex-row gap-2">
              <View class="flex-[2] gap-1">
                <Text class="text-[11.5px] font-medium text-[#6E6B65] dark:text-[#9C978E]">
                  网盘地址
                </Text>
                <Input
                  testID="webdav-url-input"
                  value={url()}
                  onChange={(e) => url.set(e.value)}
                  placeholder={activePreset().placeholder}
                  class={fieldCls}
                />
              </View>
              <View class="flex-1 gap-1">
                <Text class="text-[11.5px] font-medium text-[#6E6B65] dark:text-[#9C978E]">
                  同步文件夹
                </Text>
                <Input
                  testID="webdav-dir-input"
                  value={remoteDir()}
                  onChange={(e) => remoteDir.set(e.value)}
                  placeholder="/SipBooks"
                  class={fieldCls}
                />
              </View>
            </View>

            <View class="flex-row gap-2">
              <View class="flex-1 gap-1">
                <Text class="text-[11.5px] font-medium text-[#6E6B65] dark:text-[#9C978E]">
                  {activePreset().userLabel}
                </Text>
                <Input
                  testID="webdav-user-input"
                  value={username()}
                  onChange={(e) => username.set(e.value)}
                  placeholder={activePreset().userPlaceholder}
                  class={fieldCls}
                />
              </View>
              <View class="flex-1 gap-1">
                <Text class="text-[11.5px] font-medium text-[#6E6B65] dark:text-[#9C978E]">
                  {activePreset().passLabel}
                </Text>
                <Input
                  testID="webdav-pass-input"
                  value={password()}
                  masked
                  onChange={(e) => password.set(e.value)}
                  placeholder={
                    webDavStatus()?.hasPassword
                      ? "已保存（留空保持不变）"
                      : activePreset().passPlaceholder
                  }
                  class={fieldCls}
                />
              </View>
            </View>

            <Text class="text-[11px] text-[#8E8980] dark:text-[#969088]">
              同步文件夹可直接填网盘里已有的电子书目录，Sip 会自动发现里面的新书。
            </Text>
          </View>

          {/* Form Action Row */}
          <View class="flex-row items-center justify-between gap-2 pt-0.5">
            <View class="flex-row items-center gap-2">
              <SipButton
                testID="webdav-test-btn"
                label="测试连接"
                loadingLabel="连接中…"
                size="sm"
                variant="secondary"
                loading={testing}
                disabled={() => saving() || disconnecting() || webDavSyncing()}
                onPress={() => void handleTest()}
              />
              <SipButton
                testID="webdav-save-btn"
                label={configured() ? "保存修改" : "保存并同步"}
                loadingLabel="保存中…"
                size="sm"
                variant="primary"
                loading={saving}
                disabled={() =>
                  testing() ||
                  disconnecting() ||
                  webDavSyncing() ||
                  !url().trim() ||
                  !username().trim() ||
                  (!webDavStatus()?.hasPassword && !password())
                }
                onPress={() => void handleSave(!configured())}
              />
            </View>

            <If when={configured()}>
              <If
                when={confirmDisconnect()}
                else={
                  <SipButton
                    testID="webdav-disconnect-btn"
                    label="断开连接"
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onPress={() => confirmDisconnect.set(true)}
                  />
                }
              >
                <View class="flex-row items-center gap-1.5">
                  <SipButton
                    label="取消"
                    size="xs"
                    variant="ghost"
                    disabled={disconnecting}
                    onPress={() => confirmDisconnect.set(false)}
                  />
                  <SipButton
                    testID="webdav-disconnect-confirm"
                    label="确认断开（保留本地书）"
                    loadingLabel="断开中…"
                    size="xs"
                    variant="accent"
                    loading={disconnecting}
                    onPress={() => void handleDisconnect()}
                  />
                </View>
              </If>
            </If>
          </View>
        </View>
      </If>

      {/* Two Plain-Language Preference Toggles */}
      <View class="gap-2 pt-1 border-t border-black/[0.05] dark:border-white/[0.07]">
        <View class="gap-0.5">
          <ArtToggle
            id="webdav-auto-sync"
            label="自动同步"
            value={() => autoSync()}
            change={(v) => void toggleAutoSync(v)}
          />
          <Text class="text-[11px] text-[#8E8980] dark:text-[#969088]">
            打开应用或读完合上书时自动同步，无需手动点击。
          </Text>
        </View>
        <View class="gap-0.5">
          <ArtToggle
            id="webdav-on-demand"
            label="按需下载（省空间）"
            value={() => onDemandDownload()}
            change={(v) => void toggleOnDemand(v)}
          />
          <Text class="text-[11px] text-[#8E8980] dark:text-[#969088]">
            云端新书先只显示封面和进度，点开阅读时再下载原件。
          </Text>
        </View>
      </View>

      {/* Proximity Inline Feedback / Last Error */}
      <If when={Boolean(feedback()) || Boolean(webDavStatus()?.config.lastSyncError)}>
        <Text
          testID="webdav-feedback"
          class={
            feedback()?.ok
              ? "text-[12px] text-[#2F7D4E] dark:text-[#6BCB8B]"
              : "text-[12px] text-[#C44234] dark:text-[#F08074]"
          }
        >
          {feedback()?.text || `上次同步失败：${webDavStatus()?.config.lastSyncError}`}
        </Text>
      </If>
    </View>
  );
}
