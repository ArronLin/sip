/**
 * [INPUT]: depends on nsh primitives (openUrl, signal, Text, View), Input from "nsh/base", sipApi, appStore (activeChannel, notify, selectChannel, sipSettings, updateSipTypography), SipButton, SocialLoginDialog, JikeFollowsDialog, Icons
 * [OUTPUT]: exports SocialSettingsCard with streamlined X one-click sub-account login first, TwitterAPI.io BYOK with referral link, Weibo/Jike/Zhihu/XHS one-click login, Jike follows batch import trigger, collapsible advanced Cookie/RSSHub/Hacker News dual-track engine drawer, and live connection tests
 * [POS]: Social subscription configuration panel mounted inside Settings › 订阅与分组
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { openUrl, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  notify,
  sipSettings,
  updateSipTypography,
} from "../store/appStore";
import type { SocialConfigStatus } from "../types";
import { Check, ExternalLink, Ico } from "./Icons";
import { SipButton } from "./SipButton";
import { SocialLoginDialog } from "./SocialLoginDialog";
import { JikeFollowsDialog } from "./JikeFollowsDialog";
import { PlatformIcon } from "./PlatformIcon";
import { SocialAdvancedDrawer } from "./SocialAdvancedDrawer";

const TWITTERAPI_URL = "https://twitterapi.io/?ref=c4uusqqn";

const field =
  "flex-1 h-8 px-2.5 rounded-lg border border-border bg-sidebar text-[12px] text-foreground";

export function SocialSettingsCard() {
  const cfg = signal<SocialConfigStatus | null>(null);
  const twitterApiKey = signal("");
  const loginPlatform = signal<"x" | "weibo" | "jike" | "zhihu" | "xiaohongshu" | null>(null);
  const jikeFollowsOpen = signal(false);
  const saving = signal(false);
  const loggingOut = signal<"" | "x" | "weibo" | "jike" | "zhihu" | "xiaohongshu">("");
  const resettingCircuit = signal(false);
  const testingPlatform = signal<"" | "weibo" | "x" | "jike" | "zhihu" | "xiaohongshu" | "bluesky" | "reddit" | "github" | "hn" | "v2ex" | "rsshub">("");
  const testResults = signal<Record<string, { ok: boolean; text: string }>>({});

  async function loadConfig() {
    try {
      const data = await sipApi.getSocialConfig();
      cfg.set(data);
    } catch {
      // keep defaults
    }
  }
  void loadConfig();

  const socialVisible = () => sipSettings().showSocial !== false;

  async function savePatch(patch: Parameters<typeof sipApi.saveSocialConfig>[0], label: string) {
    if (saving()) return;
    saving.set(true);
    try {
      const next = await sipApi.saveSocialConfig(patch);
      cfg.set(next);
      if (patch.rsshubBaseUrl) {
        await updateSipTypography({ rsshubBaseUrl: next.rsshubBaseUrl });
      }
      if (patch.twitterApiKey !== undefined) twitterApiKey.set("");
      notify(`已保存${label}`);
    } catch (e) {
      notify(`保存失败：${String(e)}`, "error");
    } finally {
      saving.set(false);
    }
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
      {/* Header */}
      <View class="gap-0.5">
        <Text class="text-[14px] font-semibold text-foreground">
          社交平台连接护照（X / 知乎 / 即刻 / 微博 / 小红书）
        </Text>
        <Text class="text-[12px] text-muted-foreground">
          在应用内一键登录或配置 API，凭证仅保存在本机，用于实时拉取博主动态与批量导入关注。
        </Text>
      </View>

      <If when={!socialVisible()}>
        <View class="flex-row items-center justify-between gap-3 rounded-xl border border-amber-200/80 dark:border-amber-800/50 bg-amber-50/70 dark:bg-amber-950/30 px-3.5 py-2.5">
          <Text class="flex-1 text-[12px] text-amber-900 dark:text-amber-200">
            当前侧栏已隐藏「动态」入口（可在「外观与界面 → 侧栏功能模块」开启）。
          </Text>
          <SipButton
            size="xs"
            variant="secondary"
            label="立即显示"
            onPress={() => {
              void updateSipTypography({ showSocial: true });
              notify("已在侧栏开启「动态」入口");
            }}
          />
        </View>
      </If>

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
                    支持用户主页与圈子链接，登录后可全站搜即友/圈子并一键导入关注列表。
                  </Text>
                </View>
                <View class="flex-row items-center gap-1.5">
                  <If when={Boolean(cfg()?.jikeCookieConfigured)}>
                    <SipButton
                      testID="social-jike-import-btn"
                      size="xs"
                      variant="secondary"
                      label="导入关注"
                      onPress={() => jikeFollowsOpen.set(true)}
                    />
                  </If>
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
                    Bluesky、GitHub、Hacker News、Mastodon、Substack、V2EX 均免登录直连；Reddit（官方已停用公开 RSS）/ 小红书主页 / Threads / B 站需配置自建 RSSHub，单篇链接可直接粘贴精读。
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
          <SocialAdvancedDrawer
            cfg={() => cfg()}
            saving={() => saving()}
            testingPlatform={() => testingPlatform()}
            testResults={() => testResults()}
            onSavePatch={savePatch}
            onRunTest={runTest}
          />
        </View>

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

      <JikeFollowsDialog
        open={jikeFollowsOpen}
        onClose={() => jikeFollowsOpen.set(false)}
      />
    </View>
  );
}
