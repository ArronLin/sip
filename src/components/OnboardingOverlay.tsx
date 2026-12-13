/**
 * [INPUT]: appStore 提供本机 AI 和转写模型状态。Dialog 隔离输入。
 * [OUTPUT]: OnboardingOverlay 提供手动打开的使用指南。
 * [POS]: 设置的关于页打开。仅在用户点击下载时请求模型。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { Text, View } from "nsh";
import { Dialog } from "nsh/base";
import {
  agentsScanning, downloadGuideModel, hasAiReady, onboardingOpen,
  openSettingsPage, unifiedSettings,
} from "../store/appStore";
import { SipButton } from "./SipButton";
import { SipBrewLogo } from "./SipArt";

const title = "text-[14px] font-semibold text-[#211E19] dark:text-[#F5F3ED]";
const hint = "text-[13px] leading-5 text-[#6B665F] dark:text-[#BEB9B0]";

export function OnboardingOverlay() {
  const close = () => onboardingOpen.set(false);
  const modelInstalled = () => unifiedSettings()?.localModels?.some(
    model => model.id === "qwen3-asr" && model.installed
  );
  const ready = () => modelInstalled() && unifiedSettings()?.crispasrInstalled;
  return (
    <If when={onboardingOpen()}>
      <Dialog open={true} onOpenChange={e => { if (!e.open) close(); }}
        animation="fade" backdropStyle={{ backgroundColor: "rgba(22,19,16,0.36)" }}
        class="flex-1 items-center justify-center p-6">
        <View testID="onboarding-overlay" style={{ width: 486, maxWidth: "100%" }}
          class="rounded-2xl bg-white dark:bg-[#1C1B18] shadow-xl p-6 gap-5">
          <View class="flex-row items-center gap-2.5">
            <SipBrewLogo size={28}/>
            <Text class="text-[17px] font-semibold text-[#211E19] dark:text-[#F5F3ED]">使用指南</Text>
          </View>
          <View class="gap-1.5">
            <Text class={title}>从哪里开始读</Text>
            <Text class={hint}>在「今日精选」读文章，去「探索发现」订阅播客或添加本地文件夹。把电子书拖到「电子书架」就能阅读。</Text>
          </View>
          <View class="gap-1.5">
            <Text class={title}>摘录和查词</Text>
            <Text class={hint}>选中文章、书页或字幕中的文字，可以查词、翻译或制作金句海报。按 ⌘ K 快速搜索。</Text>
          </View>
          <View class="flex-row items-center gap-4">
            <View class="flex-1 gap-1.5">
              <Text class={title}>AI 伴读</Text>
              <Text class={hint}>{hasAiReady() ? "打开文章或节目，向 AI 提问。" :
                agentsScanning() ? "正在检查可用的 AI 服务…" : "连接 AI 后可以提问、精读和生成导读。"}</Text>
            </View>
            <SipButton label="AI 设置" size="sm" onPress={() => { close(); openSettingsPage("ai"); }}/>
          </View>
          <View class="flex-row items-center gap-4">
            <View class="flex-1 gap-1.5">
              <Text class={title}>离线转写</Text>
              <Text class={hint}>{ready() ? "可以在本机为视频和播客生成字幕。" :
                modelInstalled() ? "还需下载约 20 MB 的识别引擎。" : "下载约 960 MB 的模型，即可在本机生成字幕。"}</Text>
            </View>
            <If when={!ready()}>
              <SipButton label={modelInstalled() ? "下载引擎" : "下载模型"} size="sm"
                onPress={() => void downloadGuideModel()}/>
            </If>
          </View>
          <View class="flex-row justify-end">
            <SipButton testID="onboarding-skip-btn" label="完成" variant="primary" onPress={close}/>
          </View>
        </View>
      </Dialog>
    </If>
  );
}
