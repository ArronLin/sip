/**
 * [INPUT]: depends on nsh primitives (cleanup, effect, signal, Text, View, WebView, type WebViewRef), sipApi, appStore (notify), socialMeta (MAC_SAFARI_UA, isMacPlatform, isWindowsPlatform, isBenignWebViewError, formatLoginLoadError), Icons, SipSpinner, SipButton, SipDialog
 * [OUTPUT]: exports YouTubeLoginDialog (shared in-app WKWebView on macOS / popup-capable WebView2 native window on Windows Google/YouTube sign-in modal), openYouTubeLogin, youtubeSignedIn, and refreshYouTubeAuthStatus
 * [POS]: Shared YouTube authentication dialog mounted in SipShell and invoked by SettingsGeneralSection and MediaWorkspace when YouTube bot-check requires login
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cleanup, effect, signal, Text, View, WebView, type WebViewRef } from "nsh";
import { sipApi } from "../api/client";
import { notify } from "../store/appStore";
import {
  formatLoginLoadError,
  isBenignWebViewError,
  isMacPlatform,
  isWindowsPlatform,
  MAC_SAFARI_UA,
} from "../utils/socialMeta";
import { RefreshCw } from "./Icons";
import { SipSpinner } from "./SipArt";
import { SipButton } from "./SipButton";
import { SipDialog } from "./SipDialog";

const YT_SIGN_IN_URL =
  "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F";

export const youtubeSignedIn = signal<boolean | null>(null);

const loginOpen = signal(false);
let onSuccessCallback: (() => void | Promise<void>) | null = null;

export async function refreshYouTubeAuthStatus(): Promise<boolean> {
  try {
    const res = await sipApi.youtubeAuthStatus();
    youtubeSignedIn.set(Boolean(res.signedIn));
    return Boolean(res.signedIn);
  } catch {
    youtubeSignedIn.set(false);
    return false;
  }
}

export function openYouTubeLogin(onSuccess?: () => void | Promise<void>) {
  onSuccessCallback = onSuccess ?? null;
  loginOpen.set(true);
}

export function closeYouTubeLogin() {
  loginOpen.set(false);
  onSuccessCallback = null;
  if (isWindowsPlatform()) {
    void sipApi.closeNativeSocialLogin().catch(() => {});
  }
}

export function YouTubeLoginDialog() {
  const isMac = isMacPlatform();
  const isWindows = isWindowsPlatform();
  const checking = signal(false);
  const nativeWindowActive = signal(false);
  const statusText = signal("登录完成后会自动检测并关闭窗口");
  const loadError = signal<string | null>(null);
  const webViewUserAgent = isMac ? MAC_SAFARI_UA : undefined;
  let webViewRef: WebViewRef | null = null;
  let capturedOnce = false;

  async function launchNativeWindow() {
    loadError.set(null);
    try {
      const res = await sipApi.openNativeSocialLogin(YT_SIGN_IN_URL, "登录 YouTube / Google 账号");
      if (res.ok) {
        nativeWindowActive.set(true);
        statusText.set("已在独立窗口打开 YouTube 登录页，完成后自动检测并关闭");
        return;
      }
    } catch {
      // Fallback handled below
    }
    nativeWindowActive.set(false);
    loadError.set("未检测到可用的 WebView2 运行时");
  }

  async function checkLogin(manual: boolean) {
    if (!loginOpen() || capturedOnce || checking()) return;
    checking.set(true);
    if (manual) {
      statusText.set("正在检查 YouTube 登录状态…");
    }
    try {
      const res = await sipApi.youtubeAuthRefresh();
      if (res.signedIn) {
        capturedOnce = true;
        youtubeSignedIn.set(true);
        const cb = onSuccessCallback;
        closeYouTubeLogin();
        notify("已登录 YouTube，视频播放与转写将自动复用此会话");
        if (cb) void cb();
        return;
      }
      if (manual) {
        statusText.set("暂未检测到 YouTube 登录态，请先完成 Google 登录并进入 youtube.com");
      }
    } catch (e) {
      if (manual) {
        statusText.set(`检测失败：${String(e)}`);
      }
    } finally {
      checking.set(false);
    }
  }

  effect(() => {
    const open = loginOpen();
    if (!open) {
      capturedOnce = false;
      nativeWindowActive.set(false);
      loadError.set(null);
      statusText.set("登录完成后会自动检测并关闭窗口");
      return;
    }
    capturedOnce = false;
    loadError.set(null);
    statusText.set("登录完成后会自动检测并关闭窗口");
    if (isWindows) {
      void launchNativeWindow();
    }
    const timer = setInterval(() => {
      void checkLogin(false);
    }, 2000);
    cleanup(() => clearInterval(timer));
  });

  return (
    <If when={loginOpen()}>
      {() => (
        <SipDialog
          open={true}
          testID="youtube-login-dialog"
          width={560}
          height={680}
          onClose={closeYouTubeLogin}
          title="登录 YouTube"
          subtitle="登录态仅存本机，用于导入订阅并在触发验证时自动复用。"
          bodyClass="flex-1 flex-col overflow-hidden bg-white dark:bg-[#141311]"
          footerLeft={
            <View class="flex-row items-center gap-2">
              <SipButton
                size="xs"
                variant="secondary"
                icon={RefreshCw}
                label={isWindows ? "重新打开窗口" : "刷新"}
                onPress={() => {
                  loadError.set(null);
                  if (isWindows) {
                    void launchNativeWindow();
                  } else {
                    webViewRef?.reload();
                  }
                }}
              />
              <Text class="text-[11.5px] text-muted-foreground line-clamp-1">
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
                onPress={closeYouTubeLogin}
              />
              <SipButton
                testID="youtube-login-check-btn"
                size="sm"
                variant="primary"
                label="我已登录，立即检测"
                loadingLabel="检测中…"
                loading={checking}
                onPress={() => void checkLogin(true)}
              />
            </>
          }
        >
          <If when={Boolean(loadError())}>
            <View class="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/30 border-b border-rose-200/70 dark:border-rose-800/50">
              <Text class="text-[12px] text-rose-700 dark:text-rose-300">
                {formatLoginLoadError(loadError(), "YouTube")}
              </Text>
            </View>
          </If>
          <View class="flex-1 w-full bg-white dark:bg-[#141311]">
            <If
              when={!isWindows}
              else={
                <View class="flex-1 items-center justify-center px-10 gap-4">
                  <If when={nativeWindowActive()}>
                    <SipSpinner size={22} />
                  </If>
                  <Text class="text-[15px] font-semibold text-foreground text-center">
                    已在独立窗口打开 YouTube 登录页
                  </Text>
                  <Text class="text-[12.5px] text-muted-foreground text-center leading-relaxed">
                    独立窗口自动复用 Sip 生效代理，支持 Google 授权并共享 X / Reddit / TED 登录态。完成后 Sip 会自动检测并关闭窗口。
                  </Text>
                  <View class="flex-row items-center gap-2.5 pt-1">
                    <SipButton
                      size="sm"
                      variant="secondary"
                      label="重新唤起登录窗口"
                      onPress={() => void launchNativeWindow()}
                    />
                    <SipButton
                      size="sm"
                      variant="primary"
                      label="我已登录，立即检测"
                      loadingLabel="检测中…"
                      loading={checking}
                      onPress={() => void checkLogin(true)}
                    />
                  </View>
                </View>
              }
            >
              <WebView
                ref={(el) => {
                  webViewRef = el;
                }}
                src={YT_SIGN_IN_URL}
                userAgent={webViewUserAgent}
                class="flex-1 w-full h-full"
                onLoadStart={() => {
                  loadError.set(null);
                }}
                onLoad={() => {
                  loadError.set(null);
                  void checkLogin(false);
                }}
                onNavigationStateChange={() => {
                  void checkLogin(false);
                }}
                onError={(e) => {
                  if (isBenignWebViewError(e.message, e.code)) return;
                  loadError.set(e.message || "网络错误");
                }}
              />
            </If>
          </View>
        </SipDialog>
      )}
    </If>
  );
}
