/**
 * [INPUT]: depends on nsh primitives (signal, Text, View), Input from "nsh/base", appStore (notify, sipSettings, updateSipTypography), sipApi, SocialConfigStatus, Icons, SipButton
 * [OUTPUT]: exports SocialAdvancedDrawer (manual platform cookies, RSSHub base URL/presets/key, and Hacker News dual-track engine)
 * [POS]: Extracted from SocialSettingsCard to keep both components concise and under 800 lines
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import { notify, sipSettings, updateSipTypography } from "../store/appStore";
import type { SocialConfigStatus } from "../types";
import { ChevronDown, ChevronRight, Ico } from "./Icons";
import { SipButton } from "./SipButton";

const field =
  "flex-1 h-8 px-2.5 rounded-lg border border-border bg-sidebar text-[12px] text-foreground";

export function SocialAdvancedDrawer(props: {
  cfg: () => SocialConfigStatus | null;
  saving: () => boolean;
  testingPlatform: () => string;
  testResults: () => Record<string, { ok: boolean; text: string }>;
  onSavePatch: (patch: Parameters<typeof sipApi.saveSocialConfig>[0], label: string) => Promise<void>;
  onRunTest: (platform: "rsshub" | "hn") => Promise<void>;
}) {
  const advancedOpen = signal(false);
  const rsshubUrl = signal(props.cfg()?.rsshubBaseUrl || sipSettings().rsshubBaseUrl || "https://rsshub.app");
  const rsshubKey = signal("");
  const hnOriginInput = signal(sipSettings().hnOrigin || "https://hn.qiaomu.ai");
  const hnModeInput = signal<"hybrid" | "local">(sipSettings().hnSourceMode || "hybrid");
  const hnSaving = signal(false);
  const hnSaved = signal(false);
  const weiboCookie = signal("");
  const jikeCookie = signal("");
  const zhihuCookie = signal("");
  const xhsCookie = signal("");
  const xAuthToken = signal("");
  const xCt0 = signal("");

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

  return (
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
            高级选项（手动粘贴 Cookie · RSSHub · Hacker News 引擎）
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
                  if (val) {
                    void props.onSavePatch({ xCookie: val }, "X 小号 Cookie").then(() => {
                      xAuthToken.set("");
                      xCt0.set("");
                    });
                  }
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
                loading={props.saving}
                disabled={() => !xAuthToken().trim()}
                onPress={() => {
                  const val = buildXCookiePayload();
                  if (val) {
                    void props.onSavePatch({ xCookie: val }, "X 小号 Cookie").then(() => {
                      xAuthToken.set("");
                      xCt0.set("");
                    });
                  }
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
                onSubmit={() =>
                  void props.onSavePatch({ weiboCookie: weiboCookie() }, "微博 Cookie").then(() => weiboCookie.set(""))
                }
              />
              <SipButton
                size="xs"
                label="保存"
                loading={props.saving}
                disabled={() => !weiboCookie().trim()}
                onPress={() =>
                  void props.onSavePatch({ weiboCookie: weiboCookie() }, "微博 Cookie").then(() => weiboCookie.set(""))
                }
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
                onSubmit={() =>
                  void props.onSavePatch({ jikeCookie: jikeCookie() }, "即刻 Cookie").then(() => jikeCookie.set(""))
                }
              />
              <SipButton
                size="xs"
                label="保存"
                loading={props.saving}
                disabled={() => !jikeCookie().trim()}
                onPress={() =>
                  void props.onSavePatch({ jikeCookie: jikeCookie() }, "即刻 Cookie").then(() => jikeCookie.set(""))
                }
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
                onSubmit={() =>
                  void props.onSavePatch({ zhihuCookie: zhihuCookie() }, "知乎 Cookie").then(() => zhihuCookie.set(""))
                }
              />
              <SipButton
                size="xs"
                label="保存"
                loading={props.saving}
                disabled={() => !zhihuCookie().trim()}
                onPress={() =>
                  void props.onSavePatch({ zhihuCookie: zhihuCookie() }, "知乎 Cookie").then(() => zhihuCookie.set(""))
                }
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
                onSubmit={() =>
                  void props.onSavePatch({ xhsCookie: xhsCookie() }, "小红书 Cookie").then(() => xhsCookie.set(""))
                }
              />
              <SipButton
                size="xs"
                label="保存"
                loading={props.saving}
                disabled={() => !xhsCookie().trim()}
                onPress={() =>
                  void props.onSavePatch({ xhsCookie: xhsCookie() }, "小红书 Cookie").then(() => xhsCookie.set(""))
                }
              />
            </View>
          </View>

          {/* RSSHub Base URL & Presets */}
          <View class="gap-2 pt-2 border-t border-border">
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-[11.5px] font-medium text-muted-foreground">
                RSSHub 实例地址（用于 rsshub:// 路由）
              </Text>
              <If when={Boolean(props.cfg()?.rsshubKeyConfigured)}>
                <Text class="text-[11px] text-emerald-700 dark:text-emerald-400">
                  {`Key ${props.cfg()?.rsshubKeyMask}`}
                </Text>
              </If>
            </View>
            <View class="flex-row flex-wrap gap-1.5">
              <Each
                of={
                  props.cfg()?.presets ?? [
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
                      void props.onSavePatch({ rsshubBaseUrl: p().url }, `RSSHub（${p().label}）`);
                    }}
                    role="button"
                    style={{ cursor: "pointer" }}
                    class={
                      rsshubUrl().replace(/\/$/, "") === p().url
                        ? "rounded-md border border-transparent bg-sip-dot/10 px-2 py-1"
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
                onSubmit={() => void props.onSavePatch({ rsshubBaseUrl: rsshubUrl() }, "RSSHub 地址")}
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
                loading={props.saving}
                onPress={() =>
                  void props
                    .onSavePatch(
                      {
                        rsshubBaseUrl: rsshubUrl(),
                        ...(rsshubKey().trim() ? { rsshubKey: rsshubKey() } : {}),
                      },
                      "RSSHub 配置"
                    )
                    .then(() => rsshubKey.set(""))
                }
              />
              <SipButton
                size="xs"
                variant="secondary"
                label="测试"
                loadingLabel="测试中…"
                loading={() => props.testingPlatform() === "rsshub"}
                onPress={() => void props.onRunTest("rsshub")}
              />
            </View>
            <If when={Boolean(props.testResults().rsshub)}>
              <Text
                class={
                  props.testResults().rsshub?.ok
                    ? "text-[11.5px] text-emerald-700 dark:text-emerald-400"
                    : "text-[11.5px] text-rose-600 dark:text-rose-400"
                }
              >
                {props.testResults().rsshub?.text}
              </Text>
            </If>
          </View>

          {/* Hacker News Dual-Track Engine */}
          <View class="gap-2 pt-2 border-t border-border">
            <View class="flex-row items-center justify-between gap-2 flex-wrap">
              <Text class="text-[11.5px] font-medium text-muted-foreground">
                Hacker News 双轨引擎
              </Text>
              <View class="flex-row items-center gap-1">
                <View
                  role="button"
                  style={{ cursor: "pointer" }}
                  onPress={() => {
                    hnModeInput.set("hybrid");
                    hnSaved.set(false);
                  }}
                  class={
                    hnModeInput() === "hybrid"
                      ? "rounded-md bg-card border border-border px-2 py-0.5"
                      : "rounded-md border border-transparent px-2 py-0.5 hover:bg-accent"
                  }
                >
                  <Text
                    class={
                      hnModeInput() === "hybrid"
                        ? "text-[11px] font-medium text-foreground"
                        : "text-[11px] text-muted-foreground"
                    }
                  >
                    云端加速 + 本机兜底（推荐）
                  </Text>
                </View>
                <View
                  role="button"
                  style={{ cursor: "pointer" }}
                  onPress={() => {
                    hnModeInput.set("local");
                    hnSaved.set(false);
                  }}
                  class={
                    hnModeInput() === "local"
                      ? "rounded-md bg-card border border-border px-2 py-0.5"
                      : "rounded-md border border-transparent px-2 py-0.5 hover:bg-accent"
                  }
                >
                  <Text
                    class={
                      hnModeInput() === "local"
                        ? "text-[11px] font-medium text-foreground"
                        : "text-[11px] text-muted-foreground"
                    }
                  >
                    仅本机直连
                  </Text>
                </View>
              </View>
            </View>
            <View class="flex-row items-center gap-2">
              <Input
                class={field}
                value={hnOriginInput()}
                placeholder="https://hn.qiaomu.ai"
                onChange={(e) => {
                  hnOriginInput.set(e.value);
                  hnSaved.set(false);
                }}
              />
              <SipButton
                size="xs"
                label="保存"
                loadingLabel="保存中…"
                loading={() => hnSaving()}
                done={() => hnSaved()}
                doneLabel="✓ 已保存"
                onPress={async () => {
                  if (hnSaving()) return;
                  hnSaving.set(true);
                  try {
                    await updateSipTypography({
                      hnOrigin: hnOriginInput().trim() || "https://hn.qiaomu.ai",
                      hnSourceMode: hnModeInput(),
                    });
                    hnSaved.set(true);
                    notify("已保存 Hacker News 引擎配置");
                  } finally {
                    hnSaving.set(false);
                  }
                }}
              />
              <SipButton
                size="xs"
                variant="secondary"
                label="测试 HN"
                loadingLabel="测试中…"
                loading={() => props.testingPlatform() === "hn"}
                onPress={() => void props.onRunTest("hn")}
              />
            </View>
            <If when={Boolean(props.testResults().hn)}>
              <Text
                class={
                  props.testResults().hn?.ok
                    ? "text-[11.5px] text-emerald-700 dark:text-emerald-400"
                    : "text-[11.5px] text-rose-600 dark:text-rose-400"
                }
              >
                {props.testResults().hn?.text}
              </Text>
            </If>
          </View>
        </View>
      </If>
    </View>
  );
}
