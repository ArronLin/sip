/**
 * [INPUT]: SIP_ACCENT 提供品牌橙。depends on ArtControls, nsh primitives (cleanup, effect, Image, openUrl, signal, Text, View), Input from "nsh/base", nsh/updater (checkForPackage, downloadPackage, restartToPackage, checkForUpdate, downloadUpdate, installAndRestart, runningPackage, shellInfo), utils/updater (resolveAvailableUpdate, formatUpdateBytes, formatUpdateProgressText, isAbortError, SIP_RELEASES_URL), bundled QR assets (about-wechat-qr.jpg, about-reward-qr.png), sipApi, appStore, Icons
 * [OUTPUT]: 分类查看和清理磁盘缓存。列出阅读与播放快捷键。 关于页提供使用指南入口与原生内核优先的增量自动更新（实时字节进度条、禁 45s 假超时、防重入、可取消与 GitHub 手动下载兜底）。exports SettingsGeneralSection (海报偏好, proxy, RSS origin, network check, shortcuts, data paths) and SettingsAboutSection (incremental auto-updater, changelog, WeChat Official Account QR, Coffee Reward QR, author links)
 * [POS]: Network/General and About/Update sections inside standalone SettingsView
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { SIP_ACCENT } from "../utils/tokens";
import { cleanup, effect, Image, openUrl, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { platform } from "os";
import {
  checkForPackage,
  checkForUpdate,
  downloadPackage,
  downloadUpdate,
  installAndRestart,
  restartToPackage,
  runningPackage,
  shellInfo,
} from "nsh/updater";
import rewardQr from "../../assets/about-reward-qr.png";
import wechatQr from "../../assets/about-wechat-qr.jpg";
import { clearWalkPopular } from "../store/walk";
import { sipApi } from "../api/client";
import {
  availableUpdate,
  cachePendingUpdateNotice,
  notify,
  openCurrentVersionWhatsNew,
  openReadingGuide,
  unifiedSettings,
} from "../store/appStore";
import { CHANGELOG_ITEMS } from "../utils/whatsNew";
import {
  formatUpdateBytes,
  formatUpdateProgressText,
  isAbortError,
  resolveAvailableUpdate,
  SIP_RELEASES_URL,
} from "../utils/updater";
import type { NetworkCheckItem } from "../types";
import {
  BookOpen,
  Check,
  ExternalLink,
  FolderOpen,
  Globe,
  Heart,
  History,
  Ico,
  Keyboard,
  MessageCircle,
  RefreshCw,
  Wifi,
} from "./Icons";
import { SipBrewLogo } from "./SipArt";
import { SipButton } from "./SipButton";
import { SipTooltip } from "./SipTooltip";
import { bilibiliAuth, openBilibiliLogin, refreshBilibiliAuthStatus } from "./BilibiliLoginDialog";
import { openYouTubeLogin, refreshYouTubeAuthStatus, youtubeSignedIn } from "./YouTubeLoginDialog";
import { isLabEnabled, LAB_ITEMS, labsUnlocked, setLabEnabled, unlockLabs } from "../utils/labs";

const SHORTCUTS = [
  ["⌘,", "打开设置"],
  ["⌘K", "命令面板"],
  ["⌘V", "剪贴板链接直读或预览"],
  ["⌘F", "字幕内搜索"],
  ["T", "切换双语 / 中文 / 原文"],
  ["j / k", "下一篇 / 上一篇（含漫步）"],
  ["e", "归档并切下一篇"],
  ["s / m", "收藏 / 已读"],
  ["F / Esc", "视频全屏 / 退出全屏"],
  ["J / K / L", "后退 15 秒 / 播放暂停 / 前进 30 秒"],
  ["↑ / ↓", "上一句 / 下一句"],
  ["C / M", "切换字幕 / 静音"],
  ["r / o", "朗读 / 打开原文"],
  ["1 / 2 / 3", "改写 / 翻译 / 原文"],
  ["[ / ]", "切换侧栏 / AI 助手"],
  ["← / →", "电子书翻页 / 灯箱 / 卡片 / 漫步"],
  ["Space / ⇧Space", "电子书下/上一页 / 播放暂停 / 漫步"],
  ["PgUp / PgDn", "电子书上一页 / 下一页"],
  ["= / - / 0", "灯箱与 PDF 缩放 / 还原大小"],
  ["Esc", "关闭弹层 / 退出全屏"],
] as const;

function ReadingCache(){
  const sizes=signal<{images:number;books:number}|null>(null);
  const busy=signal("loading");
  async function refresh(kind?:"images"|"books"){
    busy.set(kind??"loading");
    try {
      sizes.set(await sipApi.readingCache(kind));
      if(kind==="books")clearWalkPopular();
      if(kind)notify("已清理缓存");
    }catch{notify(kind?"清理失败，请重试":"无法读取缓存大小","error");}
    finally{busy.set("");}
  }
  void refresh();
  function row(kind:"images"|"books",title:string,detail:string){
    const bytes=()=>sizes()?.[kind]??0;
    return <View class="flex-row items-center gap-3">
      <View class="flex-1 min-w-0 gap-1">
        <Text class="text-[13px] font-medium text-foreground">{title}</Text>
        <Text class="text-[11.5px] text-muted-foreground">{detail}</Text>
      </View>
      <Text class="text-[12px] tabular-nums text-muted-foreground">{!sizes()?"—":bytes()>=1048576?(bytes()/1048576).toFixed(1)+" MB":Math.ceil(bytes()/1024)+" KB"}</Text>
      <SipButton size="xs" testID={"clear-"+kind} label="清理" loading={()=>busy()===kind} loadingLabel="清理中"
        disabled={()=>!!busy()||!bytes()} onPress={()=>refresh(kind)}/>
    </View>
  }
  return <View class="rounded-2xl border border-border bg-card p-5 gap-3">
    <View class="flex-row items-center justify-between">
      <Text class="text-[14px] font-semibold text-foreground">本地缓存</Text>
      <SipButton label="刷新" size="xs" variant="ghost" icon={RefreshCw} disabled={()=>!!busy()} onPress={()=>refresh()}/>
    </View>
    {row("images","图片","频道头像、书籍封面和文章配图，按来源更新。")}
    {row("books","微信读书","简介和目录每 7 天按需更新，热门划线每 3 天更新。")}
    <Text class="text-[11.5px] text-muted-foreground">清理后按需重新加载。已下载的书、字幕和个人笔记会保留。</Text>
  </View>
}

export function SettingsGeneralSection() {
  const proxyInput = signal(
    typeof unifiedSettings()?.subcast?.proxy === "string"
      ? String(unifiedSettings()!.subcast.proxy)
      : ""
  );
  const rssOriginInput = signal(unifiedSettings()?.sip.rssOrigin || "https://rss.qiaomu.ai");
  const saving = signal(false);
  const savedDone = signal(false);
  const checkingNet = signal(false);
  const netResults = signal<NetworkCheckItem[]>([]);
  const ytSigningOut = signal(false);
  const biliSigningOut = signal(false);
  let hydratedGeneral = Boolean(unifiedSettings());

  void refreshYouTubeAuthStatus();
  void refreshBilibiliAuthStatus();

  async function handleBilibiliSignOut() {
    if (biliSigningOut()) return;
    biliSigningOut.set(true);
    try {
      await sipApi.bilibiliSignOut();
      bilibiliAuth.set({ signedIn: false });
      notify("已退出 B 站登录");
    } catch (e) {
      notify(`退出失败：${String(e)}`, "error");
    } finally {
      biliSigningOut.set(false);
    }
  }

  async function handleYouTubeSignOut() {
    if (ytSigningOut()) return;
    ytSigningOut.set(true);
    try {
      await sipApi.youtubeSignOut();
      youtubeSignedIn.set(false);
      notify("已退出 YouTube 登录");
    } catch (e) {
      notify(`退出失败：${String(e)}`, "error");
    } finally {
      ytSigningOut.set(false);
    }
  }

  effect(() => {
    const u = unifiedSettings();
    if (!u || hydratedGeneral) return;
    hydratedGeneral = true;
    if (!proxyInput()) {
      proxyInput.set(typeof u.subcast?.proxy === "string" ? String(u.subcast.proxy) : "");
    }
    if (rssOriginInput() === "https://rss.qiaomu.ai" && u.sip.rssOrigin) {
      rssOriginInput.set(u.sip.rssOrigin);
    }
  });

  async function saveGeneral() {
    const u = unifiedSettings();
    if (!u || saving()) return;
    saving.set(true);
    try {
      const saved = await sipApi.saveSettings({
        sip: { ...u.sip, rssOrigin: rssOriginInput().trim() || "https://rss.qiaomu.ai" },
        subcast: {
          ...u.subcast,
          proxy: proxyInput().trim(),
        },
      });
      unifiedSettings.set(saved);
      savedDone.set(true);
      setTimeout(() => savedDone.set(false), 2400);
      notify("网络与服务设置已保存");
    } catch (e) {
      notify(`保存失败：${String(e)}`, "error");
    } finally {
      saving.set(false);
    }
  }

  async function runNetworkDiag() {
    if (checkingNet()) return;
    checkingNet.set(true);
    try {
      const { checks } = await sipApi.networkCheck();
      netResults.set(checks);
    } catch (e) {
      notify(`网络诊断失败：${String(e)}`, "error");
    } finally {
      checkingNet.set(false);
    }
  }

  function labelForCheck(id: string): string {
    switch (id) {
      case "qiaomuRss":
        return "乔木精选 RSS (rss.qiaomu.ai)";
      case "proxy":
        return "当前代理通道";
      case "youtube":
        return "YouTube 访问";
      case "video":
        return "YouTube 视频流 (googlevideo)";
      case "ytdlpSource":
        return "yt-dlp 下载源";
      case "ytdlp":
        return "本机 yt-dlp 组件";
      default:
        return id;
    }
  }

  return (
    <View class="gap-5">
      {/* Proxy & RSS Origin */}
      <View class="rounded-2xl border border-border bg-card p-5 gap-4">
        <View class="flex-row items-center gap-2">
          <Ico icon={Globe} size={15} class={SIP_ACCENT.icon} />
          <Text class="text-[14px] font-semibold text-foreground">
            网络与代理
          </Text>
        </View>
        <View class="gap-1.5">
          <Text class="text-[11.5px] font-medium text-muted-foreground">
            代理（留空跟随系统）
          </Text>
          <View class="rounded-xl border border-border bg-sidebar px-3 py-2">
            <Input
              value={proxyInput()}
              placeholder="例如 http://127.0.0.1:7890"
              onChange={(e) => proxyInput.set(e.value)}
              class="text-[13px] text-foreground"
            />
          </View>
        </View>
        <View class="gap-1.5">
          <Text class="text-[11.5px] font-medium text-muted-foreground">乔木 RSS 服务地址</Text>
          <View class="rounded-xl border border-border bg-sidebar px-3 py-2">
            <Input
              value={rssOriginInput()}
              placeholder="https://rss.qiaomu.ai"
              onChange={(e) => rssOriginInput.set(e.value)}
              class="text-[13px] text-foreground"
            />
          </View>
        </View>
        <View class="flex-row items-center justify-between">
          <SipButton
            label="一键网络诊断"
            loadingLabel="诊断测速中…"
            icon={Wifi}
            size="md"
            variant="secondary"
            loading={checkingNet}
            onPress={runNetworkDiag}
          />
          <SipButton
            testID="general-save" label="保存网络设置"
            loadingLabel="保存中…"
            doneLabel="已保存"
            size="md"
            variant="primary"
            loading={saving}
            done={savedDone}
            onPress={saveGeneral}
          />
        </View>

        <If when={netResults().length > 0}>
          <View class="rounded-xl border border-border bg-sidebar p-3.5 gap-2">
            <Each of={netResults()}>
              {(c) => (
                <View class="flex-row items-center justify-between gap-2">
                  <View class="flex-row items-center gap-2 flex-1">
                    <View
                      class={
                        c().ok
                          ? "w-2 h-2 rounded-full bg-emerald-500"
                          : "w-2 h-2 rounded-full bg-red-500"
                      }
                    />
                    <Text class="text-[12px] text-foreground">
                      {labelForCheck(c().id)}
                    </Text>
                  </View>
                  <Text class="text-[11px] font-mono text-muted-foreground">
                    {[c().ms != null ? `${c().ms}ms` : "", c().detail].filter(Boolean).join(" · ")}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>

      {/* Optional YouTube Account (for datacenter proxy bot-check fallback) */}
      <View class="rounded-2xl border border-border bg-card p-5 gap-3">
        <View class="flex-row items-center justify-between gap-3">
          <View class="flex-1 min-w-0 gap-1">
            <View class="flex-row items-center gap-2">
              <Text class="text-[14px] font-semibold text-foreground">YouTube 账号（可选）</Text>
              <If when={youtubeSignedIn() !== null}>
                <View
                  class={
                    youtubeSignedIn()
                      ? "rounded-full px-2 py-0.5 bg-emerald-500/12"
                      : "rounded-full px-2 py-0.5 bg-muted"
                  }
                >
                  <Text
                    class={
                      youtubeSignedIn()
                        ? "text-[11px] font-medium text-emerald-600 dark:text-emerald-400"
                        : "text-[11px] text-muted-foreground"
                    }
                  >
                    {youtubeSignedIn() ? "已登录" : "未登录"}
                  </Text>
                </View>
              </If>
            </View>
            <Text class="text-[12px] leading-[18px] text-muted-foreground">
              登录后可在「发现 → 视频与播客」一键导入已订阅频道、搜索频道与单条视频，并在代理节点触发机器人验证时自动复用会话。凭证仅保存在本机。
            </Text>
          </View>
          <If
            when={Boolean(youtubeSignedIn())}
            else={
              <SipButton
                testID="youtube-settings-login-btn"
                size="sm"
                variant="secondary"
                label="登录 YouTube"
                onPress={() => openYouTubeLogin()}
              />
            }
          >
            <SipButton
              testID="youtube-settings-logout-btn"
              size="sm"
              variant="secondary"
              label="退出登录"
              loadingLabel="退出中…"
              loading={ytSigningOut}
              onPress={() => void handleYouTubeSignOut()}
            />
          </If>
        </View>
      </View>

      {/* Optional Bilibili Account (for search, followings import, 1080p stream & subtitles) */}
      <View class="rounded-2xl border border-border bg-card p-5 gap-3">
        <View class="flex-row items-center justify-between gap-3">
          <View class="flex-1 min-w-0 gap-1">
            <View class="flex-row items-center gap-2">
              <Text class="text-[14px] font-semibold text-foreground">B 站账号（可选）</Text>
              <If when={bilibiliAuth() !== null}>
                <View
                  class={
                    bilibiliAuth()?.signedIn
                      ? "rounded-full px-2 py-0.5 bg-emerald-500/12"
                      : "rounded-full px-2 py-0.5 bg-muted"
                  }
                >
                  <Text
                    class={
                      bilibiliAuth()?.signedIn
                        ? "text-[11px] font-medium text-emerald-600 dark:text-emerald-400"
                        : "text-[11px] text-muted-foreground"
                    }
                  >
                    {bilibiliAuth()?.signedIn
                      ? bilibiliAuth()?.uname
                        ? `已登录 · ${bilibiliAuth()?.uname}`
                        : "已登录"
                      : "未登录"}
                  </Text>
                </View>
              </If>
            </View>
            <Text class="text-[12px] leading-[18px] text-muted-foreground">
              登录后可在「发现 → 视频与播客」搜索 UP 主与视频、一键导入关注列表，并解锁 B 站高清播放流与官方/AI 字幕。凭证仅保存在本机 WebKit 沙盒内。
            </Text>
          </View>
          <If
            when={Boolean(bilibiliAuth()?.signedIn)}
            else={
              <SipButton
                testID="bilibili-settings-login-btn"
                size="sm"
                variant="secondary"
                label="登录 B 站"
                onPress={() => openBilibiliLogin()}
              />
            }
          >
            <SipButton
              testID="bilibili-settings-logout-btn"
              size="sm"
              variant="secondary"
              label="退出登录"
              loadingLabel="退出中…"
              loading={biliSigningOut}
              onPress={() => void handleBilibiliSignOut()}
            />
          </If>
        </View>
      </View>

      {/* Keyboard Shortcuts Reference (compact 2-column grid) */}
      <View class="rounded-2xl border border-border bg-card p-5 gap-3">
        <View class="flex-row items-center gap-2">
          <Ico icon={Keyboard} size={14} class={SIP_ACCENT.icon} />
          <Text class="text-[14px] font-semibold text-foreground">
            快捷键
          </Text>
        </View>
        <View class="flex-row flex-wrap gap-x-6 gap-y-1">
          <Each of={[...SHORTCUTS]}>
            {(row) => (
              <View
                class="flex-row items-center justify-between py-1.5 border-b border-[#F2EFE8] dark:border-[#22201C]"
                style={{ width: "47%" }}
              >
                <Text class="text-[12px] text-muted-foreground">{row()[1]}</Text>
                <View class="rounded-md bg-muted px-2 py-0.5">
                  <Text class="text-[11px] font-mono text-foreground">
                    {row()[0]}
                  </Text>
                </View>
              </View>
            )}
          </Each>
        </View>
      </View>

      <ReadingCache/>
      <View class="rounded-2xl border border-border bg-card p-5 gap-2.5">
        <View class="flex-row items-center gap-2">
          <Ico icon={FolderOpen} size={15} class={SIP_ACCENT.icon} />
          <Text class="text-[14px] font-semibold text-foreground">
            本机数据存储位置
          </Text>
        </View>
        <View class="flex-row items-center justify-between gap-3">
          <Text class="flex-1 min-w-0 line-clamp-1 text-[11px] font-mono text-muted-foreground">
            Sip 数据与 RSS 库：{unifiedSettings()?.dataDir || "~/Library/Application Support/ai.qiaomu.sip"}
          </Text>
          <View
            onPress={() =>
              void sipApi.openSystemPath(
                unifiedSettings()?.dataDir || "~/Library/Application Support/ai.qiaomu.sip"
              )
            }
            role="button"
            style={{ cursor: "pointer", flexShrink: 0 }}
            class="rounded-md px-2 py-0.5 hover:bg-accent"
          >
            <Text class="text-[11px] font-medium text-sip-accent">在访达中打开</Text>
          </View>
        </View>
        <View class="flex-row items-center justify-between gap-3">
          <Text class="flex-1 min-w-0 line-clamp-1 text-[11px] font-mono text-muted-foreground">
            SubCast 共享媒体与模型库：{unifiedSettings()?.subcastDataDir || "~/Library/Application Support/ai.qiaomu.subcast"}
          </Text>
          <View
            onPress={() =>
              void sipApi.openSystemPath(
                unifiedSettings()?.subcastDataDir || "~/Library/Application Support/ai.qiaomu.subcast"
              )
            }
            role="button"
            style={{ cursor: "pointer", flexShrink: 0 }}
            class="rounded-md px-2 py-0.5 hover:bg-accent"
          >
            <Text class="text-[11px] font-medium text-sip-accent">在访达中打开</Text>
          </View>
        </View>
      </View>
    </View>
  );
}

