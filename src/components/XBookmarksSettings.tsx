/**
 * [INPUT]: depends on nsh primitives (Clipboard, effect, openUrl, Picker, signal, Text, View), Input from "nsh/base", sipApi, xBookmarks store, appStore (notify, selectChannel), Icons, SipButton
 * [OUTPUT]: exports XBookmarksSettings streamlined X Bookmarks setup panel (1-click connection code for Qiaomu Clipper, progressive disclosure for CLI auto-install / JSON import / official X API v2, pending unbookmarks & ignored recovery)
 * [POS]: Settings › X 书签 panel mounted inside SettingsView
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
  Download,
  ExternalLink,
  Folder,
  Ico,
  RefreshCw,
  RotateCcw,
  Terminal,
  Trash2,
  Upload,
} from "./Icons";
import { SipButton } from "./SipButton";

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
  const copiedCliCmd = signal<string | null>(null);
  const installingCli = signal<string | null>(null);
  const refreshingClis = signal(false);
  const syncingCli = signal<string | null>(null);
  const importingJson = signal(false);
  const oauthStarting = signal(false);
  const oauthPolling = signal(false);
  const syncingApi = signal(false);
  const clientIdDraft = signal("");
  const tombstonesOpen = signal(false);
  const cliSectionOpen = signal(false);
  const apiSectionOpen = signal(false);
  const cliBusyFeedback = signal<string | null>(null);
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
    const b = xStatus()?.localBridge;
    const tok = b?.token ?? "";
    const port = b?.port || 41937;
    if (!tok) return;
    void Clipboard.write({ text: `sip-x:${port}:${tok}` });
    copiedCode.set(true);
    notify("已复制连接码，粘贴到乔木剪藏「设置 → X 书签同步」即可连接");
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

  async function runCliSync(tool: "auto" | "bird" | "xurl" | "twitter-cli") {
    if (syncingCli() || installingCli()) return;
    syncingCli.set(tool);
    cliBusyFeedback.set(null);
    const t0 = Date.now();
    try {
      const res = await sipApi.syncXViaCli({ tool });
      const ms = Date.now() - t0;
      await refreshXStatus(false);
      const msg = `✓ ${res.cli} 同步完成 · 新增 ${res.imported} 条，更新 ${res.updated} 条（共 ${res.total} 条 · ${ms}ms）`;
      cliBusyFeedback.set(msg);
      notify(msg);
    } catch (e) {
      const err = String(e);
      cliBusyFeedback.set(`同步失败：${err}`);
      notify(err, "error");
    } finally {
      syncingCli.set(null);
    }
  }

  function cliInstallCmd(tool: "bird" | "xurl" | "twitter-cli"): string {
    const map = xStatus()?.clis.installCommands;
    if (map && map[tool]) return map[tool];
    if (tool === "bird") return "npm install -g @steipete/bird";
    if (tool === "xurl") return "npm install -g @xdevplatform/xurl";
    return "uv tool install twitter-cli";
  }

  function copyCliInstallCmd(tool: "bird" | "xurl" | "twitter-cli") {
    const cmd = cliInstallCmd(tool);
    void Clipboard.write({ text: cmd });
    copiedCliCmd.set(tool);
    notify(`已复制安装命令：${cmd}`);
    setTimeout(() => {
      if (copiedCliCmd() === tool) copiedCliCmd.set(null);
    }, 2000);
  }

  async function runCliInstall(tool: "bird" | "xurl" | "twitter-cli") {
    if (installingCli() || syncingCli()) return;
    installingCli.set(tool);
    const cmd = cliInstallCmd(tool);
    cliBusyFeedback.set(`正在安装 ${tool}（${cmd}），首次安装可能需要几十秒，请稍候…`);
    const t0 = Date.now();
    try {
      const res = await sipApi.installXCli(tool);
      const sec = ((Date.now() - t0) / 1000).toFixed(1);
      await refreshXStatus(false);
      const msg = res.binPath
        ? `✓ ${tool} 已安装完成（${sec}s），可直接点「立即同步」`
        : `✓ ${tool} 安装命令已执行（${sec}s），如未更新状态可点「重新检测」`;
      cliBusyFeedback.set(msg);
      notify(`${tool} 已安装完成`);
    } catch (e) {
      const err = String(e);
      cliBusyFeedback.set(err);
      notify(`安装 ${tool} 失败`, "error");
    } finally {
      installingCli.set(null);
    }
  }

  async function recheckClis() {
    if (refreshingClis()) return;
    refreshingClis.set(true);
    try {
      await refreshXStatus(false);
      cliBusyFeedback.set("✓ 已重新扫描本机命令行工具");
    } finally {
      refreshingClis.set(false);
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
    cliBusyFeedback.set(null);
    try {
      const jsonText = await first.file.text();
      const res = await sipApi.importXJson({ jsonText });
      await refreshXStatus(false);
      const msg = `✓ 已导入 ${res.imported} 条新书签（解析 ${res.parsed} 条，更新 ${res.updated} 条）`;
      cliBusyFeedback.set(msg);
      notify(msg);
    } catch (e) {
      const err = String(e);
      cliBusyFeedback.set(`导入失败：${err}`);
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
    <View class="gap-4">
      {/* Primary Card: 1-Click Qiaomu Clipper Connection */}
      <SettingsCard
        title="用乔木剪藏同步 X 书签（推荐 · 免费）"
        desc="打开 X 自动同步新书签，点收藏立刻保存到本机。同步后可直接搜索、随机漫步、离线阅读和整理文件夹。"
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

        <View class="rounded-xl border border-[#EFECE7] dark:border-[#2A2825] bg-[#FAF9F7] dark:bg-[#1B1A17] p-3.5 gap-2">
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-1 gap-0.5">
              <Text class="text-[12.5px] font-medium text-[#181715] dark:text-[#F5F4F0]">
                一步连接乔木剪藏
              </Text>
              <Text class="text-[11.5px] leading-[18px] text-[#75716B] dark:text-[#96928B]">
                点右侧「复制连接码」，再到 Chrome「乔木剪藏 → 设置 → X 书签同步」粘贴并点「连接 Sip」即可。
              </Text>
            </View>
            <SipButton
              label={copiedCode() ? "已复制连接码" : "复制连接码"}
              icon={copiedCode() ? Check : Copy}
              variant={copiedCode() ? "success" : "primary"}
              size="sm"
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

      {/* Progressive Disclosure: Local CLI & JSON Import */}
      <SettingsCard
        title="更多导入方式 · 命令行工具与 JSON 文件"
        desc="不依赖浏览器也能同步，支持一键安装命令行工具或导入已导出的 JSON 书签文件。"
        right={
          <View class="flex-row items-center gap-1.5">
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
            <SipButton
              label={cliSectionOpen() ? "收起" : "命令行工具"}
              icon={Terminal}
              variant="ghost"
              size="xs"
              onPress={() => cliSectionOpen.update((v) => !v)}
            />
          </View>
        }
      >
        <If when={cliSectionOpen()}>
          <View class="gap-2">
            <View class="flex-row items-center justify-between">
              <Text class="text-[11.5px] text-[#7E7A74] dark:text-[#8E8A84]">
                任选其一安装即可；安装后可直接点「立即同步」。
              </Text>
              <SipButton
                label="重新检测"
                icon={RefreshCw}
                variant="ghost"
                size="xs"
                loading={() => refreshingClis()}
                loadingLabel="检测中…"
                onPress={() => void recheckClis()}
              />
            </View>
            {(
              [
                {
                  id: "bird" as const,
                  name: "bird",
                  desc: "读取浏览器登录态 · 免开发者账号，支持全量与取消收藏",
                  path: () => xStatus()?.clis.bird ?? null,
                },
                {
                  id: "xurl" as const,
                  name: "xurl",
                  desc: "X 官方命令行工具 · 账号授权登录，稳定支持同步与取消收藏",
                  path: () => xStatus()?.clis.xurl ?? null,
                },
                {
                  id: "twitter-cli" as const,
                  name: "twitter-cli",
                  desc: "Python 工具 · 读取浏览器登录态，支持导出推文与长文",
                  path: () => xStatus()?.clis.twitterCli ?? null,
                },
              ] as const
            ).map((cli) => {
              const installedPath = cli.path;
              return (
                <View class="rounded-xl border border-[#EFECE7] dark:border-[#2A2825] bg-[#FAF9F7] dark:bg-[#1B1A17] px-3.5 py-2.5 gap-1.5">
                  <View class="flex-row items-center justify-between gap-2">
                    <View class="flex-1 gap-0.5">
                      <View class="flex-row items-center gap-2">
                        <Ico icon={Terminal} size={12.5} class="text-[#6E6B65] dark:text-[#9E9A93]" />
                        <Text class="text-[12.5px] font-semibold text-[#181715] dark:text-[#F5F4F0]">
                          {cli.name}
                        </Text>
                        <If
                          when={Boolean(installedPath())}
                          else={
                            <View class="rounded-full bg-[#EFECE7] dark:bg-[#292724] px-2 py-0.5">
                              <Text class="text-[10px] text-[#7E7A74] dark:text-[#96928B]">未安装</Text>
                            </View>
                          }
                        >
                          <View class="rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5">
                            <Text class="text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                              已安装
                            </Text>
                          </View>
                        </If>
                      </View>
                      <Text class="text-[11px] text-[#7E7A74] dark:text-[#8E8A84]">{cli.desc}</Text>
                      <Text class="text-[11px] font-mono text-[#6E6B65] dark:text-[#9A968F] line-clamp-1">
                        {installedPath() ? installedPath() : cliInstallCmd(cli.id)}
                      </Text>
                    </View>

                    <View class="flex-row items-center gap-1.5">
                      <If
                        when={Boolean(installedPath())}
                        else={
                          <>
                            <SipButton
                              label={copiedCliCmd() === cli.id ? "已复制" : "复制命令"}
                              icon={copiedCliCmd() === cli.id ? Check : Copy}
                              variant={copiedCliCmd() === cli.id ? "success" : "secondary"}
                              size="xs"
                              disabled={() => installingCli() !== null}
                              onPress={() => copyCliInstallCmd(cli.id)}
                            />
                            <SipButton
                              label="一键安装"
                              icon={Download}
                              variant="primary"
                              size="xs"
                              loading={() => installingCli() === cli.id}
                              loadingLabel="安装中…"
                              disabled={() => installingCli() !== null || syncingCli() !== null}
                              onPress={() => void runCliInstall(cli.id)}
                            />
                          </>
                        }
                      >
                        <SipButton
                          label="立即同步"
                          icon={RefreshCw}
                          variant="primary"
                          size="xs"
                          loading={() => syncingCli() === cli.id}
                          loadingLabel="同步中…"
                          disabled={() => syncingCli() !== null || installingCli() !== null}
                          onPress={() => void runCliSync(cli.id)}
                        />
                      </If>
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        </If>
        <If when={Boolean(cliBusyFeedback())}>
          <Text class="text-[12px] font-medium text-[#AF490C] dark:text-[#FFA45C]">
            {cliBusyFeedback()}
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

      {/* Ignored Bookmarks Management (only shown once user has removed items) */}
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
    </View>
  );
}
