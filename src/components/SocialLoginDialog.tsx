/**
 * [INPUT]: depends on nsh primitives (cleanup, effect, signal, Text, View, WebView, WebViewRef), SipDialog, SipButton, sipApi, appStore (notify), Icons
 * [OUTPUT]: exports SocialLoginDialog in-app WKWebView login modal for X (sub-account), Weibo, and Jike with automatic native HttpOnly cookie capture
 * [POS]: Shared one-click social login modal invoked by SocialSettingsCard and PreviewDrawer
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cleanup, effect, signal, Text, View, WebView, type WebViewRef } from "nsh";
import { sipApi } from "../api/client";
import { notify } from "../store/appStore";
import type { SocialConfigStatus } from "../types";
import { MAC_SAFARI_UA } from "../utils/socialMeta";
import { RefreshCw } from "./Icons";
import { SipButton } from "./SipButton";
import { SipDialog } from "./SipDialog";

const LOGIN_URL: Record<"x" | "weibo" | "jike", string> = {
  x: "https://x.com/i/flow/login",
  weibo:
    "https://passport.weibo.com/sso/signin?entry=miniblog&source=miniblog&url=https%3A%2F%2Fweibo.com%2F",
  jike: "https://web.okjike.com",
};

export function SocialLoginDialog(props: {
  platform: () => "x" | "weibo" | "jike" | null;
  reason?: () => string | null;
  onClose: () => void;
  onSuccess: (config: SocialConfigStatus) => void;
}) {
  const checking = signal(false);
  const statusText = signal("等待登录完成，成功后将自动读取并关闭");
  const loadError = signal<string | null>(null);
  let webViewRef: WebViewRef | null = null;
  let capturedOnce = false;

  async function tryCapture(manual: boolean) {
    const p = props.platform();
    if (!p || capturedOnce || checking()) return;
    checking.set(true);
    if (manual) {
      statusText.set("正在读取登录凭证…");
    }
    try {
      const res = await sipApi.captureSocialCookie(p);
      if (res.captured) {
        capturedOnce = true;
        notify(
          p === "x"
            ? "已登录 X 小号，实时时间线已就绪"
            : p === "jike"
              ? "已登录即刻，动态直连已就绪"
              : "已登录微博，实时直连已就绪"
        );
        props.onSuccess(res.config);
        props.onClose();
        return;
      }
      if (manual) {
        statusText.set("尚未检测到登录状态，请先在上方完成登录后重试");
      }
    } catch (e) {
      if (manual) {
        statusText.set(`读取失败：${String(e)}`);
      }
    } finally {
      checking.set(false);
    }
  }

  effect(() => {
    const p = props.platform();
    capturedOnce = false;
    loadError.set(null);
    statusText.set(
      p === "x"
        ? "等待登录完成，成功后将自动读取并关闭（建议用账号密码登录小号）"
        : "等待登录完成，成功后将自动读取并关闭"
    );
    if (!p) return;
    const timer = setInterval(() => {
      void tryCapture(false);
    }, 1800);
    cleanup(() => clearInterval(timer));
  });

  return (
    <If when={props.platform()}>
      {(plat) => (
        <SipDialog
          open={true}
          testID="social-login-dialog"
          width={560}
          height={660}
          onClose={props.onClose}
          title={() =>
            plat() === "x"
              ? "登录 X（建议使用只读小号）"
              : plat() === "jike"
                ? "登录即刻账号"
                : "登录微博"
          }
          subtitle={() => {
            const custom = props.reason?.();
            if (custom) return custom;
            return plat() === "x"
              ? "凭证仅保存在本机，与浏览器主号隔离；登录成功后自动关闭。"
              : plat() === "jike"
                ? "使用即刻 App 扫码登录，凭证仅保存在本机，成功后自动读取关闭。"
                : "支持微博 App 扫码或密码登录，凭证仅保存在本机。";
          }}
          bodyClass="flex-1 flex-col overflow-hidden bg-white dark:bg-[#141311]"
          footerLeft={
            <View class="flex-row items-center gap-2">
              <SipButton
                size="xs"
                variant="secondary"
                icon={RefreshCw}
                label="刷新"
                onPress={() => {
                  loadError.set(null);
                  webViewRef?.reload();
                }}
              />
              <Text class="text-[11.5px] text-[#7A7670] dark:text-[#9E9A93] line-clamp-1">
                {statusText()}
              </Text>
            </View>
          }
          footerRight={
            <>
              <SipButton
                size="sm"
                variant="secondary"
                label="取消"
                onPress={props.onClose}
              />
              <SipButton
                testID="social-login-capture-btn"
                size="sm"
                variant="primary"
                label="我已登录，立即读取"
                loadingLabel="读取中…"
                loading={checking}
                onPress={() => void tryCapture(true)}
              />
            </>
          }
        >
          <If when={Boolean(loadError())}>
            <View class="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/30 border-b border-rose-200/70 dark:border-rose-800/50">
              <Text class="text-[12px] text-rose-700 dark:text-rose-300">
                {`页面加载受阻（${loadError()}），请检查网络或代理后点击左下角「刷新」。`}
              </Text>
            </View>
          </If>
          <View class="flex-1 w-full bg-white dark:bg-[#141311]">
            <WebView
              ref={(el) => {
                webViewRef = el;
              }}
              src={LOGIN_URL[plat()]}
              userAgent={MAC_SAFARI_UA}
              class="flex-1 w-full h-full"
              onLoad={() => {
                loadError.set(null);
                void tryCapture(false);
              }}
              onNavigationStateChange={() => {
                void tryCapture(false);
              }}
              onError={(e) => {
                loadError.set(e.message || "网络错误");
              }}
            />
          </View>
        </SipDialog>
      )}
    </If>
  );
}
