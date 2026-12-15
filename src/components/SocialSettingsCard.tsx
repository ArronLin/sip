/**
 * [INPUT]: depends on nsh primitives (openUrl, signal, Text, View), Input from "nsh/base", sipApi, appStore (activeChannel, notify, selectChannel, sipSettings, updateSipTypography), SipButton, SocialLoginDialog, Icons
 * [OUTPUT]: exports SocialSettingsCard with streamlined X one-click sub-account login first, TwitterAPI.io BYOK with referral link, Weibo one-click login, collapsible advanced Cookie/RSSHub drawer, and live connection tests
 * [POS]: Social subscription configuration panel mounted inside Settings › 订阅与分组
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { openUrl, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  activeChannel,
  notify,
  selectChannel,
  sipSettings,
  updateSipTypography,
} from "../store/appStore";
import type { SocialConfigStatus } from "../types";
import { Check, ChevronDown, ChevronRight, ExternalLink, Ico } from "./Icons";
import { SipButton } from "./SipButton";
import { SocialLoginDialog } from "./SocialLoginDialog";
import { PlatformIcon } from "./PlatformIcon";

const TWITTERAPI_URL = "https://twitterapi.io/?ref=c4uusqqn";

const field =
  "flex-1 h-8 px-2.5 rounded-lg border border-border bg-sidebar text-[12px] text-foreground";

export function SocialSettingsCard() {
  const cfg = signal<SocialConfigStatus | null>(null);
  const rsshubUrl = signal(sipSettings().rsshubBaseUrl || "https://rsshub.app");
  const rsshubKey = signal("");
  const weiboCookie = signal("");
  const jikeCookie = signal("");
  const zhihuCookie = signal("");
  const xhsCookie = signal("");
  const twitterApiKey = signal("");
  const xAuthToken = signal("");
  const xCt0 = signal("");
  const advancedOpen = signal(false);
  const loginPlatform = signal<"x" | "weibo" | "jike" | "zhihu" | "xiaohongshu" | null>(null);
  const saving = signal(false);
  const loggingOut = signal<"" | "x" | "weibo" | "jike" | "zhihu" | "xiaohongshu">("");
  const resettingCircuit = signal(false);
  const testingPlatform = signal<"" | "weibo" | "x" | "jike" | "zhihu" | "xiaohongshu" | "bluesky" | "reddit" | "github" | "hn" | "v2ex" | "rsshub">("");
  const testResults = signal<Record<string, { ok: boolean; text: string }>>({});

  async function loadConfig() {
    try {
      const data = await sipApi.getSocialConfig();
      cfg.set(data);
      rsshubUrl.set(data.rsshubBaseUrl || "https://rsshub.app");
    } catch {
      // keep defaults
    }
  }
  void loadConfig();

  const enabled = () => sipSettings().showSocial !== false;

  async function toggleEnabled() {
    const next = !enabled();
    await updateSipTypography({ showSocial: next });
    if (!next && activeChannel().mode === "social") {
      await selectChannel({ mode: "qiaomu", label: "今日精选" });
    }
    notify(next ? "已启用「动态」订阅（X / 微博 / Bluesky / 即刻）" : "已关闭「动态」菜单与入口");
  }

  async function savePatch(patch: Parameters<typeof sipApi.saveSocialConfig>[0], label: string) {
    if (saving()) return;
    saving.set(true);
    try {
      const next = await sipApi.saveSocialConfig(patch);
      cfg.set(next);
      if (patch.rsshubBaseUrl) {
        await updateSipTypography({ rsshubBaseUrl: next.rsshubBaseUrl });
      }
      if (patch.weiboCookie !== undefined) weiboCookie.set("");
      if (patch.jikeCookie !== undefined) jikeCookie.set("");
      if (patch.zhihuCookie !== undefined) zhihuCookie.set("");
      if (patch.xhsCookie !== undefined) xhsCookie.set("");
      if (patch.twitterApiKey !== undefined) twitterApiKey.set("");
      if (patch.xCookie !== undefined) {
        xAuthToken.set("");
        xCt0.set("");
      }
      if (patch.rsshubKey !== undefined) rsshubKey.set("");
      notify(`已保存${label}`);
    } catch (e) {
      notify(`保存失败：${String(e)}`, "error");
    } finally {
      saving.set(false);
    }
  }

  function buildXCookiePayload(): string {
    const raw = xAuthToken().trim();
    const ct0 = xCt0().trim();
    if (!raw) return "";
    if (raw.includes("=")) {
      if (ct0 && !raw.toLowerCase().includes("ct0=")) {
        return `${raw.replace(/;+\s*$/, "")}; ct0=${ct0}`;
      }
      return raw;
    }
    return ct0 ? `auth_token=${raw}; ct0=${ct0}` : raw;
  }

  async function handleLogout(platform: "x" | "weibo" | "jike" | "zhihu" | "xiaohongshu") {
    if (loggingOut()) return;
    loggingOut.set(platform);
    try {
      const res = await sipApi.logoutSocialCookie(platform);
      cfg.set(res.config);
      notify(
        platform === "x"
          ? "已退出 X 小号并清除登录态"
          : platform === "jike"
            ? "已退出即刻登录态"
            : platform === "zhihu"
              ? "已退出知乎登录态"
              : platform === "xiaohongshu"
                ? "已退出小红书登录态"
                : "已退出微博登录态"
      );
    } catch (e) {
      notify(`退出失败：${String(e)}`, "error");
    } finally {
      loggingOut.set("");
    }
  }

  async function handleResetCircuit() {
    if (resettingCircuit()) return;
    resettingCircuit.set(true);
    try {
      const next = await sipApi.resetSocialCircuit();
      cfg.set(next);
      notify("已重置 X 小号限流冷却");
    } catch (e) {
      notify(`重置失败：${String(e)}`, "error");
    } finally {
      resettingCircuit.set(false);
    }
  }

  async function runTest(platform: "weibo" | "x" | "jike" | "zhihu" | "xiaohongshu" | "bluesky" | "reddit" | "github" | "hn" | "v2ex" | "rsshub") {
    if (testingPlatform()) return;
    testingPlatform.set(platform);
    try {
      const res = await sipApi.testSocialConnection(platform);
      testResults.update((m) => ({
        ...m,
        [platform]: { ok: true, text: `✓ ${res.message} · ${res.ms}ms` },
      }));
    } catch (e) {
      testResults.update((m) => ({
        ...m,
        [platform]: { ok: false, text: `✗ ${String(e)}` },
      }));
    } finally {
      testingPlatform.set("");
      if (platform === "x") {
        void loadConfig();
      }
    }
  }

  return (
    <View
      testID="social-settings-card"
      class="rounded-2xl border border-border bg-card p-5 gap-4"
    >
      {/* Master Feature Toggle */}
      <View class="flex-row items-center justify-between gap-3">
        <View class="flex-1 gap-0.5">
          <Text class="text-[14px] font-semibold text-foreground">
            动态连接护照与社交源（X / 知乎 / 即刻 / 微博等全平台）
          </Text>
          <Text class="text-[12px] text-muted-foreground">
            开启后可在侧栏与探索发现订阅博主动态，关闭后随时可重新打开。
          </Text>
        </View>
        <View
          testID="social-master-toggle"
          onPress={() => void toggleEnabled()}
          role="button"
          style={{ cursor: "pointer" }}
          class={
            enabled()
              ? "flex-row items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 active:opacity-75"
              : "flex-row items-center gap-1.5 rounded-lg border border-border bg-sidebar px-3 py-1.5 active:opacity-75"
          }
        >
          <If when={enabled()}>
            <Ico icon={Check} size={11} class="text-emerald-300 dark:text-emerald-700" />
          </If>
          <Text
            class={
              enabled()
                ? "text-[12px] font-medium text-primary-foreground"
                : "text-[12px] text-muted-foreground"
            }
          >
            {enabled() ? "已启用" : "已关闭"}
          </Text>
        </View>
      </View>

      <If when={enabled()}>
        <View class="gap-4 pt-3 border-t border-border">
          {/* 1. X (Twitter) Real-Time Section: One-Click Sub-Account Login FIRST */}
          <View class="gap-3">
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-[13px] font-semibold text-foreground">
                X (Twitter) 实时时间线
              </Text>
              <SipButton
                testID="social-x-test-btn"
                size="xs"
                variant="secondary"
                label="测试连接"
                loadingLabel="测试中…"
                loading={() => testingPlatform() === "x"}
                onPress={() => void runTest("x")}
              />
            </View>

            {/* Primary Option: One-Click Sub-Account Login */}
            <View
              testID="social-x-cookie-box"
              class="rounded-xl border border-border bg-sidebar p-3.5 gap-2.5"
            >
              <View class="flex-row items-center justify-between gap-3">
                <View class="flex-1 gap-0.5">
                  <View class="flex-row items-center gap-2">
                    <Text class="text-[12.5px] font-semibold text-[#28251F] dark:text-[#F0EDE6]">
                      方式一：登录 X 小号（免费 · 推荐）
                    </Text>
                    <If when={Boolean(cfg()?.xCookieConfigured)}>
                      <View class="rounded-md bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5">
                        <Text class="text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                          {`已登录 ${cfg()?.xCookieMask}`}
                        </Text>
                      </View>
                    </If>
                  </View>
                  <Text class="text-[11.5px] text-muted-foreground">
                    一键登录拉取最新实时推文。建议使用只读小号，已内置限速与熔断保护，仅存本机。
                  </Text>
                </View>

                <View class="flex-row items-center gap-1.5">
                  <SipButton
                    testID="social-x-login-btn"
                    size="xs"
                    variant={cfg()?.xCookieConfigured ? "secondary" : "primary"}
                    label={cfg()?.xCookieConfigured ? "切换小号" : "登录 X 小号"}
                    onPress={() => loginPlatform.set("x")}
                  />
                  <If when={Boolean(cfg()?.xCookieConfigured)}>
                    <SipButton
                      testID="social-x-logout-btn"
                      size="xs"
                      variant="ghost"
                      label="退出"
                      loadingLabel="退出中…"
                      loading={() => loggingOut() === "x"}
                      onPress={() => void handleLogout("x")}
                    />
                  </If>
                </View>
              </View>

              <If when={Boolean(cfg()?.xCircuitOpen)}>
                <View
                  testID="social-x-circuit-banner"
                  class="flex-row items-center justify-between gap-2 rounded-lg bg-rose-50/85 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-800/50 px-3 py-2"
                >
                  <Text class="flex-1 text-[11.5px] text-rose-800 dark:text-rose-200">
                    {`限流保护中（约剩 ${Math.max(1, Math.ceil((cfg()?.xCircuitRemainingSecs ?? 0) / 60))} 分钟）：${cfg()?.xCircuitReason || "触发风控限制"}`}
                  </Text>
                  <SipButton
                    testID="social-x-circuit-reset"
                    size="xs"
                    variant="secondary"
                    label="重置冷却"
                    loadingLabel="重置中…"
                    loading={resettingCircuit}
                    onPress={() => void handleResetCircuit()}
                  />
                </View>
              </If>
            </View>

            {/* Secondary Option: TwitterAPI.io BYOK (zero account risk + referral link) */}
            <View class="rounded-xl border border-border bg-sidebar p-3.5 gap-2">
              <View class="flex-row items-center justify-between gap-2">
                <View class="flex-row items-center gap-2">
                  <Text class="text-[12.5px] font-semibold text-[#28251F] dark:text-[#F0EDE6]">
                    方式二：TwitterAPI.io（零封号风险）
                  </Text>
                  <If when={Boolean(cfg()?.twitterApiConfigured)}>
                    <View class="rounded-md bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5">
                      <Text class="text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                        {`已配置 ${cfg()?.twitterApiMask}`}
                      </Text>
                    </View>
                  </If>
                </View>

                <View class="flex-row items-center gap-2">
                  <If when={Boolean(cfg()?.twitterApiConfigured)}>
                    <View
                      onPress={() => void savePatch({ twitterApiKey: "" }, "清除 API Key")}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded px-1.5 py-0.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:opacity-75"
                    >
                      <Text class="text-[11px] text-muted-foreground">清除</Text>
                    </View>
                  </If>
                  <View
                    testID="social-twitterapi-link"
                    onPress={() => void openUrl(TWITTERAPI_URL)}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class="flex-row items-center gap-1 rounded-md px-2 py-0.5 bg-sip-dot/10 hover:opacity-85 active:opacity-70"
                  >
                    <Text class="text-[11px] font-medium text-sip-accent">
                      获取 API Key
                    </Text>
                    <Ico icon={ExternalLink} size={10} class="text-sip-accent" />
                  </View>
                </View>
              </View>
              <Text class="text-[11.5px] text-muted-foreground">
                无需登录账号，稳定拉取最新推文与实时搜人；配置后自动优先使用。
              </Text>
              <View class="flex-row items-center gap-2">
                <Input
                  class={field}
                  masked
                  value={twitterApiKey()}
                  placeholder="粘贴 TwitterAPI.io Key"
                  onChange={(e) => twitterApiKey.set(e.value)}
                  onSubmit={() => void savePatch({ twitterApiKey: twitterApiKey() }, "TwitterAPI.io Key")}
                />
                <SipButton
                  size="xs"
                  label="保存"
                  loading={saving}
                  disabled={() => !twitterApiKey().trim()}
                  onPress={() => void savePatch({ twitterApiKey: twitterApiKey() }, "TwitterAPI.io Key")}
                />
              </View>
            </View>

            <If when={Boolean(testResults().x)}>
              <Text
                class={
                  testResults().x?.ok
                    ? "text-[11.5px] text-emerald-700 dark:text-emerald-400"
                    : "text-[11.5px] text-rose-600 dark:text-rose-400"
                }
              >
                {testResults().x?.text}
              </Text>
            </If>
          </View>

          {/* 2. Platform Connectors: Weibo / Jike / Bluesky */}
          <View class="pt-3 border-t border-border gap-3">
            {/* Weibo */}
            <View class="gap-1.5">
              <View class="flex-row items-center justify-between gap-3">
                <View class="flex-1 gap-0.5">
                  <View class="flex-row items-center gap-2">
                    <Text class="text-[12.5px] font-semibold text-[#28251F] dark:text-[#F0EDE6]">
                      微博直连
                    </Text>
                    <Text class="text-[11px] text-emerald-700 dark:text-emerald-400">
                      {cfg()?.weiboCookieConfigured ? `已登录 ${cfg()?.weiboCookieMask}` : "默认免登录可用"}
                    </Text>
                  </View>
                  <Text class="text-[11.5px] text-muted-foreground">
                    默认本机直连，遇限流时点右侧扫码登录即可。
                  </Text>
                </View>
                <View class="flex-row items-center gap-1.5">
                  <SipButton
                    testID="social-weibo-login-btn"
                    size="xs"
                    variant="secondary"
                    label={cfg()?.weiboCookieConfigured ? "重新登录" : "登录微博"}
                    onPress={() => loginPlatform.set("weibo")}
                  />
                  <If when={Boolean(cfg()?.weiboCookieConfigured)}>
                    <SipButton
                      size="xs"
                      variant="ghost"
                      label="退出"
                      loadingLabel="退出中…"
                      loading={() => loggingOut() === "weibo"}
                      onPress={() => void handleLogout("weibo")}
                    />
                  </If>
                  <SipButton
                    size="xs"
                    variant="secondary"
                    label="测试"
                    loadingLabel="测试中…"
                    loading={() => testingPlatform() === "weibo"}
                    onPress={() => void runTest("weibo")}
                  />
                </View>
              </View>
              <If when={Boolean(testResults().weibo)}>
                <Text
                  class={
                    testResults().weibo?.ok
                      ? "text-[11.5px] text-emerald-700 dark:text-emerald-400"
                      : "text-[11.5px] text-rose-600 dark:text-rose-400"
                  }
                >
                  {testResults().weibo?.text}
                </Text>
              </If>
            </View>

            {/* Jike */}
            <View class="gap-1.5 pt-2.5 border-t border-border">
              <View class="flex-row items-center justify-between gap-3">
                <View class="flex-1 gap-0.5">
                  <View class="flex-row items-center gap-2">
                    <Text class="text-[12.5px] font-semibold text-[#28251F] dark:text-[#F0EDE6]">
                      即刻直连
                    </Text>
                    <Text class="text-[11px] text-emerald-700 dark:text-emerald-400">
                      {cfg()?.jikeCookieConfigured ? `已登录 ${cfg()?.jikeCookieMask}` : "支持公开主页与扫码登录"}
                    </Text>
                  </View>
                  <Text class="text-[11.5px] text-muted-foreground">
                    可直接粘贴即刻用户主页链接订阅，登录后稳定性更高。
                  </Text>
                </View>
                <View class="flex-row items-center gap-1.5">
                  <SipButton
                    testID="social-jike-login-btn"
                    size="xs"
                    variant="secondary"
                    label={cfg()?.jikeCookieConfigured ? "重新登录" : "登录即刻"}
                    onPress={() => loginPlatform.set("jike")}
                  />
                  <If when={Boolean(cfg()?.jikeCookieConfigured)}>
                    <SipButton
                      size="xs"
                      variant="ghost"
                      label="退出"
                      loadingLabel="退出中…"
                      loading={() => loggingOut() === "jike"}
                      onPress={() => void handleLogout("jike")}
                    />
                  </If>
                  <SipButton
                    size="xs"
                    variant="secondary"
                    label="测试"
                    loadingLabel="测试中…"
                    loading={() => testingPlatform() === "jike"}
                    onPress={() => void runTest("jike")}
                  />
                </View>
              </View>
              <If when={Boolean(testResults().jike)}>
                <Text
                  class={
                    testResults().jike?.ok
                      ? "text-[11.5px] text-emerald-700 dark:text-emerald-400"
                      : "text-[11.5px] text-rose-600 dark:text-rose-400"
                  }
                >
                  {testResults().jike?.text}
                </Text>
              </If>
            </View>

            {/* Zhihu */}
            <View class="gap-1.5 pt-2.5 border-t border-border">
              <View class="flex-row items-center justify-between gap-3">
                <View class="flex-1 gap-0.5">
                  <View class="flex-row items-center gap-2">
                    <PlatformIcon platform="zhihu" size={14} variant="badge" />
                    <Text class="text-[12.5px] font-semibold text-[#28251F] dark:text-[#F0EDE6]">
                      知乎答主与专栏
                    </Text>
                    <Text class="text-[11px] text-emerald-700 dark:text-emerald-400">
                      {cfg()?.zhihuCookieConfigured ? `已登录 ${cfg()?.zhihuCookieMask}` : "扫码直连（推荐）"}
                    </Text>
                  </View>
                  <Text class="text-[11.5px] text-muted-foreground">
                    订阅知乎答主与专栏长文，支持应用内扫码获取本地只读凭证。
                  </Text>
                </View>
                <View class="flex-row items-center gap-1.5">
                  <SipButton
                    testID="social-zhihu-login-btn"
                    size="xs"
                    variant="secondary"
                    label={cfg()?.zhihuCookieConfigured ? "重新登录" : "登录知乎"}
                    onPress={() => loginPlatform.set("zhihu")}
                  />
                  <If when={Boolean(cfg()?.zhihuCookieConfigured)}>
                    <SipButton
                      size="xs"
                      variant="ghost"
                      label="退出"
                      loadingLabel="退出中…"
                      loading={() => loggingOut() === "zhihu"}
                      onPress={() => void handleLogout("zhihu")}
                    />
                  </If>
                  <SipButton
                    size="xs"
                    variant="secondary"
                    label="测试"
                    loadingLabel="测试中…"
                    loading={() => testingPlatform() === "zhihu"}
                    onPress={() => void runTest("zhihu")}
                  />
                </View>
              </View>
              <If when={Boolean(testResults().zhihu)}>
                <Text
                  class={
                    testResults().zhihu?.ok
                      ? "text-[11.5px] text-emerald-700 dark:text-emerald-400"
                      : "text-[11.5px] text-rose-600 dark:text-rose-400"
                  }
                >
                  {testResults().zhihu?.text}
                </Text>
              </If>
            </View>

            {/* Xiaohongshu In-App Scan Login */}
            <View class="gap-1.5 pt-2.5 border-t border-border">
              <View class="flex-row items-center justify-between gap-3">
                <View class="flex-1 gap-0.5">
                  <View class="flex-row items-center gap-2">
                    <PlatformIcon platform="xiaohongshu" size={14} variant="badge" />
                    <Text class="text-[12.5px] font-semibold text-[#28251F] dark:text-[#F0EDE6]">
                      小红书笔记直读
                    </Text>
                    <Text class="text-[11px] text-emerald-700 dark:text-emerald-400">
                      {cfg()?.xhsCookieConfigured ? `已登录 ${cfg()?.xhsCookieMask}` : "扫码直连（推荐）"}
                    </Text>
                  </View>
                  <Text class="text-[11.5px] text-muted-foreground">
                    粘贴小红书单篇笔记链接直接提取图文正文与视频，支持应用内扫码获取本地凭证。
                  </Text>
                </View>
                <View class="flex-row items-center gap-1.5">
                  <SipButton
                    testID="social-xhs-login-btn"
                    size="xs"
                    variant="secondary"
                    label={cfg()?.xhsCookieConfigured ? "重新登录" : "登录小红书"}
                    onPress={() => loginPlatform.set("xiaohongshu")}
                  />
                  <If when={Boolean(cfg()?.xhsCookieConfigured)}>
                    <SipButton
                      size="xs"
                      variant="ghost"
                      label="退出"
                      loadingLabel="退出中…"
                      loading={() => loggingOut() === "xiaohongshu"}
                      onPress={() => void handleLogout("xiaohongshu")}
                    />
                  </If>
                  <SipButton
                    size="xs"
                    variant="secondary"
                    label="测试"
                    loadingLabel="测试中…"
                    loading={() => testingPlatform() === "xiaohongshu"}
                    onPress={() => void runTest("xiaohongshu")}
                  />
                </View>
              </View>
              <If when={Boolean(testResults().xiaohongshu)}>
                <Text
                  class={
                    testResults().xiaohongshu?.ok
                      ? "text-[11.5px] text-emerald-700 dark:text-emerald-400"
                      : "text-[11.5px] text-rose-600 dark:text-rose-400"
                  }
                >
                  {testResults().xiaohongshu?.text}
                </Text>
              </If>
            </View>

            {/* Open Protocols Summary (Zero Config) */}
            <View class="gap-1.5 pt-2.5 border-t border-border">
              <View class="flex-row items-center justify-between gap-3">
                <View class="flex-1 gap-0.5">
                  <View class="flex-row items-center gap-2">
                    <Text class="text-[12.5px] font-semibold text-[#28251F] dark:text-[#F0EDE6]">
                      开放直连平台（免登录 · 零配置）
                    </Text>
                    <View class="rounded-md bg-sky-50 dark:bg-sky-950/40 px-1.5 py-0.5">
                      <Text class="text-[10.5px] font-medium text-sky-700 dark:text-sky-300">
                        即粘贴即用
                      </Text>
                    </View>
                  </View>
                  <Text class="text-[11.5px] text-muted-foreground">
                    Bluesky、Reddit、GitHub、Hacker News、Mastodon、Substack、V2EX 均免登录直连；小红书 / Threads / B 站走安全 RSSHub 或单篇剪藏。
                  </Text>
                </View>
                <SipButton
                  size="xs"
                  variant="secondary"
                  label="测 Bluesky"
                  loadingLabel="测试中…"
                  loading={() => testingPlatform() === "bluesky"}
                  onPress={() => void runTest("bluesky")}
                />
              </View>
              <If when={Boolean(testResults().bluesky)}>
                <Text
                  class={
                    testResults().bluesky?.ok
                      ? "text-[11.5px] text-emerald-700 dark:text-emerald-400"
                      : "text-[11.5px] text-rose-600 dark:text-rose-400"
                  }
                >
                  {testResults().bluesky?.text}
                </Text>
              </If>
            </View>
          </View>

          {/* 3. Collapsible Advanced Drawer (Manual Cookie + RSSHub) */}
          <View class="pt-2 border-t border-border gap-3">
            <View
              testID="social-advanced-toggle"
              onPress={() => advancedOpen.update((v) => !v)}
              role="button"
              style={{ cursor: "pointer" }}
              class="flex-row items-center justify-between py-1 active:opacity-75"
            >
              <View class="flex-row items-center gap-1.5">
                <Ico
                  icon={advancedOpen() ? ChevronDown : ChevronRight}
                  size={13}
                  class="text-muted-foreground"
                />
                <Text class="text-[12px] font-medium text-muted-foreground">
                  高级选项（手动粘贴 Cookie · RSSHub 实例）
                </Text>
              </View>
              <Text class="text-[11px] text-muted-foreground">
                {advancedOpen() ? "收起" : "展开"}
              </Text>
            </View>

            <If when={advancedOpen()}>
              <View class="gap-3.5 rounded-xl border border-border bg-sidebar p-3.5">
                {/* Manual X Cookie */}
                <View class="gap-1.5">
                  <Text class="text-[11.5px] font-medium text-muted-foreground">
                    手动粘贴 X 小号 Cookie（auth_token）
                  </Text>
                  <View class="flex-row items-center gap-2">
                    <Input
                      testID="social-x-auth-input"
                      class={field}
                      masked
                      value={xAuthToken()}
                      placeholder="auth_token 或完整 Cookie"
                      onChange={(e) => xAuthToken.set(e.value)}
                      onSubmit={() => {
                        const val = buildXCookiePayload();
                        if (val) void savePatch({ xCookie: val }, "X 小号 Cookie");
                      }}
                    />
                    <Input
                      testID="social-x-ct0-input"
                      class="w-32 h-8 px-2.5 rounded-lg border border-border bg-card text-[12px] text-foreground"
                      masked
                      value={xCt0()}
                      placeholder="ct0（可选）"
                      onChange={(e) => xCt0.set(e.value)}
                    />
                    <SipButton
                      testID="social-x-cookie-save"
                      size="xs"
                      label="保存"
                      loading={saving}
                      disabled={() => !xAuthToken().trim()}
                      onPress={() => {
                        const val = buildXCookiePayload();
                        if (val) void savePatch({ xCookie: val }, "X 小号 Cookie");
                      }}
                    />
                  </View>
                </View>

                {/* Manual Weibo Cookie */}
                <View class="gap-1.5 pt-2 border-t border-border">
                  <Text class="text-[11.5px] font-medium text-muted-foreground">
                    手动粘贴微博 Cookie（m.weibo.cn）
                  </Text>
                  <View class="flex-row items-center gap-2">
                    <Input
                      class={field}
                      masked
                      value={weiboCookie()}
                      placeholder="粘贴含 SUB=... 的 Cookie"
                      onChange={(e) => weiboCookie.set(e.value)}
                      onSubmit={() => void savePatch({ weiboCookie: weiboCookie() }, "微博 Cookie")}
                    />
                    <SipButton
                      size="xs"
                      label="保存"
                      loading={saving}
                      disabled={() => !weiboCookie().trim()}
                      onPress={() => void savePatch({ weiboCookie: weiboCookie() }, "微博 Cookie")}
                    />
                  </View>
                </View>

                {/* Manual Jike Cookie */}
                <View class="gap-1.5 pt-2 border-t border-border">
                  <Text class="text-[11.5px] font-medium text-muted-foreground">
                    手动粘贴即刻 Cookie（x-jike-access-token）
                  </Text>
                  <View class="flex-row items-center gap-2">
                    <Input
                      class={field}
                      masked
                      value={jikeCookie()}
                      placeholder="粘贴含 x-jike-access-token 的 Cookie"
                      onChange={(e) => jikeCookie.set(e.value)}
                      onSubmit={() => void savePatch({ jikeCookie: jikeCookie() }, "即刻 Cookie")}
                    />
                    <SipButton
                      size="xs"
                      label="保存"
                      loading={saving}
                      disabled={() => !jikeCookie().trim()}
                      onPress={() => void savePatch({ jikeCookie: jikeCookie() }, "即刻 Cookie")}
                    />
                  </View>
                </View>

                {/* Manual Zhihu Cookie */}
                <View class="gap-1.5 pt-2 border-t border-border">
                  <Text class="text-[11.5px] font-medium text-muted-foreground">
                    手动粘贴知乎 Cookie（z_c0）
                  </Text>
                  <View class="flex-row items-center gap-2">
                    <Input
                      class={field}
                      masked
                      value={zhihuCookie()}
                      placeholder="粘贴含 z_c0=... 的 Cookie"
                      onChange={(e) => zhihuCookie.set(e.value)}
                      onSubmit={() => void savePatch({ zhihuCookie: zhihuCookie() }, "知乎 Cookie")}
                    />
                    <SipButton
                      size="xs"
                      label="保存"
                      loading={saving}
                      disabled={() => !zhihuCookie().trim()}
                      onPress={() => void savePatch({ zhihuCookie: zhihuCookie() }, "知乎 Cookie")}
                    />
                  </View>
                </View>

                {/* Manual Xiaohongshu Cookie */}
                <View class="gap-1.5 pt-2 border-t border-border">
                  <Text class="text-[11.5px] font-medium text-muted-foreground">
                    手动粘贴小红书 Cookie（web_session; a1）
                  </Text>
                  <View class="flex-row items-center gap-2">
                    <Input
                      class={field}
                      masked
                      value={xhsCookie()}
                      placeholder="粘贴含 web_session=... 的 Cookie"
                      onChange={(e) => xhsCookie.set(e.value)}
                      onSubmit={() => void savePatch({ xhsCookie: xhsCookie() }, "小红书 Cookie")}
                    />
                    <SipButton
                      size="xs"
                      label="保存"
                      loading={saving}
                      disabled={() => !xhsCookie().trim()}
                      onPress={() => void savePatch({ xhsCookie: xhsCookie() }, "小红书 Cookie")}
                    />
                  </View>
                </View>

                {/* RSSHub Base URL & Presets */}
                <View class="gap-2 pt-2 border-t border-border">
                  <View class="flex-row items-center justify-between gap-2">
                    <Text class="text-[11.5px] font-medium text-muted-foreground">
                      RSSHub 实例地址（用于 rsshub:// 路由）
                    </Text>
                    <If when={Boolean(cfg()?.rsshubKeyConfigured)}>
                      <Text class="text-[11px] text-emerald-700 dark:text-emerald-400">
                        {`Key ${cfg()?.rsshubKeyMask}`}
                      </Text>
                    </If>
                  </View>
                  <View class="flex-row flex-wrap gap-1.5">
                    <Each
                      of={
                        cfg()?.presets ?? [
                          { label: "RSSHub 官方", url: "https://rsshub.app" },
                          { label: "RSSForever 镜像", url: "https://rsshub.rssforever.com" },
                          { label: "Zeabur 镜像", url: "https://rsshub-instance.zeabur.app" },
                          { label: "本地 Docker", url: "http://127.0.0.1:1200" },
                        ]
                      }
                    >
                      {(p) => (
                        <View
                          onPress={() => {
                            rsshubUrl.set(p().url);
                            void savePatch({ rsshubBaseUrl: p().url }, `RSSHub（${p().label}）`);
                          }}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            rsshubUrl().replace(/\/$/, "") === p().url
                              ? "rounded-md bg-sip-dot/10 px-2 py-1"
                              : "rounded-md border border-border bg-card hover:bg-accent px-2 py-1"
                          }
                        >
                          <Text
                            class={
                              rsshubUrl().replace(/\/$/, "") === p().url
                                ? "text-[11px] font-medium text-sip-accent"
                                : "text-[11px] text-muted-foreground"
                            }
                          >
                            {p().label}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                  <View class="flex-row items-center gap-2">
                    <Input
                      class={field}
                      value={rsshubUrl()}
                      placeholder="https://rsshub.app 或自建域名"
                      onChange={(e) => rsshubUrl.set(e.value)}
                      onSubmit={() => void savePatch({ rsshubBaseUrl: rsshubUrl() }, "RSSHub 地址")}
                    />
                    <Input
                      class="w-32 h-8 px-2.5 rounded-lg border border-border bg-card text-[12px] text-foreground"
                      masked
                      value={rsshubKey()}
                      placeholder="Access Key"
                      onChange={(e) => rsshubKey.set(e.value)}
                    />
                    <SipButton
                      size="xs"
                      label="保存"
                      loading={saving}
                      onPress={() =>
                        void savePatch(
                          {
                            rsshubBaseUrl: rsshubUrl(),
                            ...(rsshubKey().trim() ? { rsshubKey: rsshubKey() } : {}),
                          },
                          "RSSHub 配置"
                        )
                      }
                    />
                    <SipButton
                      size="xs"
                      variant="secondary"
                      label="测试"
                      loadingLabel="测试中…"
                      loading={() => testingPlatform() === "rsshub"}
                      onPress={() => void runTest("rsshub")}
                    />
                  </View>
                  <If when={Boolean(testResults().rsshub)}>
                    <Text
                      class={
                        testResults().rsshub?.ok
                          ? "text-[11.5px] text-emerald-700 dark:text-emerald-400"
                          : "text-[11.5px] text-rose-600 dark:text-rose-400"
                      }
                    >
                      {testResults().rsshub?.text}
                    </Text>
                  </If>
                </View>
              </View>
            </If>
          </View>
        </View>
      </If>

      {/* In-app One-Click Login Modal */}
      <SocialLoginDialog
        platform={loginPlatform}
        onClose={() => loginPlatform.set(null)}
        onSuccess={(nextCfg) => {
          const p = loginPlatform();
          cfg.set(nextCfg);
          if (p === "x" || p === "weibo" || p === "jike" || p === "zhihu") {
            void runTest(p);
          }
        }}
      />
    </View>
  );
}
