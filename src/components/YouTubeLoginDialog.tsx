/**
 * [INPUT]: depends on nsh primitives (cleanup, effect, signal, Text, View, WebView, type WebViewRef), sipApi, appStore (notify), MAC_SAFARI_UA, Icons, SipButton, SipDialog
 * [OUTPUT]: exports YouTubeLoginDialog (shared in-app WKWebView Google/YouTube sign-in modal), openYouTubeLogin, youtubeSignedIn, and refreshYouTubeAuthStatus
 * [POS]: Shared YouTube authentication dialog mounted in SipShell and invoked by SettingsGeneralSection and MediaWorkspace when YouTube bot-check requires login
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { cleanup, effect, signal, Text, View, WebView, type WebViewRef } from "nsh";
import { sipApi } from "../api/client";
import { notify } from "../store/appStore";
import { MAC_SAFARI_UA } from "../utils/socialMeta";
import { RefreshCw } from "./Icons";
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
}

export function YouTubeLoginDialog() {
  const checking = signal(false);
  const statusText = signal("登录完成后会自动检测并关闭窗口");
  const loadError = signal<string | null>(null);
  let webViewRef: WebViewRef | null = null;
  let capturedOnce = false;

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
      loadError.set(null);
      statusText.set("登录完成后会自动检测并关闭窗口");
      return;
    }
    capturedOnce = false;
    loadError.set(null);
    statusText.set("登录完成后会自动检测并关闭窗口");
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
          subtitle="登录态仅保存在本机 WebKit 沙盒内，仅在代理节点触发 YouTube 机器人验证时自动提供给播放与转写引擎。"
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
                {`页面加载受阻（${loadError()}），请检查网络或代理后点击左下角「刷新」。`}
              </Text>
            </View>
          </If>
          <View class="flex-1 w-full bg-white dark:bg-[#141311]">
            <WebView
              ref={(el) => {
                webViewRef = el;
              }}
              src={YT_SIGN_IN_URL}
              userAgent={MAC_SAFARI_UA}
              class="flex-1 w-full h-full"
              onLoad={() => {
                loadError.set(null);
                void checkLogin(false);
              }}
              onNavigationStateChange={() => {
                void checkLogin(false);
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
