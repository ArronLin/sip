/**
 * [INPUT]: depends on nsh primitives (computed, signal, Scroll, Text, View), nsh/base (Input), nsh/desktop (Menu), appStore (deletePersonalFeedById, feedFolders, notify, personalFeeds, sipSettings, subscribeSmart, toggleMuteSocialFeed, updatePersonalFeedMeta), socialMeta (formatDisplaySocialHandle, platformBadgeMeta), FeedGroups (openSubscriptionManager), SocialAvatar, SipButton, and Icons
 * [OUTPUT]: exports SocialPlatformSubsCard inline per-platform subscription manager with instant add, search filter, group switching, mute toggle, unsubscribe, and jump to SubscriptionManager
 * [POS]: Shared inline subscription management card mounted inside each platform tab of SettingsSocialPanel
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Menu, type MenuItem } from "nsh/desktop";
import {
  deletePersonalFeedById,
  feedFolders,
  notify,
  personalFeeds,
  sipSettings,
  subscribeSmart,
  toggleMuteSocialFeed,
  updatePersonalFeedMeta,
} from "../store/appStore";
import type { PersonalFeed } from "../types";
import { formatDisplaySocialHandle, platformBadgeMeta } from "../utils/socialMeta";
import { openSubscriptionManager } from "./FeedGroups";
import {
  ChevronDown,
  Ico,
  Plus,
  Search,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "./Icons";
import { SipButton } from "./SipButton";
import { SocialAvatar } from "./SocialAvatar";

export interface SocialPlatformSubsCardProps {
  platforms: string[];
  title: string;
  addPlaceholder: string;
  emptyTitle: string;
  emptyHint: string;
  addHint?: string;
  importAction?: {
    label: string;
    testID?: string;
    onPress: () => void;
  };
  showPlatformBadge?: boolean;
  managerPlatformFilter?: string;
  normalizeInput?: (raw: string) => string;
}

export function SocialPlatformSubsCard(props: SocialPlatformSubsCardProps) {
  const addOpen = signal(false);
  const addInput = signal("");
  const adding = signal(false);
  const searchQuery = signal("");
  const busyId = signal("");
  const confirmUnsubId = signal("");

  const mutedSet = computed(() => new Set(sipSettings().mutedSocialFeedIds ?? []));

  const platformFeeds = computed(() => {
    const allowed = new Set(props.platforms.map((p) => p.toLowerCase()));
    return personalFeeds().filter(
      (f) => f.feedKind === "social" && allowed.has((f.platform ?? "").toLowerCase())
    );
  });

  const filteredFeeds = computed(() => {
    const q = searchQuery().trim().toLowerCase();
    const list = platformFeeds();
    if (!q) return list;
    return list.filter((f) => {
      const hay = `${f.title} ${f.handle ?? ""} ${f.groupName ?? ""} ${f.platform ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  });

  async function handleAdd() {
    const raw = addInput().trim();
    if (!raw || adding()) return;
    const target = props.normalizeInput ? props.normalizeInput(raw) : raw;
    adding.set(true);
    try {
      await subscribeSmart(target, "social", undefined, false);
      addInput.set("");
      addOpen.set(false);
    } catch (e) {
      notify(`订阅失败：${String(e)}`, "error");
    } finally {
      adding.set(false);
    }
  }

  function openGroupMenu(feed: PersonalFeed) {
    const cur = feed.groupName || "";
    const items: MenuItem[] = ["", ...feedFolders()].map((name) => ({
      label: name || "未分组",
      checked: name === cur,
      onSelect: () => {
        if (name !== cur) {
          void updatePersonalFeedMeta(feed.id, feed.title, name);
        }
      },
    }));
    void Menu.popup(items);
  }

  async function handleToggleMute(feedId: string) {
    if (busyId()) return;
    busyId.set(feedId);
    try {
      await toggleMuteSocialFeed(feedId);
    } finally {
      busyId.set("");
    }
  }

  async function handleUnsubscribe(feedId: string) {
    if (busyId()) return;
    busyId.set(feedId);
    try {
      await deletePersonalFeedById(feedId);
      confirmUnsubId.set("");
    } finally {
      busyId.set("");
    }
  }

  const showAddBar = () => addOpen() || platformFeeds().length === 0;

  return (
    <View class="rounded-2xl border border-border bg-card p-5 gap-3.5">
      {/* Header */}
      <View class="flex-row items-center justify-between gap-3">
        <View class="flex-row items-center gap-2">
          <Text class="text-[14px] font-semibold text-foreground">{props.title}</Text>
          <View class="rounded-full bg-secondary px-2 py-0.5">
            <Text class="text-[11px] font-mono text-muted-foreground">
              {platformFeeds().length}
            </Text>
          </View>
        </View>

        <View class="flex-row items-center gap-1.5">
          <If when={Boolean(props.importAction)}>
            <SipButton
              testID={props.importAction?.testID}
              size="xs"
              variant="secondary"
              label={props.importAction?.label ?? "导入关注"}
              onPress={() => props.importAction?.onPress()}
            />
          </If>
          <If when={platformFeeds().length > 0}>
            <SipButton
              size="xs"
              variant={addOpen() ? "secondary" : "primary"}
              icon={addOpen() ? X : Plus}
              label={addOpen() ? "收起" : "添加"}
              onPress={() => addOpen.update((v) => !v)}
            />
          </If>
        </View>
      </View>

      {/* Inline Add Bar */}
      <If when={showAddBar()}>
        <View class="gap-1.5">
          <View class="flex-row items-center gap-2">
            <View class="flex-1 min-w-0">
              <Input
                value={addInput()}
                placeholder={props.addPlaceholder}
                onChange={(e) => addInput.set(e.value)}
                onSubmit={() => void handleAdd()}
                class="h-8 px-2.5 rounded-lg border border-border bg-sidebar text-[12px] text-foreground"
              />
            </View>
            <SipButton
              size="xs"
              variant="primary"
              label="订阅"
              loadingLabel="订阅中…"
              loading={adding}
              disabled={() => !addInput().trim()}
              onPress={() => void handleAdd()}
            />
          </View>
          <If when={Boolean(props.addHint)}>
            <Text class="text-[11px] text-muted-foreground">{props.addHint}</Text>
          </If>
        </View>
      </If>

      {/* Search Bar when list > 4 */}
      <If when={platformFeeds().length > 4}>
        <View class="flex-row items-center gap-1.5 rounded-lg border border-border bg-sidebar px-2.5 py-1.5">
          <Ico icon={Search} size={12} class="text-muted-foreground" />
          <View class="flex-1 min-w-0">
            <Input
              value={searchQuery()}
              placeholder="筛选已订阅博主…"
              onChange={(e) => searchQuery.set(e.value)}
              class="text-[12px] text-foreground"
            />
          </View>
          <If when={searchQuery().length > 0}>
            <View
              onPress={() => searchQuery.set("")}
              role="button"
              style={{ cursor: "pointer" }}
              class="rounded p-0.5 hover:bg-accent active:opacity-75"
            >
              <Ico icon={X} size={11} class="text-muted-foreground" />
            </View>
          </If>
        </View>
      </If>

      {/* Subscriptions List or Empty State */}
      <If
        when={platformFeeds().length > 0}
        else={
          <View class="rounded-xl border border-border bg-sidebar px-4 py-3.5 gap-1">
            <Text class="text-[12.5px] font-medium text-foreground">{props.emptyTitle}</Text>
            <Text class="text-[11.5px] leading-[17px] text-muted-foreground">{props.emptyHint}</Text>
          </View>
        }
      >
        <If
          when={filteredFeeds().length > 0}
          else={
            <View class="rounded-xl border border-border bg-sidebar px-4 py-4 items-center">
              <Text class="text-[12px] text-muted-foreground">
                没有匹配「{searchQuery()}」的订阅
              </Text>
            </View>
          }
        >
          <Scroll
            class="rounded-xl border border-border bg-sidebar"
            style={filteredFeeds().length > 6 ? { height: 284 } : undefined}
          >
            <View>
              <Each of={filteredFeeds()}>
                {(feed, idx) => {
                  const isMuted = () => mutedSet().has(feed().id);
                  const platMeta = () => platformBadgeMeta(feed().platform);
                  const groupLabel = () => {
                    const g = feed().groupName || "未分组";
                    return Array.from(g).length > 8 ? `${Array.from(g).slice(0, 7).join("")}…` : g;
                  };
                  return (
                    <View
                      class={
                        idx() > 0
                          ? "flex-row items-center justify-between gap-2.5 px-3 py-2 border-t border-border hover:bg-accent"
                          : "flex-row items-center justify-between gap-2.5 px-3 py-2 hover:bg-accent"
                      }
                    >
                      <View class="flex-row items-center gap-2.5 flex-1 min-w-0">
                        <SocialAvatar
                          avatar={feed().avatarUrl}
                          author={feed().title}
                          platform={feed().platform}
                          size={26}
                          showPlatformBadge={Boolean(props.showPlatformBadge)}
                          ringBgClass="border-sidebar"
                        />
                        <View class="flex-1 min-w-0 gap-0.5">
                          <View class="flex-row items-center gap-1.5">
                            <Text class="text-[12.5px] font-medium text-foreground line-clamp-1">
                              {feed().title}
                            </Text>
                            <If when={Boolean(feed().lastError)}>
                              <View
                                class="rounded-full bg-amber-500"
                                style={{ width: 6, height: 6, flexShrink: 0 }}
                              />
                            </If>
                            <If when={isMuted()}>
                              <View class="rounded bg-secondary px-1.5 py-0.5">
                                <Text class="text-[10px] text-muted-foreground">已静默</Text>
                              </View>
                            </If>
                          </View>
                          <Text class="text-[11px] text-muted-foreground line-clamp-1">
                            {[
                              props.showPlatformBadge ? platMeta().label : "",
                              formatDisplaySocialHandle(feed().handle, feed().title),
                              feed().unreadCount > 0 ? `${feed().unreadCount} 条未读` : "",
                            ]
                              .filter(Boolean)
                              .join(" · ") || "已同步"}
                          </Text>
                        </View>
                      </View>

                      {/* Fixed-slot Row Actions (zero hover jitter) */}
                      <View class="flex-row items-center gap-1" style={{ flexShrink: 0 }}>
                        <SipButton
                          size="xs"
                          variant="ghost"
                          icon={ChevronDown}
                          label={groupLabel}
                          onPress={() => openGroupMenu(feed())}
                        />
                        <SipButton
                          size="xs"
                          variant="ghost"
                          icon={isMuted() ? Volume2 : VolumeX}
                          label={isMuted() ? "取消静默" : "静默"}
                          disabled={() => busyId() === feed().id}
                          onPress={() => void handleToggleMute(feed().id)}
                        />
                        <If
                          when={confirmUnsubId() === feed().id}
                          else={
                            <SipButton
                              size="xs"
                              variant="ghost"
                              icon={Trash2}
                              label="退订"
                              disabled={() => busyId() === feed().id}
                              onPress={() => confirmUnsubId.set(feed().id)}
                            />
                          }
                        >
                          <SipButton
                            size="xs"
                            variant="ghost"
                            label="取消"
                            disabled={() => busyId() === feed().id}
                            onPress={() => confirmUnsubId.set("")}
                          />
                          <SipButton
                            size="xs"
                            variant="accent"
                            icon={Trash2}
                            label="确认退订"
                            loadingLabel="退订中…"
                            loading={() => busyId() === feed().id}
                            onPress={() => void handleUnsubscribe(feed().id)}
                          />
                        </If>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </View>
          </Scroll>
        </If>

        {/* Footer link to full Subscription Manager */}
        <View class="flex-row items-center justify-end">
          <SipButton
            size="xs"
            variant="ghost"
            label="在订阅整理台批量管理 →"
            onPress={() =>
              openSubscriptionManager({
                tab: "subscriptions",
                kind: "social",
                platform: props.managerPlatformFilter,
              })
            }
          />
        </View>
      </If>
    </View>
  );
}