type UpdateBannerState =
  | { kind: "idle" }
  | { kind: "latest"; msg: string }
  | {
      kind: "pkg";
      version: string;
      build: number;
      notes?: string | null;
      size?: number | null;
      downloading?: boolean;
      pct?: number;
      progressText?: string;
      ready?: boolean;
    }
  | {
      kind: "app";
      version: string;
      notes?: string | null;
      url: string;
      canInstall: boolean;
      shell?: boolean;
      downloading?: boolean;
      pct?: number;
      progressText?: string;
      ready?: boolean;
    }
  | { kind: "error"; msg: string };

export function SettingsAboutSection() {
  const checking = signal(false);
  const updateState = signal<UpdateBannerState>({ kind: "idle" });
  const changelogOpen = signal(false);
  let activeDownloadAbort: AbortController | null = null;
  cleanup(() => {
    activeDownloadAbort?.abort();
    activeDownloadAbort = null;
  });

  const shell = (() => {
    try {
      return shellInfo();
    } catch {
      return { version: "0.2.0", build: 4, nshVersion: "0.9.0", packages: false };
    }
  })();

  const pkg = (() => {
    try {
      return runningPackage();
    } catch {
      return null;
    }
  })();

  // When the user opens About via the sidebar "有更新" badge, hydrate immediately.
  if (availableUpdate() && updateState().kind === "idle") {
    const pre = availableUpdate();
    if (pre?.kind === "app") {
      updateState.set({
        kind: "app",
        version: pre.version,
        notes: pre.notes,
        url: pre.url,
        canInstall: pre.canInstall,
        shell: pre.shell,
      });
    } else if (pre?.kind === "pkg") {
      updateState.set({
        kind: "pkg",
        version: pre.version,
        build: pre.build,
        notes: pre.notes,
        size: pre.size,
      });
    }
  }

  async function handleCheckIncrementalUpdate() {
    if (checking()) return;
    if (platform() === "windows") {
      updateState.set({
        kind: "latest",
        msg: "Windows 版请从 GitHub Releases 下载最新安装包，暂不支持在线增量更新。",
      });
      return;
    }
    checking.set(true);
    updateState.set({ kind: "idle" });
    try {
      const found = await resolveAvailableUpdate({
        checkApp: () => checkForUpdate({ locale: "zh-CN" }),
        checkPkg: () => checkForPackage({ locale: "zh-CN" }),
      });
      availableUpdate.set(found);
      if (found?.kind === "app") {
        updateState.set({
          kind: "app",
          version: found.version,
          notes: found.notes,
          url: found.url,
          canInstall: found.canInstall,
          shell: found.shell,
        });
        return;
      }
      if (found?.kind === "pkg") {
        updateState.set({
          kind: "pkg",
          version: found.version,
          build: found.build,
          notes: found.notes,
          size: found.size,
        });
        return;
      }
      updateState.set({
        kind: "latest",
        msg: shell.packages
          ? "当前已是最新版本。"
          : "本地开发模式下请使用安装版检查更新。",
      });
    } catch (e) {
      updateState.set({ kind: "error", msg: String(e) });
    } finally {
      checking.set(false);
    }
  }

  function cancelActiveDownload() {
    if (!activeDownloadAbort) return;
    activeDownloadAbort.abort();
    activeDownloadAbort = null;
  }

  async function applyUpdate() {
    const st = updateState();
    if ((st.kind === "pkg" || st.kind === "app") && st.downloading) return;
    if (st.kind === "pkg") {
      if (st.ready) {
        await cachePendingUpdateNotice({
          version: st.version,
          build: st.build,
          kind: "pkg",
          notes: st.notes,
        });
        await restartToPackage();
        return;
      }
      updateState.set({
        ...st,
        downloading: true,
        pct: 0,
        progressText: formatUpdateProgressText(0, st.size).text,
      });
      try {
        await downloadPackage((p) => {
          const { pct, text } = formatUpdateProgressText(p.received, p.total ?? st.size);
          updateState.set({ ...st, downloading: true, pct, progressText: text });
        });
        await cachePendingUpdateNotice({
          version: st.version,
          build: st.build,
          kind: "pkg",
          notes: st.notes,
        });
        updateState.set({
          ...st,
          downloading: false,
          pct: 100,
          progressText: "已准备就绪，重启后立即生效",
          ready: true,
        });
        notify("增量更新包已下载并校验签名，点击「立即重启生效」即刻生效");
      } catch (e) {
        updateState.set({ kind: "error", msg: `下载增量包失败：${String(e)}` });
      }
    } else if (st.kind === "app") {
      if (!st.canInstall) {
        void openUrl(st.url || SIP_RELEASES_URL);
        return;
      }
      if (st.ready) {
        await cachePendingUpdateNotice({
          version: st.version,
          kind: "app",
          notes: st.notes,
          url: st.url,
        });
        await installAndRestart();
        return;
      }
      const controller = new AbortController();
      activeDownloadAbort = controller;
      updateState.set({
        ...st,
        downloading: true,
        pct: 0,
        progressText: formatUpdateProgressText(0).text,
      });
      try {
        await downloadUpdate(
          (p) => {
            const { pct, text } = formatUpdateProgressText(p.received, p.total);
            updateState.set({ ...st, downloading: true, pct, progressText: text });
          },
          { signal: controller.signal },
        );
        activeDownloadAbort = null;
        await cachePendingUpdateNotice({
          version: st.version,
          kind: "app",
          notes: st.notes,
          url: st.url,
        });
        updateState.set({
          ...st,
          downloading: false,
          pct: 100,
          progressText: "新版安装包已就绪，点击「立即重启生效」完成升级",
          ready: true,
        });
        notify("新版安装包已就绪，点击「立即重启生效」完成升级");
      } catch (e) {
        activeDownloadAbort = null;
        if (isAbortError(e)) {
          updateState.set({
            ...st,
            downloading: false,
            pct: 0,
            progressText: undefined,
            ready: false,
          });
          notify("已取消更新下载");
          return;
        }
        updateState.set({ kind: "error", msg: `下载更新失败：${String(e)}` });
      }
    }
  }

  const AUTHOR_LINKS = [
    { label: "qiaomu.ai", url: "https://qiaomu.ai" },
    { label: "乔木博客", url: "https://blog.qiaomu.ai" },
    { label: "Next Token 播客", url: "https://nexttoken.tv" },
    { label: "X (@vista8)", url: "https://x.com/vista8" },
    { label: "GitHub", url: "https://github.com/joeseesun" },
  ] as const;

  let tapCount = 0;
  let tapResetAt = 0;
  function handleLogoTap() {
    const now = Date.now();
    if (now > tapResetAt) tapCount = 0;
    tapResetAt = now + 3000;
    tapCount += 1;
    if (tapCount >= 5) {
      tapCount = 0;
      if (!labsUnlocked()) {
        unlockLabs();
        notify("已开启实验功能（Labs）");
      } else {
        notify("实验功能已处于开启状态");
      }
    }
  }

  return (
    <View class="gap-5">
      {/* Brand + Incremental Auto-Updater Hero Card */}
      <View class="rounded-2xl border border-border bg-card p-6 gap-4">
        <View class="flex-row items-center gap-4">
          <View
            testID="about-logo-tap"
            role="button"
            style={{ cursor: "pointer" }}
            onPress={handleLogoTap}
            class="active:opacity-80"
          >
            <SipBrewLogo size={54} />
          </View>
          <View class="flex-1 gap-1">
            <View class="flex-row items-center gap-2">
              <Text class="text-[20px] font-semibold text-foreground">
                Sip · 细品
              </Text>
              <View
                testID="about-version-whats-new-btn"
                role="button"
                tooltip={<SipTooltip label="查看本版更新说明" placement="top" />}
                style={{ cursor: "pointer" }}
                onPress={() => openCurrentVersionWhatsNew()}
                class="rounded-full bg-muted px-2.5 py-0.5 hover:bg-accent active:opacity-75"
              >
                <Text class="text-[11px] font-mono text-sip-accent">
                  v{pkg?.version || shell.version || "0.2.0"}
                  {pkg ? ` · 增量包 #${pkg.build}` : ` · NSH ${shell.nshVersion}`}
                </Text>
              </View>
            </View>
            <Text class="text-[12.5px] text-muted-foreground">
              RSS 精读、视频播客、电子书与 AI 伴读合一。
            </Text>
          </View>
        </View>

        {/* Incremental Auto-Update Action Bar */}
        <View class="flex-row flex-wrap items-center gap-2 pt-1">
          <SipButton
            label="检查增量更新"
            loadingLabel="检查增量更新中…"
            icon={RefreshCw}
            size="md"
            variant="primary"
            loading={checking}
            onPress={handleCheckIncrementalUpdate}
          />
          <SipButton
            label={() => (changelogOpen() ? "收起更新日志" : "更新日志")}
            icon={History}
            size="md"
            variant="secondary"
            onPress={() => changelogOpen.update((v) => !v)}
          />
          <SipButton
            label="乔木博客"
            icon={ExternalLink}
            size="md"
            variant="secondary"
            onPress={() => openUrl("https://blog.qiaomu.ai")}
          />
          <SipButton
            testID="about-replay-onboarding-btn"
            label="使用指南"
            icon={BookOpen}
            size="md"
            variant="secondary"
            onPress={() => void openReadingGuide()}
          />
        </View>

        {/* Update Status Banner */}
        <If when={updateState().kind === "latest"}>
          <View class="flex-row items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-3.5 py-2.5">
            <Ico icon={Check} size={13} class="text-emerald-700 dark:text-emerald-400" />
            <Text class="text-[12px] text-emerald-800 dark:text-emerald-300 flex-1">
              {(updateState() as { kind: "latest"; msg: string }).msg}
            </Text>
          </View>
        </If>

        <If when={updateState().kind === "pkg" || updateState().kind === "app"}>
          <View class="rounded-xl bg-sip-dot/10 border border-[#E5D6C0] dark:border-[#3D3124] px-4 py-3 gap-2.5">
            <View class="flex-row items-center justify-between gap-3">
              <View class="flex-1 gap-1">
                <Text class="text-[13px] font-semibold text-foreground">
                  {(() => {
                    const st = updateState();
                    if (st.kind === "pkg") {
                      const sizeTag = st.size ? ` · ${formatUpdateBytes(st.size)}` : "";
                      return `发现新版本 v${st.version}（轻量增量热更新 #${st.build}${sizeTag}）`;
                    }
                    if (st.kind === "app") {
                      return st.shell
                        ? `发现原生内核更新 v${st.version}（支持 zstd 差分增量更新）`
                        : `发现新版本 v${st.version}（支持 zstd 差分增量更新）`;
                    }
                    return "";
                  })()}
                </Text>
                <If
                  when={(() => {
                    const st = updateState();
                    return st.kind === "app" && !st.canInstall;
                  })()}
                >
                  <Text class="text-[11.5px] text-muted-foreground">
                    当前应用位于只读目录，无法直接原地覆盖升级；请将 Sip 移至「应用程序」文件夹或前往 GitHub 下载。
                  </Text>
                </If>
                <If when={Boolean((updateState() as { downloading?: boolean; ready?: boolean }).downloading || (updateState() as { ready?: boolean }).ready)}>
                  <Text class="text-[11.5px] text-muted-foreground">
                    {(() => {
                      const st = updateState() as { downloading?: boolean; pct?: number; progressText?: string };
                      if (st.downloading) {
                        return st.progressText || `正在下载并验证签名… ${st.pct ?? 0}%`;
                      }
                      return st.progressText || "已准备就绪，重启后立即生效";
                    })()}
                  </Text>
                </If>
              </View>
              <View class="flex-row items-center gap-2">
                <If
                  when={(() => {
                    const st = updateState();
                    return st.kind === "app" && Boolean(st.downloading);
                  })()}
                >
                  <SipButton
                    size="sm"
                    variant="secondary"
                    label="取消下载"
                    onPress={cancelActiveDownload}
                  />
                </If>
                <SipButton
                  size="sm"
                  variant="primary"
                  safetyTimeoutMs={0}
                  slowThresholdMs={0}
                  loading={() => Boolean((updateState() as { downloading?: boolean }).downloading)}
                  loadingLabel="下载更新中…"
                  label={() => {
                    const st = updateState();
                    if (st.kind === "app" && !st.canInstall) return "前往 GitHub 下载";
                    return (st as { ready?: boolean }).ready ? "立即重启生效" : "下载并更新";
                  }}
                  onPress={() => void applyUpdate()}
                />
              </View>
            </View>
            <If when={Boolean((updateState() as { downloading?: boolean }).downloading)}>
              <View class="h-1.5 w-full rounded-full bg-border/70 overflow-hidden">
                <View
                  class="h-full rounded-full bg-sip-accent"
                  style={{
                    width: `${Math.max(4, Math.min(100, (updateState() as { pct?: number }).pct ?? 0))}%`,
                  }}
                />
              </View>
            </If>
            <If when={Boolean((updateState() as { notes?: string | null }).notes)}>
              <View class="rounded-lg bg-card/80 border border-border/70 px-3 py-2 gap-1">
                <Text class="text-[11px] font-semibold text-muted-foreground">本次更新日志</Text>
                <Text class="text-[11.5px] leading-[18px] text-foreground">
                  {String((updateState() as { notes?: string | null }).notes || "").trim()}
                </Text>
              </View>
            </If>
            <View class="flex-row items-center justify-between pt-0.5">
              <Text class="text-[11px] text-muted-foreground">
                更新包来自 GitHub Releases，支持断点续传；若网络较慢可手动下载。
              </Text>
              <View
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded-md px-2 py-0.5 hover:bg-card/80 active:opacity-75"
                onPress={() => {
                  const st = updateState();
                  void openUrl(st.kind === "app" && st.url ? st.url : SIP_RELEASES_URL);
                }}
              >
                <Text class="text-[11px] font-medium text-sip-accent">前往 GitHub 下载</Text>
              </View>
            </View>
          </View>
        </If>

        <If when={updateState().kind === "error"}>
          <View class="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-3.5 py-2.5 gap-2">
            <Text class="text-[12px] text-red-700 dark:text-red-300">
              更新失败：{(updateState() as { kind: "error"; msg: string }).msg}
            </Text>
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-[11px] text-red-600/80 dark:text-red-300/80">
                可检查「网络与通用」代理设置后重试（支持断点续传），或直接手动安装。
              </Text>
              <SipButton
                size="xs"
                variant="secondary"
                icon={ExternalLink}
                label="前往 GitHub 下载"
                onPress={() => void openUrl(SIP_RELEASES_URL)}
              />
            </View>
          </View>
        </If>

        {/* Collapsible Changelog */}
        <If when={changelogOpen()}>
          <View class="rounded-xl bg-sidebar border border-border p-4 gap-2.5">
            <Each of={CHANGELOG_ITEMS}>
              {(item) => (
                <View class="gap-1.5">
                  <Text class="text-[12px] font-semibold text-foreground">
                    {item().ver} · {item().date}
                  </Text>
                  <Each of={item().notes}>
                    {(n) => (
                      <Text class="text-[12px] text-muted-foreground">• {n()}</Text>
                    )}
                  </Each>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>

      {/* Experimental Labs Card (unlocked by tapping the logo 5 times) */}
      <If when={labsUnlocked()}>
        <View testID="about-labs-card" class="rounded-2xl border border-border bg-card p-5 gap-3">
          <View class="flex-row items-center justify-between">
            <Text class="text-[14px] font-semibold text-foreground">实验功能（Labs）</Text>
            <View class="rounded-full bg-sip-dot/10 px-2.5 py-0.5">
              <Text class="text-[11px] font-medium text-sip-accent">已解锁</Text>
            </View>
          </View>
          <View class="gap-2.5">
            {LAB_ITEMS.map((item) => {
              const on = () => isLabEnabled(item.id);
              return (
                <View class="flex-row items-center justify-between gap-3 pt-2 border-t border-border/70">
                  <View class="flex-1 gap-0.5">
                    <Text class="text-[13px] font-medium text-foreground">{item.title}</Text>
                    <Text class="text-[11.5px] text-muted-foreground">{item.desc}</Text>
                  </View>
                  <SipButton
                    size="xs"
                    variant={() => (on() ? "primary" : "secondary")}
                    label={() => (on() ? "已开启" : "已关闭")}
                    onPress={() => {
                      const next = !on();
                      setLabEnabled(item.id, next);
                      notify(`${item.title}已${next ? "开启" : "关闭"}`);
                    }}
                  />
                </View>
              );
            })}
          </View>
        </View>
      </If>

      {/* SubCast-Style Dual QR Cards: WeChat Official Account + Buy Me a Coffee Reward */}
      <View class="flex-row gap-4">
        <View class="flex-1 rounded-2xl border border-border bg-card p-5 flex-row items-center gap-4">
          <View class="rounded-xl overflow-hidden border border-border bg-white p-1.5">
            <Image src={wechatQr} style={{ width: 98, height: 98 }} class="object-cover rounded-lg" />
          </View>
          <View class="flex-1 gap-1.5">
            <View class="flex-row items-center gap-1.5">
              <Ico icon={MessageCircle} size={14} class="text-emerald-600" />
              <Text class="text-[14px] font-semibold text-foreground">
                关注公众号
              </Text>
            </View>
            <Text class="text-[12px] text-muted-foreground leading-relaxed">
              搜索「向阳乔木推荐看」，获取 AI 工具实测与 Sip 更新。
            </Text>
          </View>
        </View>

        <View class="flex-1 rounded-2xl border border-border bg-card p-5 flex-row items-center gap-4">
          <View class="rounded-xl overflow-hidden border border-border bg-white p-1.5">
            <Image src={rewardQr} style={{ width: 98, height: 98 }} class="object-cover rounded-lg" />
          </View>
          <View class="flex-1 gap-1.5">
            <View class="flex-row items-center gap-1.5">
              <Ico icon={Heart} size={14} class={SIP_ACCENT.icon} />
              <Text class="text-[14px] font-semibold text-foreground">
                请我喝杯咖啡
              </Text>
            </View>
            <Text class="text-[12px] text-muted-foreground leading-relaxed">
              如果 Sip 帮到了你，欢迎扫码赞赏支持持续更新。
            </Text>
          </View>
        </View>
      </View>

      {/* Author Footer Links */}
      <View class="flex-row flex-wrap items-center justify-between px-1 pt-1 gap-3">
        <View class="flex-row flex-wrap items-center gap-4">
          <Each of={[...AUTHOR_LINKS]}>
            {(lnk) => (
              <View
                onPress={() => void openUrl(lnk().url)}
                role="button"
                style={{ cursor: "pointer" }}
                class="active:opacity-75"
              >
                <Text class="text-[12px] text-muted-foreground hover:text-sip-accent">
                  {lnk().label}
                </Text>
              </View>
            )}
          </Each>
        </View>
        <Text class="text-[11px] text-muted-foreground">© 2026 向阳乔木 · Sip 细品</Text>
      </View>
    </View>
  );
}
