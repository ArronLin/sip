/**
 * [INPUT]: depends on nsh primitives (Clipboard, effect, openUrl, Picker, signal, Text, View), Input from "nsh/base", sipApi, xBookmarks store, appStore (notify, selectChannel), SocialLoginDialog, Icons, SipButton
 * [OUTPUT]: exports XBookmarksSettings streamlined X Bookmarks setup panel with in-app one-click X login & native GraphQL sync, Qiaomu Clipper 1-click connection, JSON import, optional official X API v2, pending unbookmarks & ignored recovery
 * [POS]: Settings › X 书签 panel mounted inside SettingsView (zero external CLI dependencies)
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Clipboard, effect, openUrl, Picker, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import { notify, selectChannel } from "../store/appStore";
import {
  loadXTombstones,
  refreshXStatus,
  xStatus,
  xSyncing,
  xTombstones,
} from "../store/xBookmarks";
import { formatRelativeTime } from "../utils/format";
import {
  Bookmark,
  Check,
  Cloud,
  Copy,
  ExternalLink,
  Folder,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from "./Icons";
import { SipButton } from "./SipButton";
import { SocialLoginDialog } from "./SocialLoginDialog";

function SettingsCard(props: { title: string; desc?: string; right?: unknown; children: unknown }) {
  return (
    <View class="rounded-2xl border border-[#ECEAE5] dark:border-[#262522] bg-white dark:bg-[#171715] p-5 gap-3.5">
      <View class="flex-row items-start justify-between gap-3">
        <View class="flex-1 gap-0.5">
          <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
            {props.title}
          </Text>
          <If when={Boolean(props.desc)}>
            <Text class="text-[12px] leading-[18px] text-[#7E7A74] dark:text-[#96928B]">
              {props.desc}
            </Text>
          </If>
        </View>
        <If when={Boolean(props.right)}>
          <View>{props.right as never}</View>
        </If>
      </View>
      {props.children as never}
    </View>
  );
}

function ToggleRow(props: {
  label: string;
  hint: string;
  checked: () => boolean;
  onToggle: () => void;
}) {
  return (
    <View
      role="button"
      onPress={props.onToggle}
      style={{ cursor: "pointer" }}
      class="flex-row items-center justify-between gap-3 rounded-xl border border-[#EFECE7] dark:border-[#282623] bg-[#FAF9F7] dark:bg-[#1C1B18] px-3.5 py-2.5 hover:bg-[#F4F2ED] dark:hover:bg-[#22211E] active:opacity-80"
    >
      <View class="flex-1 gap-0.5">
        <Text class="text-[12.5px] font-medium text-[#181715] dark:text-[#F5F4F0]">
          {props.label}
        </Text>
        <Text class="text-[11px] text-[#7E7A74] dark:text-[#8E8A84]">{props.hint}</Text>
      </View>
      <View
        class={
          props.checked()
            ? "rounded-full bg-[#E96F1A] dark:bg-[#FFA45C] p-0.5 items-end justify-center"
            : "rounded-full bg-[#D7D4CC] dark:bg-[#3A3834] p-0.5 items-start justify-center"
        }
        style={{ width: 34, height: 20 }}
      >
        <View class="rounded-full bg-white" style={{ width: 16, height: 16 }} />
      </View>
    </View>
  );
}

export function XBookmarksSettings() {
  const copiedCode = signal(false);
  const copiedRedirect = signal(false);
  const loginPlatform = signal<"x" | "weibo" | null>(null);
  const syncingNative = signal(false);
  const loggingOut = signal(false);
  const resettingCircuit = signal(false);
  const nativeFeedback = signal<string | null>(null);
  const importingJson = signal(false);
  const jsonFeedback = signal<string | null>(null);
  const oauthStarting = signal(false);
  const oauthPolling = signal(false);
  const syncingApi = signal(false);
  const clientIdDraft = signal("");
  const tombstonesOpen = signal(false);
  const apiSectionOpen = signal(false);
  const apiBusyFeedback = signal<string | null>(null);

  let initialized = false;
  let oauthPollTimer: ReturnType<typeof setInterval> | null = null;

  effect(() => {
    if (!initialized) {
      initialized = true;
      void refreshXStatus(false).then((st) => {
        if (st?.settings.apiClientId) {
          clientIdDraft.set(st.settings.apiClientId);
        }
      });
    }
  });

  function copyConnectionCode() {
    const bridge = xStatus()?.localBridge;
    if (!bridge || !bridge.url || !bridge.token) {
      notify("本地连接服务未就绪，请稍后重试", "error");
      return;
    }
    const code = `sip://connect?url=${encodeURIComponent(bridge.url)}&token=${encodeURIComponent(bridge.token)}`;
    void Clipboard.write({ text: code });
    copiedCode.set(true);
    notify("已复制连接码，去 Chrome「乔木剪藏 → 设置」粘贴即可");
    setTimeout(() => copiedCode.set(false), 2200);
  }

  async function toggleSetting(key: "autoArchiveLinks" | "allowRemoteUnbookmark" | "apiAutoSync") {
    const cur = xStatus()?.settings;
    if (!cur) return;
    const nextVal = !cur[key];
    try {
      await sipApi.saveXSettings({ [key]: nextVal });
      await refreshXStatus(false);
    } catch (e) {
      notify(`保存失败：${String(e)}`, "error");
    }
  }

  async function runNativeSync(maxPages: number) {
    if (syncingNative()) return;
    syncingNative.set(true);
    xSyncing.set(true);
    nativeFeedback.set(null);
    const t0 = Date.now();
    try {
      const res = await sipApi.syncXViaNative(maxPages);
      const ms = Date.now() - t0;
      await refreshXStatus(false);
      const msg = `✓ 同步完成 · 新增 ${res.imported} 条，更新 ${res.updated} 条（共 ${res.total} 条 · ${ms}ms）`;
      nativeFeedback.set(msg);
      notify(msg);
    } catch (e) {
      const err = String(e);
      nativeFeedback.set(`同步失败：${err}`);
      await refreshXStatus(false);
      notify(err, "error");
    } finally {
      syncingNative.set(false);
      xSyncing.set(false);
    }
  }

  async function handleLogoutX() {
    if (loggingOut()) return;
    loggingOut.set(true);
    try {
      await sipApi.logoutSocialCookie("x");
      await refreshXStatus(false);
      nativeFeedback.set("已退出 X 登录态");
      notify("已退出 X 登录态");
    } catch (e) {
      notify(`退出失败：${String(e)}`, "error");
    } finally {
      loggingOut.set(false);
    }
  }

  async function handleResetCircuit() {
    if (resettingCircuit()) return;
    resettingCircuit.set(true);
    try {
      await sipApi.resetSocialCircuit();
      await refreshXStatus(false);
      notify("已重置限流冷却");
    } catch (e) {
      notify(`重置失败：${String(e)}`, "error");
    } finally {
      resettingCircuit.set(false);
    }
  }

  async function runImportJson() {
    if (importingJson()) return;
    const picked = await Picker.pickFiles({
      multiple: false,
      maxSize: 50 * 1024 * 1024,
      filters: [{ name: "JSON 书签文件", extensions: ["json"] }],
    }).catch(() => []);
    const first = picked[0];
    if (!first || first.status !== "read" || !first.file) return;

    importingJson.set(true);
    jsonFeedback.set(null);
    try {
      const jsonText = await first.file.text();
      const res = await sipApi.importXJson({ jsonText });
      await refreshXStatus(false);
      const msg = `✓ 已导入 ${res.imported} 条新书签（解析 ${res.parsed} 条，更新 ${res.updated} 条）`;
      jsonFeedback.set(msg);
      notify(msg);
    } catch (e) {
      const err = String(e);
      jsonFeedback.set(`导入失败：${err}`);
      notify(err, "error");
    } finally {
      importingJson.set(false);
    }
  }

  async function startOAuth() {
    const cid = clientIdDraft().trim();
    if (!cid) {
      apiBusyFeedback.set("请先填写你的 X App Client ID");
      return;
    }
    oauthStarting.set(true);
    apiBusyFeedback.set(null);
    try {
      const res = await sipApi.startXOauth(cid);
      openUrl(res.authUrl);
      apiBusyFeedback.set("已在浏览器打开授权页，完成后会自动回到 Sip…");
      oauthPolling.set(true);
      if (oauthPollTimer) clearInterval(oauthPollTimer);
      oauthPollTimer = setInterval(() => {
        void (async () => {
          const st = await sipApi.getXOauthStatus().catch(() => null);
          if (!st) return;
          if (st.status === "done") {
            if (oauthPollTimer) clearInterval(oauthPollTimer);
            oauthPollTimer = null;
            oauthPolling.set(false);
            apiBusyFeedback.set(`✓ 已连接 @${st.username}`);
            await refreshXStatus(false);
            notify(`已连接 X 账号 @${st.username}`);
          } else if (st.status === "error") {
            if (oauthPollTimer) clearInterval(oauthPollTimer);
            oauthPollTimer = null;
            oauthPolling.set(false);
            apiBusyFeedback.set(st.message || "授权未完成");
          }
        })();
      }, 1500);
    } catch (e) {
      apiBusyFeedback.set(`启动授权失败：${String(e)}`);
    } finally {
      oauthStarting.set(false);
    }
  }

  async function runApiSync(maxPages: number) {
    if (syncingApi()) return;
    syncingApi.set(true);
    xSyncing.set(true);
    apiBusyFeedback.set(null);
    const t0 = Date.now();
    try {
      const res = await sipApi.syncXViaApi(maxPages);
      const ms = Date.now() - t0;
      await refreshXStatus(false);
      const msg = `✓ 同步完成 · 新增 ${res.imported} 条，更新 ${res.updated} 条（共 ${res.total} 条 · ${ms}ms）`;
      apiBusyFeedback.set(msg);
      notify(msg);
    } catch (e) {
      const err = String(e);
      apiBusyFeedback.set(`同步失败：${err}`);
      notify(err, "error");
    } finally {
      syncingApi.set(false);
      xSyncing.set(false);
    }
  }

  async function disconnectApi() {
    await sipApi.disconnectXOauth();
    await refreshXStatus(false);
    apiBusyFeedback.set("已断开 X API 授权");
    notify("已断开 X API 授权");
  }

  return (
    <View testID="x-bookmarks-settings" class="gap-4">
      {/* Primary Card: Built-in One-Click X Login + Qiaomu Clipper */}
      <SettingsCard
        title="X 书签同步（免命令行 · 开箱即用）"
        desc="在 Sip 内一键登录 X 直接同步书签，或配合 Chrome 乔木剪藏扩展自动增量推送。"
        right={
          <SipButton
            label="查看 X 书签"
            icon={Bookmark}
            variant="accent"
            size="sm"
            onPress={() => void selectChannel({ mode: "x_bookmarks", label: "X 书签" })}
          />
        }
      >
        <View class="flex-row flex-wrap gap-2.5">
          <View class="rounded-xl bg-[#FAF9F7] dark:bg-[#1D1C19] border border-[#EFECE7] dark:border-[#2A2825] px-3.5 py-2.5" style={{ minWidth: 120 }}>
            <Text class="text-[11px] text-[#8E8A84]">已同步书签</Text>
            <Text class="text-[18px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
              {xStatus()?.total ?? 0}
            </Text>
          </View>
          <View class="rounded-xl bg-[#FAF9F7] dark:bg-[#1D1C19] border border-[#EFECE7] dark:border-[#2A2825] px-3.5 py-2.5" style={{ minWidth: 120 }}>
            <Text class="text-[11px] text-[#8E8A84]">文件夹</Text>
            <Text class="text-[18px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
              {xStatus()?.folders.length ?? 0}
            </Text>
          </View>
          <If when={(xStatus()?.pendingUnbookmarks.length ?? 0) > 0}>
            <View class="rounded-xl bg-[#FAF9F7] dark:bg-[#1D1C19] border border-[#EFECE7] dark:border-[#2A2825] px-3.5 py-2.5" style={{ minWidth: 120 }}>
              <Text class="text-[11px] text-[#8E8A84]">待取消 X 收藏</Text>
              <Text class="text-[18px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                {xStatus()?.pendingUnbookmarks.length ?? 0}
              </Text>
            </View>
          </If>
        </View>

        {/* Option 1: Built-in One-Click X Login */}
        <View
          testID="x-bookmarks-native-login-box"
          class="rounded-xl border border-[#EFECE7] dark:border-[#2A2825] bg-[#FAF9F7] dark:bg-[#1B1A17] p-3.5 gap-2.5"
        >
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-1 gap-0.5">
              <View class="flex-row items-center gap-2">
                <Text class="text-[12.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                  方式一：登录 X 账号直接同步（推荐 · 免费）
                </Text>
                <If when={Boolean(xStatus()?.nativeXConnected)}>
                  <View class="rounded-md bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5">
                    <Text class="text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                      {`已登录 ${xStatus()?.nativeXMask || ""}`}
                    </Text>
                  </View>
                </If>
              </View>
              <Text class="text-[11.5px] leading-[18px] text-[#75716B] dark:text-[#96928B]">
                应用内登录即可直接拉取最新书签与取消收藏，凭证仅存本机，无需安装任何外部工具。
              </Text>
            </View>

            <View class="flex-row items-center gap-1.5">
              <If
                when={Boolean(xStatus()?.nativeXConnected)}
                else={
                  <SipButton
                    testID="x-bookmarks-login-btn"
                    label="登录 X 账号"
                    variant="primary"
                    size="sm"
                    onPress={() => loginPlatform.set("x")}
                  />
                }
              >
                <SipButton
                  testID="x-bookmarks-native-sync-btn"
                  label="立即同步"
                  icon={RefreshCw}
                  variant="primary"
                  size="xs"
                  loading={() => syncingNative()}
                  loadingLabel="同步中…"
                  onPress={() => void runNativeSync(2)}
                />
                <SipButton
                  label="拉取更多"
                  variant="secondary"
                  size="xs"
                  loading={() => syncingNative()}
                  loadingLabel="拉取中…"
                  onPress={() => void runNativeSync(5)}
                />
                <SipButton
                  label="换号"
                  variant="ghost"
                  size="xs"
                  onPress={() => loginPlatform.set("x")}
                />
                <SipButton
                  label="退出"
                  variant="ghost"
                  size="xs"
                  loading={() => loggingOut()}
                  loadingLabel="退出中…"
                  onPress={() => void handleLogoutX()}
                />
              </If>
            </View>
          </View>

          <If when={Boolean(xStatus()?.nativeXCircuitOpen)}>
            <View class="flex-row items-center justify-between gap-2 rounded-lg bg-rose-50/85 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-800/50 px-3 py-2">
              <Text class="flex-1 text-[11.5px] text-rose-800 dark:text-rose-200">
                {`限流保护中（约剩 ${Math.max(1, Math.ceil((xStatus()?.nativeXCircuitRemainingSecs ?? 0) / 60))} 分钟）：${xStatus()?.nativeXCircuitReason || "触发风控限制"}`}
              </Text>
              <SipButton
                size="xs"
                variant="secondary"
                label="重置冷却"
                loadingLabel="重置中…"
                loading={resettingCircuit}
                onPress={() => void handleResetCircuit()}
              />
            </View>
          </If>

          <If when={Boolean(nativeFeedback())}>
            <Text class="text-[12px] font-medium text-[#AF490C] dark:text-[#FFA45C]">
              {nativeFeedback()}
            </Text>
          </If>
        </View>

        {/* Option 2: Qiaomu Clipper Chrome Extension */}
        <View class="rounded-xl border border-[#EFECE7] dark:border-[#2A2825] bg-[#FAF9F7] dark:bg-[#1B1A17] p-3.5 gap-2">
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-1 gap-0.5">
              <Text class="text-[12.5px] font-medium text-[#181715] dark:text-[#F5F4F0]">
                方式二：乔木剪藏扩展自动同步
              </Text>
              <Text class="text-[11.5px] leading-[18px] text-[#75716B] dark:text-[#96928B]">
                点右侧「复制连接码」，到 Chrome「乔木剪藏 → 设置 → X 书签同步」粘贴后，刷 X 点收藏自动入库。
              </Text>
            </View>
            <SipButton
              label={copiedCode() ? "已复制连接码" : "复制连接码"}
              icon={copiedCode() ? Check : Copy}
              variant={copiedCode() ? "success" : "secondary"}
              size="xs"
              onPress={copyConnectionCode}
            />
          </View>
        </View>

        <If when={(xStatus()?.accounts.length ?? 0) > 0}>
          <View class="gap-1.5">
            <Each of={xStatus()?.accounts ?? []}>
              {(acc) => (
                <View class="flex-row items-center justify-between rounded-lg bg-[#FAF9F7] dark:bg-[#1C1B18] px-3 py-1.5">
                  <Text class="text-[12px] font-medium text-[#181715] dark:text-[#F5F4F0]">
                    @{acc().accountHandle} · {acc().totalSynced} 条
                  </Text>
                  <Text class="text-[11px] text-[#8E8A84]">
                    上次同步：{formatRelativeTime(acc().lastSyncedAt)}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </If>

        <View class="gap-2 pt-0.5">
          <ToggleRow
            label="同步时自动保存推文里的外链文章"
            hint="遇到带博客或文章链接的书签，自动把原文和图片存到本机，原网页失效也能看"
            checked={() => Boolean(xStatus()?.settings.autoArchiveLinks)}
            onToggle={() => void toggleSetting("autoArchiveLinks")}
          />
          <ToggleRow
            label="在 Sip 删除时允许同时取消 X 收藏"
            hint="关闭后，在 Sip 删除只会从本机移除，不会改动你在 X 上的收藏"
            checked={() => xStatus()?.settings.allowRemoteUnbookmark !== false}
            onToggle={() => void toggleSetting("allowRemoteUnbookmark")}
          />
        </View>
      </SettingsCard>

      {/* JSON File Import */}
      <SettingsCard
        title="从 JSON 文件导入书签"
        desc="支持导入乔木剪藏、twitter-web-exporter 或 xarchive 导出的 JSON 书签备份。"
        right={
          <SipButton
            testID="x-import-json-btn"
            label="导入 JSON…"
            icon={Upload}
            variant="secondary"
            size="xs"
            loading={() => importingJson()}
            loadingLabel="导入中…"
            onPress={() => void runImportJson()}
          />
        }
      >
        <If when={Boolean(jsonFeedback())}>
          <Text class="text-[12px] font-medium text-[#AF490C] dark:text-[#FFA45C]">
            {jsonFeedback()}
          </Text>
        </If>
      </SettingsCard>

      {/* Progressive Disclosure: Official X API v2 */}
      <SettingsCard
        title="进阶 · 官方 X API（后台定时同步）"
        desc="适合有 X 开发者账号的用户，脱离浏览器自动同步（按量计费，最多同步最近 800 条）。"
        right={
          <View class="flex-row items-center gap-2">
            <If when={Boolean(xStatus()?.apiConnected)}>
              <View class="rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-2.5 py-0.5">
                <Text class="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  已连接 @{xStatus()?.settings.apiUsername || "X"}
                </Text>
              </View>
            </If>
            <SipButton
              label={apiSectionOpen() || xStatus()?.apiConnected ? "收起" : "展开配置"}
              icon={Cloud}
              variant="ghost"
              size="xs"
              onPress={() => apiSectionOpen.update((v) => !v)}
            />
          </View>
        }
      >
        <If when={apiSectionOpen() || Boolean(xStatus()?.apiConnected)}>
          <View class="gap-2.5">
            <View class="flex-row items-center gap-2">
              <Text class="text-[11.5px] text-[#75716B] dark:text-[#96928B]">回调地址：</Text>
              <Text class="text-[11.5px] font-mono text-[#181715] dark:text-[#F5F4F0] flex-1">
                {xStatus()?.oauthRedirectUri || "http://127.0.0.1:41938/x-callback"}
              </Text>
              <SipButton
                label={copiedRedirect() ? "已复制" : "复制"}
                icon={copiedRedirect() ? Check : Copy}
                variant="ghost"
                size="xs"
                onPress={() => {
                  void Clipboard.write({
                    text: xStatus()?.oauthRedirectUri || "http://127.0.0.1:41938/x-callback",
                  });
                  copiedRedirect.set(true);
                  setTimeout(() => copiedRedirect.set(false), 1800);
                }}
              />
            </View>

            <View class="flex-row items-center gap-2">
              <View class="flex-1">
                <Input
                  value={clientIdDraft()}
                  onChange={(e) => clientIdDraft.set(e.value)}
                  placeholder="填写你的 X App Client ID"
                  class="rounded-xl border border-[#E2DFD8] dark:border-[#32302C] bg-[#FAF9F7] dark:bg-[#1E1D1A] px-3 py-2 text-[12.5px] text-[#181715] dark:text-[#F5F4F0]"
                />
              </View>
              <SipButton
                label={xStatus()?.apiConnected ? "重新授权" : "去浏览器授权"}
                icon={ExternalLink}
                variant={xStatus()?.apiConnected ? "secondary" : "primary"}
                size="sm"
                loading={() => oauthStarting() || oauthPolling()}
                loadingLabel={oauthPolling() ? "等待授权完成…" : "启动中…"}
                onPress={() => void startOAuth()}
              />
            </View>

            <If when={Boolean(xStatus()?.apiConnected)}>
              <View class="gap-2.5 pt-1">
                <View class="flex-row flex-wrap items-center gap-2">
                  <SipButton
                    label="同步新书签"
                    icon={RefreshCw}
                    variant="primary"
                    size="sm"
                    loading={() => syncingApi()}
                    loadingLabel="同步中…"
                    onPress={() => void runApiSync(2)}
                  />
                  <SipButton
                    label="同步最近 800 条"
                    icon={Cloud}
                    variant="secondary"
                    size="sm"
                    loading={() => syncingApi()}
                    loadingLabel="拉取中…"
                    onPress={() => void runApiSync(8)}
                  />
                  <SipButton
                    label="断开连接"
                    icon={Trash2}
                    variant="ghost"
                    size="sm"
                    onPress={() => void disconnectApi()}
                  />
                </View>
                <ToggleRow
                  label="每 30 分钟后台自动同步"
                  hint="Sip 打开时自动检查新收藏，只拉取新增条目以节省费用"
                  checked={() => Boolean(xStatus()?.settings.apiAutoSync)}
                  onToggle={() => void toggleSetting("apiAutoSync")}
                />
              </View>
            </If>

            <If when={Boolean(apiBusyFeedback())}>
              <Text class="text-[12px] font-medium text-[#AF490C] dark:text-[#FFA45C]">
                {apiBusyFeedback()}
              </Text>
            </If>
          </View>
        </If>
      </SettingsCard>

      {/* Pending Remote Unbookmarks Queue */}
      <If when={(xStatus()?.pendingUnbookmarks.length ?? 0) > 0}>
        <SettingsCard
          title={`等待在 X 上取消的收藏（${xStatus()?.pendingUnbookmarks.length ?? 0}）`}
          desc="下次在 Chrome 打开 X 时会自动逐条取消；不想取消可点「撤回」。"
        >
          <View class="gap-1.5">
            <Each of={xStatus()?.pendingUnbookmarks ?? []}>
              {(p) => (
                <View class="flex-row items-center justify-between gap-2 rounded-xl border border-[#EFECE7] dark:border-[#2A2825] bg-[#FAF9F7] dark:bg-[#1B1A17] px-3 py-2">
                  <View class="flex-1 gap-0.5">
                    <Text class="text-[12.5px] font-medium text-[#181715] dark:text-[#F5F4F0] line-clamp-1">
                      {p().titlePreview || `#${p().tweetId}`}
                    </Text>
                    <Text class="text-[11px] text-[#8E8A84]">
                      @{p().authorHandle || "X"} · {formatRelativeTime(p().queuedAt)}
                      {p().lastError ? ` · 上次失败：${p().lastError}` : ""}
                    </Text>
                  </View>
                  <SipButton
                    label="撤回"
                    icon={RotateCcw}
                    variant="ghost"
                    size="xs"
                    onPress={() => {
                      void sipApi.cancelXPendingUnbookmark(p().tweetId).then(() => {
                        void refreshXStatus(false);
                        notify("已撤回取消 X 收藏任务");
                      });
                    }}
                  />
                </View>
              )}
            </Each>
          </View>
        </SettingsCard>
      </If>

      {/* Ignored Bookmarks Management */}
      <If when={(xStatus()?.tombstoneCount ?? 0) > 0}>
        <SettingsCard
          title={`已移除的书签（${xStatus()?.tombstoneCount ?? 0}）`}
          desc="从 Sip 移除过的书签不会再被重复同步；点「恢复同步」后下次会重新拉回。"
          right={
            <SipButton
              label={tombstonesOpen() ? "收起" : "查看"}
              icon={Folder}
              variant="secondary"
              size="xs"
              onPress={() => {
                const next = !tombstonesOpen();
                tombstonesOpen.set(next);
                if (next) void loadXTombstones();
              }}
            />
          }
        >
          <If when={tombstonesOpen()}>
            <View class="gap-1.5">
              <Each of={xTombstones()}>
                {(tb) => (
                  <View class="flex-row items-center justify-between gap-2 rounded-xl border border-[#EFECE7] dark:border-[#2A2825] bg-[#FAF9F7] dark:bg-[#1B1A17] px-3 py-2">
                    <View class="flex-1 gap-0.5">
                      <Text class="text-[12.5px] font-medium text-[#181715] dark:text-[#F5F4F0] line-clamp-1">
                        {tb().titlePreview}
                      </Text>
                      <Text class="text-[11px] text-[#8E8A84]">
                        @{tb().authorHandle || "X"} · 移除于 {formatRelativeTime(tb().deletedAt)}
                      </Text>
                    </View>
                    <SipButton
                      label="恢复同步"
                      icon={RotateCcw}
                      variant="secondary"
                      size="xs"
                      onPress={() => {
                        void sipApi.restoreXTombstone(tb().tweetId).then(async () => {
                          await refreshXStatus(true);
                          notify("已恢复，下次同步将重新导入");
                        });
                      }}
                    />
                  </View>
                )}
              </Each>
            </View>
          </If>
        </SettingsCard>
      </If>

      <SocialLoginDialog
        platform={loginPlatform}
        onClose={() => loginPlatform.set(null)}
        onSuccess={() => {
          void refreshXStatus(false).then(() => void runNativeSync(2));
        }}
      />
    </View>
  );
}
