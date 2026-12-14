/**
 * [INPUT]: depends on nsh primitives, Dialog/Input from "nsh/base", sipApi, appStore, Icons
 * [OUTPUT]: exports SettingsModal unified configuration dialog for LLM providers, ASR engines, local models, proxy, and RSS origin
 * [POS]: Modal overlay inside SipShell managing Sip + SubCast settings and macOS Keychain API keys
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { effect, Scroll, signal, Text, View } from "nsh";
import { Dialog, Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  notify,
  reloadSettings,
  settingsOpen,
  unifiedSettings,
} from "../store/appStore";
import { Check, Cpu, Download, Globe, Ico, Settings, X } from "./Icons";

type SettingsTab = "ai" | "asr" | "general";

export function SettingsModal() {
  const tab = signal<SettingsTab>("ai");
  const selectedProvider = signal("deepseek");
  const apiKeyInput = signal("");
  const proxyInput = signal("");
  const rssOriginInput = signal("https://rss.qiaomu.ai");
  const saving = signal(false);

  effect(() => {
    if (settingsOpen()) {
      void reloadSettings().then(() => {
        const u = unifiedSettings();
        if (!u) return;
        rssOriginInput.set(u.sip.rssOrigin || "https://rss.qiaomu.ai");
        const sub = u.subcast as Record<string, unknown>;
        proxyInput.set(typeof sub.proxy === "string" ? sub.proxy : "");
        const activeP =
          typeof sub.activeProvider === "string" ? sub.activeProvider : "deepseek";
        selectedProvider.set(activeP);
      });
    }
  });

  async function saveAiProvider() {
    const u = unifiedSettings();
    if (!u || saving()) return;
    saving.set(true);
    try {
      const pid = selectedProvider();
      const nextSubcast = { ...u.subcast, activeProvider: pid };
      const payload: Parameters<typeof sipApi.saveSettings>[0] = {
        subcast: nextSubcast,
      };
      if (apiKeyInput().trim() !== "") {
        payload.apiKey = { provider: pid, key: apiKeyInput().trim() };
      }
      const saved = await sipApi.saveSettings(payload);
      unifiedSettings.set(saved);
      apiKeyInput.set("");
      notify("AI 模型密钥已保存到本地私密配置（免钥匙串弹窗）");
    } catch (e) {
      notify(`保存失败：${String(e)}`, "error");
    } finally {
      saving.set(false);
    }
  }

  async function saveGeneral() {
    const u = unifiedSettings();
    if (!u || saving()) return;
    saving.set(true);
    try {
      const saved = await sipApi.saveSettings({
        sip: { ...u.sip, rssOrigin: rssOriginInput().trim() || "https://rss.qiaomu.ai" },
        subcast: { ...u.subcast, proxy: proxyInput().trim() },
      });
      unifiedSettings.set(saved);
      notify("通用与网络设置已保存");
    } catch (e) {
      notify(`保存失败：${String(e)}`, "error");
    } finally {
      saving.set(false);
    }
  }

  async function triggerModelDownload(modelId: string) {
    try {
      await sipApi.downloadAsrModel(modelId);
      notify(`开始下载本机识别模型 ${modelId}，可在侧栏左下角查看进度`);
    } catch (e) {
      notify(`下载启动失败：${String(e)}`, "error");
    }
  }

  function TabItem(props: { id: SettingsTab; label: string }) {
    const active = () => tab() === props.id;
    return (
      <View
        onPress={() => tab.set(props.id)}
        role="button"
        class={
          active()
            ? "rounded-lg bg-[#2B1F17] dark:bg-stone-100 px-3 py-1.5"
            : "rounded-lg px-3 py-1.5 hover:bg-[#F3EFE8] dark:hover:bg-stone-800"
        }
      >
        <Text
          class={
            active()
              ? "text-[12px] font-medium text-[#FDFCFA] dark:text-stone-950"
              : "text-[12px] text-stone-600 dark:text-stone-400"
          }
        >
          {props.label}
        </Text>
      </View>
    );
  }

  return (
    <Dialog
      open={settingsOpen()}
      closeOnBackdropPress={false}
      onOpenChange={(e) => {
        if (!e.open) settingsOpen.set(false);
      }}
      backdropStyle={{ backgroundColor: "rgba(0, 0, 0, 0.40)" }}
      animation="fade"
      class="flex-1 items-center justify-center p-6 relative"
    >
      <View class="absolute inset-0" focusable={false} onPress={() => settingsOpen.set(false)} />
      <View
        onPress={() => {}}
        class="w-full bg-[#FDFCFA] dark:bg-stone-950 rounded-2xl border border-[#E7E5DF] dark:border-stone-800 overflow-hidden flex-col shadow-2xl"
        style={{ maxWidth: 740, height: 600 }}
      >
          {/* Header */}
          <View class="flex-row items-center justify-between px-5 py-3.5 border-b border-[#E7E5DF] dark:border-stone-800">
            <View class="flex-row items-center gap-2">
              <Ico icon={Settings} size={16} class="text-[#9A3412] dark:text-amber-400" />
              <Text class="text-[15px] font-semibold text-stone-900 dark:text-stone-50">
                Sip · 细品设置
              </Text>
            </View>
            <View
              onPress={() => settingsOpen.set(false)}
              role="button"
              class="p-1.5 rounded-lg hover:bg-[#F3EFE8] dark:hover:bg-stone-800"
            >
              <Ico icon={X} size={16} class="text-stone-500" />
            </View>
          </View>

          {/* Tabs */}
          <View class="flex-row items-center gap-1.5 px-5 py-2.5 bg-[#F7F6F3] dark:bg-stone-900/50 border-b border-[#E7E5DF] dark:border-stone-800">
            <TabItem id="ai" label="AI 模型与密钥" />
            <TabItem id="asr" label="本机与云端转写" />
            <TabItem id="general" label="代理与 RSS 服务" />
          </View>

          <Scroll class="flex-1" contentClass="p-5 gap-4">
            {/* Tab 1: AI Models */}
            <If when={tab() === "ai"}>
              <View class="gap-4">
                <Text class="text-[12px] text-stone-500">
                  测试阶段 API Key 保存在本机 0600 权限私密配置文件（免去每次编译重复触发 macOS 钥匙串授权弹窗），同时兼容环境变量自动读取，供文章问答、AI 导读与字幕精翻使用。
                </Text>

                <View class="flex-row flex-wrap gap-2">
                  <Each of={(unifiedSettings()?.providers ?? []).slice(0, 14)}>
                    {(p) => {
                      const active = () => selectedProvider() === p().id;
                      return (
                        <View
                          onPress={() => selectedProvider.set(p().id)}
                          role="button"
                          class={
                            active()
                              ? "flex-row items-center gap-1.5 rounded-lg border border-[#2B1F17] dark:border-stone-100 bg-[#2B1F17] dark:bg-stone-100 px-3 py-1.5"
                              : "flex-row items-center gap-1.5 rounded-lg border border-[#E7E5DF] dark:border-stone-800 px-3 py-1.5 hover:bg-[#F3EFE8] dark:hover:bg-stone-800/60"
                          }
                        >
                          <Text
                            class={
                              active()
                                ? "text-[12px] font-medium text-[#FDFCFA] dark:text-stone-950"
                                : "text-[12px] text-stone-800 dark:text-stone-200"
                            }
                          >
                            {p().name}
                          </Text>
                          <If when={p().hasKey}>
                            <Ico
                              icon={Check}
                              size={11}
                              class={active() ? "text-emerald-300" : "text-emerald-600"}
                            />
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                </View>

                <View class="gap-1.5">
                  <Text class="text-[12px] font-medium text-stone-700 dark:text-stone-300">
                    更新 {selectedProvider()} API Key（留空则保留现有密钥）
                  </Text>
                  <View class="rounded-xl border border-[#DDD9D0] dark:border-stone-700 bg-white dark:bg-stone-900 px-3 py-2">
                    <Input
                      value={apiKeyInput()}
                      masked
                      placeholder="sk-..."
                      onChange={(e) => apiKeyInput.set(e.value)}
                      class="text-[13px] text-stone-900 dark:text-stone-100"
                    />
                  </View>
                </View>

                <View class="flex-row justify-end">
                  <View
                    onPress={() => void saveAiProvider()}
                    role="button"
                    class="rounded-xl bg-[#2B1F17] dark:bg-stone-100 px-4 py-2"
                  >
                    <Text class="text-[13px] font-medium text-[#FDFCFA] dark:text-stone-950">
                      {saving() ? "保存中…" : "设为默认模型并保存"}
                    </Text>
                  </View>
                </View>
              </View>
            </If>

            {/* Tab 2: Local & Cloud ASR Models */}
            <If when={tab() === "asr"}>
              <View class="gap-3">
                <Text class="text-[13px] font-semibold text-stone-900 dark:text-stone-100">
                  本机离线识别模型（音频不出本机）
                </Text>
                <Each of={unifiedSettings()?.localModels ?? []}>
                  {(m) => (
                    <View class="flex-row items-center justify-between rounded-xl border border-[#E7E5DF] dark:border-stone-800 px-4 py-3 gap-3">
                      <View class="flex-1 gap-0.5">
                        <View class="flex-row items-center gap-2">
                          <Ico icon={Cpu} size={14} class="text-stone-600 dark:text-stone-400" />
                          <Text class="text-[13px] font-semibold text-stone-900 dark:text-stone-50">
                            {m().name}
                          </Text>
                          <Text class="text-[11px] text-stone-400">{m().sizeMb} MB</Text>
                        </View>
                        <Text class="text-[12px] text-stone-500">{m().note}</Text>
                      </View>
                      <If
                        when={m().installed}
                        else={
                          <View
                            onPress={() => void triggerModelDownload(m().id)}
                            role="button"
                            class="flex-row items-center gap-1 rounded-lg border border-[#DDD9D0] dark:border-stone-700 px-3 py-1.5 hover:bg-[#F3EFE8] dark:hover:bg-stone-800"
                          >
                            <Ico icon={Download} size={12} class="text-stone-800 dark:text-stone-200" />
                            <Text class="text-[12px] font-medium text-stone-800 dark:text-stone-200">
                              下载
                            </Text>
                          </View>
                        }
                      >
                        <View class="flex-row items-center gap-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-1">
                          <Ico icon={Check} size={12} class="text-emerald-700 dark:text-emerald-400" />
                          <Text class="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            已就绪
                          </Text>
                        </View>
                      </If>
                    </View>
                  )}
                </Each>
              </View>
            </If>

            {/* Tab 3: General & Network */}
            <If when={tab() === "general"}>
              <View class="gap-4">
                <View class="gap-1.5">
                  <View class="flex-row items-center gap-1.5">
                    <Ico icon={Globe} size={13} class="text-stone-500" />
                    <Text class="text-[12px] font-medium text-stone-700 dark:text-stone-300">
                      网络代理（用于 YouTube / 海外播客；留空则自动跟随系统代理）
                    </Text>
                  </View>
                  <View class="rounded-xl border border-[#DDD9D0] dark:border-stone-700 bg-white dark:bg-stone-900 px-3 py-2">
                    <Input
                      value={proxyInput()}
                      placeholder="例如 http://127.0.0.1:7890 或 socks5://127.0.0.1:7891"
                      onChange={(e) => proxyInput.set(e.value)}
                      class="text-[13px] text-stone-900 dark:text-stone-100"
                    />
                  </View>
                </View>

                <View class="gap-1.5">
                  <Text class="text-[12px] font-medium text-stone-700 dark:text-stone-300">
                    乔木 RSS 精选服务地址
                  </Text>
                  <View class="rounded-xl border border-[#DDD9D0] dark:border-stone-700 bg-white dark:bg-stone-900 px-3 py-2">
                    <Input
                      value={rssOriginInput()}
                      placeholder="https://rss.qiaomu.ai"
                      onChange={(e) => rssOriginInput.set(e.value)}
                      class="text-[13px] text-stone-900 dark:text-stone-100"
                    />
                  </View>
                </View>

                <View class="flex-row justify-end">
                  <View
                    onPress={() => void saveGeneral()}
                    role="button"
                    class="rounded-xl bg-[#2B1F17] dark:bg-stone-100 px-4 py-2"
                  >
                    <Text class="text-[13px] font-medium text-[#FDFCFA] dark:text-stone-950">
                      {saving() ? "保存中…" : "保存设置"}
                    </Text>
                  </View>
                </View>
              </View>
            </If>
          </Scroll>
        </View>
    </Dialog>
  );
}
