/**
 * [INPUT]: depends on nsh primitives (signal, Text, View), Input from "nsh/base", sipApi, appStore (activeChannel, notify, selectChannel, sipSettings, updateSipTypography), SipButton, Icons
 * [OUTPUT]: exports SocialSettingsCard configuring the enable/disable switch, Weibo direct cookie, X TwitterAPI.io key, X sub-account Cookie with 4-layer safety guardrails & circuit breaker controls, RSSHub presets/key, and live connection tests
 * [POS]: Social subscription configuration panel mounted inside Settings › 订阅与分组
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { signal, Text, View } from "nsh";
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
import { Check, Ico } from "./Icons";
import { SipButton } from "./SipButton";

const field =
  "flex-1 h-8 px-2.5 rounded-lg border border-black/[0.08] dark:border-white/[0.1] bg-[#FAF9F7] dark:bg-[#141311] text-[12px] text-[#181715] dark:text-[#F5F2EB]";

export function SocialSettingsCard() {
  const cfg = signal<SocialConfigStatus | null>(null);
  const rsshubUrl = signal(sipSettings().rsshubBaseUrl || "https://rsshub.app");
  const rsshubKey = signal("");
  const weiboCookie = signal("");
  const twitterApiKey = signal("");
  const xAuthToken = signal("");
  const xCt0 = signal("");
  const saving = signal(false);
  const resettingCircuit = signal(false);
  const testingPlatform = signal<"" | "weibo" | "x" | "rsshub">("");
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
    notify(next ? "已启用「动态」订阅（X / 微博 / RSSHub）" : "已关闭「动态」菜单与入口");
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
    // User pasted full Cookie string containing auth_token=...
    if (raw.includes("=")) {
      if (ct0 && !raw.toLowerCase().includes("ct0=")) {
        return `${raw.replace(/;+\s*$/, "")}; ct0=${ct0}`;
      }
      return raw;
    }
    return ct0 ? `auth_token=${raw}; ct0=${ct0}` : raw;
  }

  async function handleResetCircuit() {
    if (resettingCircuit()) return;
    resettingCircuit.set(true);
    try {
      const next = await sipApi.resetSocialCircuit();
      cfg.set(next);
      notify("已重置 X 小号 Cookie 熔断状态");
    } catch (e) {
      notify(`重置失败：${String(e)}`, "error");
    } finally {
      resettingCircuit.set(false);
    }
  }

  async function runTest(platform: "weibo" | "x" | "rsshub") {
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
      class="rounded-2xl border border-[#E7E5DF] dark:border-[#262420] bg-white dark:bg-[#1A1917] p-5 gap-4"
    >
      {/* Master Feature Toggle */}
      <View class="flex-row items-center justify-between gap-3">
        <View class="flex-1 gap-0.5">
          <Text class="text-[14px] font-semibold text-[#181715] dark:text-[#F5F2EB]">
            动态订阅（X / 微博 / Bluesky / RSSHub）
          </Text>
          <Text class="text-[12px] text-[#7A7670] dark:text-[#9E9A93]">
            可随时开启或关闭侧栏「动态」菜单、探索发现人物搜索与社交路由。关闭后已收藏内容保留在收藏夹。
          </Text>
        </View>
        <View
          testID="social-master-toggle"
          onPress={() => void toggleEnabled()}
          role="button"
          style={{ cursor: "pointer" }}
          class={
            enabled()
              ? "flex-row items-center gap-1.5 rounded-lg bg-[#181715] dark:bg-[#F5F4F2] px-3 py-1.5 active:opacity-75"
              : "flex-row items-center gap-1.5 rounded-lg border border-[#E2DFD7] dark:border-[#2E2C28] bg-[#FAF9F7] dark:bg-[#141311] px-3 py-1.5 active:opacity-75"
          }
        >
          <If when={enabled()}>
            <Ico icon={Check} size={11} class="text-emerald-300 dark:text-emerald-700" />
          </If>
          <Text
            class={
              enabled()
                ? "text-[12px] font-medium text-white dark:text-[#181715]"
                : "text-[12px] text-[#5C5952] dark:text-[#C5C0B6]"
            }
          >
            {enabled() ? "已启用" : "已关闭"}
          </Text>
        </View>
      </View>

      <If when={enabled()}>
        <View class="gap-4 pt-2 border-t border-black/[0.06] dark:border-white/[0.07]">
          {/* 1. Weibo Local Direct Cookie */}
          <View class="gap-2">
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-[12.5px] font-semibold text-[#28251F] dark:text-[#F0EDE6]">
                微博免 RSSHub 本地直连（可选 Cookie）
              </Text>
              <If when={Boolean(cfg()?.weiboCookieConfigured)}>
                <Text class="text-[11px] text-emerald-700 dark:text-emerald-400">
                  {`已配置 ${cfg()?.weiboCookieMask}`}
                </Text>
              </If>
            </View>
            <Text class="text-[11.5px] text-[#8A867E]">
              优先用本机网络直拉 m.weibo.cn；如遇风控，粘贴浏览器 m.weibo.cn 的 Cookie（仅存本机 0600 文件）。
            </Text>
            <View class="flex-row items-center gap-2">
              <Input
                class={field}
                masked
                value={weiboCookie()}
                placeholder="粘贴 m.weibo.cn Cookie（含 SUB=...）"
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
              <SipButton
                size="xs"
                variant="secondary"
                label="测试直连"
                loadingLabel="测试中…"
                loading={() => testingPlatform() === "weibo"}
                onPress={() => void runTest("weibo")}
              />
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

          {/* 2. X (Twitter) Real-Time Sources: TwitterAPI.io & Sub-Account Cookie */}
          <View class="gap-3 pt-2 border-t border-black/[0.05] dark:border-white/[0.06]">
            <View class="gap-2">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[12.5px] font-semibold text-[#28251F] dark:text-[#F0EDE6]">
                  X (Twitter) 实时时间线 — 通道 A：TwitterAPI.io（零封号风险）
                </Text>
                <If when={Boolean(cfg()?.twitterApiConfigured)}>
                  <View class="flex-row items-center gap-2">
                    <Text class="text-[11px] text-emerald-700 dark:text-emerald-400">
                      {`API Key ${cfg()?.twitterApiMask}`}
                    </Text>
                    <View
                      onPress={() => void savePatch({ twitterApiKey: "" }, "清除 X API Key")}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded px-1.5 py-0.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:opacity-75"
                    >
                      <Text class="text-[11px] text-[#8A867E]">清除</Text>
                    </View>
                  </View>
                </If>
              </View>
              <Text class="text-[11.5px] text-[#8A867E]">
                优先使用 TwitterAPI.io Key（稳定、支持任意 X 人物搜索且无账号风控）；未配置时自动走下方 X 小号 Cookie 或免登录公开热门快照。
              </Text>
              <View class="flex-row items-center gap-2">
                <Input
                  class={field}
                  masked
                  value={twitterApiKey()}
                  placeholder="粘贴 TwitterAPI.io X-API-Key"
                  onChange={(e) => twitterApiKey.set(e.value)}
                  onSubmit={() => void savePatch({ twitterApiKey: twitterApiKey() }, "X API Key")}
                />
                <SipButton
                  size="xs"
                  label="保存"
                  loading={saving}
                  disabled={() => !twitterApiKey().trim()}
                  onPress={() => void savePatch({ twitterApiKey: twitterApiKey() }, "X API Key")}
                />
                <SipButton
                  size="xs"
                  variant="secondary"
                  label="测试 X"
                  loadingLabel="测试中…"
                  loading={() => testingPlatform() === "x"}
                  onPress={() => void runTest("x")}
                />
              </View>
            </View>

            {/* Sub-Account Cookie with 4-layer safety guardrails */}
            <View
              testID="social-x-cookie-box"
              class="rounded-xl border border-[#ECE8E0] dark:border-[#2B2925] bg-[#FAF9F6] dark:bg-[#141311] p-3.5 gap-2.5"
            >
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[12.5px] font-semibold text-[#28251F] dark:text-[#F0EDE6]">
                  通道 B：X 只读小号 Cookie 直连（免费 · 实时最新推文）
                </Text>
                <If when={Boolean(cfg()?.xCookieConfigured)}>
                  <View class="flex-row items-center gap-2">
                    <Text class="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      {`已配置 ${cfg()?.xCookieMask}`}
                    </Text>
                    <View
                      testID="social-x-cookie-clear"
                      onPress={() => void savePatch({ xCookie: "" }, "清除 X 小号 Cookie")}
                      role="button"
                      style={{ cursor: "pointer" }}
                      class="rounded px-1.5 py-0.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:opacity-75"
                    >
                      <Text class="text-[11px] text-[#8A867E]">清除</Text>
                    </View>
                  </View>
                </If>
              </View>

              <View class="rounded-lg bg-amber-50/85 dark:bg-amber-950/30 border border-amber-200/75 dark:border-amber-800/50 px-3 py-2">
                <Text class="text-[11.5px] leading-relaxed text-amber-900 dark:text-amber-200">
                  安全护栏：请务必使用只读小号 Cookie，切勿使用主力大号。本机已内置四道防风控保护（单账号 15 分钟冷却、串行慢速间隔 ≥2.2s、本地缓存 rest_id 减半请求、遇 429/401/403 自动熔断暂停 60 分钟），Cookie 仅存于本机 0600 密钥文件。
                </Text>
              </View>

              <If when={Boolean(cfg()?.xCircuitOpen)}>
                <View
                  testID="social-x-circuit-banner"
                  class="flex-row items-center justify-between gap-2 rounded-lg bg-rose-50/85 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-800/50 px-3 py-2"
                >
                  <Text class="flex-1 text-[11.5px] text-rose-800 dark:text-rose-200">
                    {`熔断保护生效中（剩余约 ${Math.max(1, Math.ceil((cfg()?.xCircuitRemainingSecs ?? 0) / 60))} 分钟）：${cfg()?.xCircuitReason || "触发风控限制"}`}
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

              <Text class="text-[11px] text-[#8A867E]">
                在浏览器登录 x.com 小号 → 开发者工具 Application → Cookies → 复制 auth_token（ct0 可选，留空时将自动获取），或直接粘贴整段 Cookie。
              </Text>

              <View class="flex-row items-center gap-2">
                <Input
                  testID="social-x-auth-input"
                  class={field}
                  masked
                  value={xAuthToken()}
                  placeholder="粘贴 auth_token 或完整 Cookie（auth_token=...; ct0=...）"
                  onChange={(e) => xAuthToken.set(e.value)}
                  onSubmit={() => {
                    const val = buildXCookiePayload();
                    if (val) void savePatch({ xCookie: val }, "X 小号 Cookie");
                  }}
                />
                <Input
                  testID="social-x-ct0-input"
                  class="w-36 h-8 px-2.5 rounded-lg border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#1A1917] text-[12px] text-[#181715] dark:text-[#F5F2EB]"
                  masked
                  value={xCt0()}
                  placeholder="ct0（可选）"
                  onChange={(e) => xCt0.set(e.value)}
                />
                <SipButton
                  testID="social-x-cookie-save"
                  size="xs"
                  label="保存小号"
                  loading={saving}
                  disabled={() => !xAuthToken().trim()}
                  onPress={() => {
                    const val = buildXCookiePayload();
                    if (val) void savePatch({ xCookie: val }, "X 小号 Cookie");
                  }}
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

          {/* 3. RSSHub Base URL & Presets */}
          <View class="gap-2 pt-2 border-t border-black/[0.05] dark:border-white/[0.06]">
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-[12.5px] font-semibold text-[#28251F] dark:text-[#F0EDE6]">
                RSSHub 实例地址（用于 rsshub:// 路由与兜底）
              </Text>
              <If when={Boolean(cfg()?.rsshubKeyConfigured)}>
                <Text class="text-[11px] text-emerald-700 dark:text-emerald-400">
                  {`Access Key ${cfg()?.rsshubKeyMask}`}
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
                      void savePatch({ rsshubBaseUrl: p().url }, `RSSHub 实例（${p().label}）`);
                    }}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      rsshubUrl().replace(/\/$/, "") === p().url
                        ? "rounded-md bg-[#FFF3E6] dark:bg-[#322315] px-2 py-1"
                        : "rounded-md border border-[#E6E4DF] dark:border-[#2E2C28] bg-[#FAF9F7] dark:bg-[#141311] hover:bg-[#EFECE6] px-2 py-1"
                    }
                  >
                    <Text
                      class={
                        rsshubUrl().replace(/\/$/, "") === p().url
                          ? "text-[11px] font-medium text-[#AF490C] dark:text-[#FFA45C]"
                          : "text-[11px] text-[#5C5952] dark:text-[#B5B0A6]"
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
                class={field}
                masked
                value={rsshubKey()}
                placeholder="可选 Access Key"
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
  );
}
