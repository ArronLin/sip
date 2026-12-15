/**
 * [INPUT]: depends on nsh primitives (computed, effect, Image, ScrollView, signal, Text, View), nsh/base (Input), sipApi, appStore (notify, personalFeeds, socialLoginPrompt, subscribeSmart), SipDialog, SipButton, SipSpinner, and Icons
 * [OUTPUT]: exports JikeFollowsDialog modal for browsing and batch-importing a logged-in Jike user's followed creators and subscribed topics
 * [POS]: Shared Jike import modal invoked from DiscoverView and SocialSettingsCard
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, effect, Image, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { sipApi } from "../api/client";
import {
  notify,
  personalFeeds,
  socialLoginPrompt,
  subscribeSmart,
} from "../store/appStore";
import type { JikeFollowingResult, SocialSearchPerson } from "../types";
import { normDiscoverUrl } from "../utils/discoverSearch";
import { Check, Eye, Ico, RefreshCw, Search } from "./Icons";
import { SipSpinner } from "./SipArt";
import { SipButton } from "./SipButton";
import { SipDialog } from "./SipDialog";

export function JikeFollowsDialog(props: {
  open: () => boolean;
  onClose: () => void;
  onPreview?: (person: SocialSearchPerson) => void;
  onImported?: () => void;
}) {
  const activeTab = signal<"users" | "topics">("users");
  const filterQuery = signal("");
  const loading = signal(false);
  let loadInFlight = false;
  let wasOpen = false;
  const errorText = signal("");
  const payload = signal<JikeFollowingResult | null>(null);
  const selectedUrls = signal<Set<string>>(new Set());
  const importing = signal(false);
  const importDone = signal(0);
  const importTotal = signal(0);

  const subscribedSet = computed(() => {
    const s = new Set<string>();
    for (const f of personalFeeds()) {
      s.add(normDiscoverUrl(f.url));
    }
    return s;
  });

  function isItemSubscribed(item: SocialSearchPerson): boolean {
    return item.subscribed || subscribedSet().has(normDiscoverUrl(item.inputUrl));
  }

  async function load(refresh = false) {
    if (loadInFlight) return;
    loadInFlight = true;
    loading.set(true);
    errorText.set("");
    try {
      const res = await sipApi.getJikeFollowing({ refresh });
      payload.set(res);
      if (refresh) {
        selectedUrls.set(new Set());
      }
    } catch (e) {
      errorText.set(`读取即刻关注列表失败：${String(e)}`);
    } finally {
      loadInFlight = false;
      loading.set(false);
    }
  }

  effect(() => {
    const isOpen = props.open();
    if (isOpen && !wasOpen) {
      wasOpen = true;
      filterQuery.set("");
      selectedUrls.set(new Set());
      void load(false);
    } else if (!isOpen) {
      wasOpen = false;
    }
  });

  const currentRawList = computed<SocialSearchPerson[]>(() => {
    const p = payload();
    if (!p) return [];
    return activeTab() === "users" ? p.users : p.topics;
  });

  const filteredList = computed<SocialSearchPerson[]>(() => {
    const list = currentRawList();
    const q = filterQuery().trim().toLowerCase();
    if (!q) return list;
    const terms = q.split(/\s+/).filter(Boolean);
    return list.filter((item) => {
      const hay = `${item.name} ${item.handle} ${item.bio} ${item.category}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  });

  const unsubscribedInView = computed(() =>
    filteredList().filter((it) => !isItemSubscribed(it))
  );

  const selectedCount = computed(() => selectedUrls().size);

  const allViewSelected = computed(() => {
    const candidates = unsubscribedInView();
    if (candidates.length === 0) return false;
    const sel = selectedUrls();
    return candidates.every((c) => sel.has(c.inputUrl));
  });

  function toggleOne(item: SocialSearchPerson) {
    if (importing() || isItemSubscribed(item)) return;
    const next = new Set(selectedUrls());
    if (next.has(item.inputUrl)) {
      next.delete(item.inputUrl);
    } else {
      next.add(item.inputUrl);
    }
    selectedUrls.set(next);
  }

  function toggleSelectAllView() {
    if (importing()) return;
    const candidates = unsubscribedInView();
    const next = new Set(selectedUrls());
    if (allViewSelected()) {
      for (const c of candidates) next.delete(c.inputUrl);
    } else {
      for (const c of candidates) next.add(c.inputUrl);
    }
    selectedUrls.set(next);
  }

  async function handleImportSelected() {
    if (importing()) return;
    const allItems = [...(payload()?.users ?? []), ...(payload()?.topics ?? [])];
    const sel = selectedUrls();
    const targets = allItems.filter((it) => sel.has(it.inputUrl) && !isItemSubscribed(it));
    if (targets.length === 0) return;

    importing.set(true);
    importDone.set(0);
    importTotal.set(targets.length);
    let okCount = 0;
    let failCount = 0;
    const importedUrls = new Set<string>();

    try {
      for (let i = 0; i < targets.length; i++) {
        const item = targets[i];
        try {
          await subscribeSmart(item.inputUrl, "social", undefined, false);
          okCount += 1;
          importedUrls.add(item.inputUrl);
        } catch {
          failCount += 1;
        } finally {
          importDone.set(i + 1);
        }
      }

      if (importedUrls.size > 0) {
        const markSub = (arr: SocialSearchPerson[]) =>
          arr.map((it) => (importedUrls.has(it.inputUrl) ? { ...it, subscribed: true } : it));
        const cur = payload();
        if (cur) {
          payload.set({
            ...cur,
            users: markSub(cur.users),
            topics: markSub(cur.topics),
          });
        }
        const nextSel = new Set(selectedUrls());
        for (const u of importedUrls) nextSel.delete(u);
        selectedUrls.set(nextSel);
        props.onImported?.();
      }

      if (failCount === 0) {
        notify(`已导入 ${okCount} 个即刻订阅`);
      } else {
        notify(`已导入 ${okCount} 个，${failCount} 个失败`, okCount > 0 ? "info" : "error");
      }
    } finally {
      importing.set(false);
    }
  }

  function openJikeLogin() {
    socialLoginPrompt.set({
      platform: "jike",
      reason: "扫码登录即刻后，即可读取并批量导入你关注的即友与圈子",
      onSuccess: () => {
        void load(true);
      },
    });
  }

  return (
    <If when={props.open()}>
      <SipDialog
        open={true}
        testID="jike-follows-dialog"
        width={720}
        height={600}
        onClose={() => {
          if (!importing()) props.onClose();
        }}
        title="导入即刻关注与圈子"
        subtitle={() => {
          const p = payload();
          if (p?.loggedIn) {
            return `账号：${p.accountName || "已登录即友"} · 勾选后批量加入动态订阅`;
          }
          return "扫码登录后可同步你关注的即友与加入的圈子";
        }}
        bodyClass="flex-1 flex-col overflow-hidden bg-background"
        footerLeft={
          <View class="flex-row items-center gap-2.5">
            <If when={Boolean(payload()?.loggedIn) && unsubscribedInView().length > 0}>
              <SipButton
                testID="jike-follows-select-all"
                size="xs"
                variant="secondary"
                disabled={() => importing()}
                label={() => (allViewSelected() ? "取消全选当前" : "全选当前未订阅")}
                onPress={toggleSelectAllView}
              />
            </If>
            <Text class="text-[12px] text-muted-foreground">
              {importing() && importTotal() > 0
                ? `正在导入 ${importDone()}/${importTotal()}…`
                : selectedCount() > 0
                  ? `已选 ${selectedCount()} 项`
                  : payload()?.loggedIn
                    ? "勾选你想订阅的即友或圈子"
                    : ""}
            </Text>
          </View>
        }
        footerRight={
          <>
            <SipButton
              size="sm"
              variant="secondary"
              disabled={() => importing()}
              label="关闭"
              onPress={props.onClose}
            />
            <If when={Boolean(payload()?.loggedIn)}>
              <SipButton
                testID="jike-follows-import-submit"
                size="sm"
                variant="primary"
                loading={() => importing()}
                loadingLabel="导入中…"
                disabled={() => selectedCount() === 0 || importing()}
                label={() =>
                  selectedCount() > 0 ? `导入所选 (${selectedCount()})` : "导入所选"
                }
                onPress={() => void handleImportSelected()}
              />
            </If>
          </>
        }
      >
        <View class="px-5 py-3 border-b border-border bg-card flex-row flex-wrap items-center justify-between gap-2.5">
          <View class="flex-row items-center gap-1.5">
            <View
              testID="jike-follows-tab-users"
              onPress={() => activeTab.set("users")}
              role="button"
              style={{ cursor: "pointer" }}
              class={
                activeTab() === "users"
                  ? "rounded-full bg-primary px-3 py-1 items-center justify-center"
                  : "rounded-full border border-border bg-card hover:bg-accent px-3 py-1 items-center justify-center"
              }
            >
              <Text
                class={
                  activeTab() === "users"
                    ? "text-[12px] font-medium text-primary-foreground"
                    : "text-[12px] text-muted-foreground"
                }
              >
                {`关注的即友 (${payload()?.totalUsers ?? 0})`}
              </Text>
            </View>
            <View
              testID="jike-follows-tab-topics"
              onPress={() => activeTab.set("topics")}
              role="button"
              style={{ cursor: "pointer" }}
              class={
                activeTab() === "topics"
                  ? "rounded-full bg-primary px-3 py-1 items-center justify-center"
                  : "rounded-full border border-border bg-card hover:bg-accent px-3 py-1 items-center justify-center"
              }
            >
              <Text
                class={
                  activeTab() === "topics"
                    ? "text-[12px] font-medium text-primary-foreground"
                    : "text-[12px] text-muted-foreground"
                }
              >
                {`加入的圈子 (${payload()?.totalTopics ?? 0})`}
              </Text>
            </View>
          </View>

          <View class="flex-row items-center gap-2">
            <View
              style={{ width: 210 }}
              class="flex-row items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1"
            >
              <Ico icon={Search} size={13} class="text-muted-foreground" />
              <View class="flex-1">
                <Input
                  testID="jike-follows-filter-input"
                  value={filterQuery()}
                  placeholder="筛选昵称 / 圈子名…"
                  onChange={(e) => filterQuery.set(e.value)}
                  class="text-[12px] text-foreground"
                />
              </View>
            </View>
            <SipButton
              testID="jike-follows-refresh-btn"
              size="xs"
              variant="secondary"
              icon={RefreshCw}
              loading={loading}
              loadingLabel="刷新中…"
              label="刷新"
              onPress={() => void load(true)}
            />
          </View>
        </View>

        <Scroll class="flex-1" contentClass="px-5 py-3">
          <If when={loading() && !payload()}>
            <View class="py-16 items-center justify-center gap-2.5">
              <SipSpinner size={18} />
              <Text class="text-[12.5px] text-muted-foreground">正在拉取即刻关注列表与圈子…</Text>
            </View>
          </If>

          <If when={Boolean(errorText())}>
            <View class="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 px-4 py-3 mb-3 flex-row items-center justify-between gap-3">
              <Text class="flex-1 text-[12px] text-rose-700 dark:text-rose-300">
                {errorText()}
              </Text>
              <SipButton
                size="xs"
                variant="secondary"
                label="重试"
                onPress={() => void load(true)}
              />
            </View>
          </If>

          <If when={!loading() && payload() !== null && !payload()?.loggedIn}>
            <View class="py-14 items-center justify-center gap-3">
              <Text class="text-[14px] font-semibold text-foreground">
                {payload()?.authExpired ? "即刻登录态已失效" : "尚未登录即刻账号"}
              </Text>
              <Text class="text-[12.5px] text-muted-foreground text-center">
                {payload()?.authExpired
                  ? "请重新扫码登录即刻，完成后将自动同步你关注的即友与圈子。"
                  : "使用即刻 App 扫码登录，即可把关注列表和加入的圈子批量导入 Sip。"}
              </Text>
              <SipButton
                testID="jike-follows-login-btn"
                size="sm"
                variant="primary"
                label={payload()?.authExpired ? "重新扫码登录" : "扫码登录即刻"}
                onPress={openJikeLogin}
              />
            </View>
          </If>

          <If when={Boolean(payload()?.loggedIn)}>
            <If
              when={filteredList().length > 0}
              else={
                <View class="py-14 items-center justify-center gap-2">
                  <Text class="text-[13px] text-muted-foreground">
                    {filterQuery().trim()
                      ? "没有匹配当前关键词的即友或圈子"
                      : activeTab() === "users"
                        ? "当前账号暂无已关注的即友"
                        : "当前账号暂无已加入的圈子"}
                  </Text>
                </View>
              }
            >
              <View class="flex-col gap-2">
                <Each of={filteredList()}>
                  {(item) => {
                    const done = () => isItemSubscribed(item());
                    const checked = () => selectedUrls().has(item().inputUrl);
                    const isTopic = () => item().id.startsWith("jike:topic:");
                    return (
                      <View class="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-card hover:bg-accent px-3.5 py-2.5">
                        <View
                          testID={`jike-follow-row-${item().id}`}
                          onPress={() => toggleOne(item())}
                          role="button"
                          style={{ cursor: done() || importing() ? "default" : "pointer" }}
                          class="flex-1 min-w-0 flex-row items-center gap-2.5"
                        >
                          <View
                            class={
                              done()
                                ? "w-4 h-4 rounded border border-emerald-500/40 bg-emerald-500/15 items-center justify-center"
                                : checked()
                                  ? "w-4 h-4 rounded border border-primary bg-primary items-center justify-center"
                                  : "w-4 h-4 rounded border border-border bg-background items-center justify-center"
                            }
                            style={{ flexShrink: 0 }}
                          >
                            <If when={done() || checked()}>
                              <Ico
                                icon={Check}
                                size={11}
                                class={
                                  done()
                                    ? "text-emerald-700 dark:text-emerald-300"
                                    : "text-primary-foreground"
                                }
                              />
                            </If>
                          </View>

                          <If
                            when={item().avatar}
                            else={
                              <View
                                class="w-8 h-8 rounded-full bg-muted items-center justify-center border border-border"
                                style={{ flexShrink: 0 }}
                              >
                                <Text class="text-[12px] font-semibold text-foreground">
                                  {item().name.slice(0, 1).toUpperCase()}
                                </Text>
                              </View>
                            }
                          >
                            {(av) => (
                              <Image
                                src={av()}
                                class="rounded-full bg-[#F5F1EA]"
                                style={{ width: 32, height: 32, flexShrink: 0 }}
                              />
                            )}
                          </If>

                          <View class="flex-1 min-w-0 flex-col gap-0.5">
                            <View class="flex-row items-center gap-1.5">
                              <Text class="line-clamp-1 text-[13px] font-semibold text-foreground">
                                {item().name}
                              </Text>
                              <View class="rounded bg-secondary px-1.5 py-0.5">
                                <Text class="text-[10px] font-medium text-muted-foreground">
                                  {isTopic() ? "圈子" : "即友"}
                                </Text>
                              </View>
                              <If when={Boolean(item().followers)}>
                                <Text class="text-[11px] text-muted-foreground line-clamp-1">
                                  {item().followers}
                                </Text>
                              </If>
                            </View>
                            <If when={item().bio !== ""}>
                              <Text class="line-clamp-1 text-[11.5px] text-muted-foreground">
                                {item().bio}
                              </Text>
                            </If>
                          </View>
                        </View>

                        <View class="flex-row items-center gap-1.5" style={{ flexShrink: 0 }}>
                          <If when={Boolean(props.onPreview)}>
                            <View
                              onPress={() => props.onPreview?.(item())}
                              role="button"
                              style={{ cursor: "pointer" }}
                              class="flex-row items-center gap-1 rounded-lg border border-border bg-background hover:bg-muted px-2 py-1 active:opacity-75"
                            >
                              <Ico icon={Eye} size={11} class="text-muted-foreground" />
                              <Text class="text-[11px] text-muted-foreground">预览</Text>
                            </View>
                          </If>
                          <If when={done()}>
                            <View class="rounded-lg bg-[#F0F7F2] dark:bg-emerald-950/40 px-2 py-1">
                              <Text class="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                                已订阅
                              </Text>
                            </View>
                          </If>
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </If>
        </Scroll>
      </SipDialog>
    </If>
  );
}
