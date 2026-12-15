/**
 * [INPUT]: appStore 提供订阅源、跨模态分组索引、手动排序映射与侧栏排序/展开状态。sidebarOrder 提供纯排序、重排计算与拖拽命中解析。FeedGroups 与 SettingsObsidianPanel 提供弹窗与整理台直达。
 * [OUTPUT]: exports SidebarSubscriptions（自定义分组区 + 来源分支区、四维排序菜单、PanResponder + Overlay 拖拽重排与跨组移入、多本地 Obsidian 文件夹分支）
 * [POS]: Sidebar 的「订阅」核心区块，与 Sidebar 书房/底栏解耦并严格保持零左竖线与零悬停抖动
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import {
  Clipboard,
  computed,
  effect,
  openUrl,
  Overlay,
  PanResponder,
  signal,
  Text,
  View,
  type ViewRef,
} from "nsh";
import { Input } from "nsh/base";
import { Menu, type MenuItem } from "nsh/desktop";
import { sipApi } from "../api/client";
import {
  activeChannel,
  batchMarkSourcesRead,
  deleteFeedFolder,
  deleteMediaShowById,
  deletePersonalFeedById,
  escapeDismissTick,
  feedFolders,
  groupIndex,
  loadCurrentStream,
  markSourceAllRead,
  moveSubscriptionToFolder,
  notify,
  obsidianSources,
  openDiscoverPage,
  qiaomuSources,
  refreshSingleSource,
  renameFeedFolder,
  reorderFeedFolders,
  rescanObsidianSource,
  rssPersonalFeeds,
  saveSubscriptionOrderBucket,
  saveSubscriptionOrderMap,
  selectChannel,
  setSidebarExpandedFolders,
  setSidebarSortMode,
  sipSettings,
  socialFeeds,
  subscribedQiaomuSources,
  subscribedShows,
  subscriptionOrder,
  toggleMuteSocialFeed,
  updateQiaomuSourceMeta,
  updateSipTypography,
} from "../store/appStore";
import type { SidebarSortMode } from "../types";
import {
  branchBucketKey,
  computeReorderedKeys,
  folderBucketKey,
  makeSubKey,
  resolveSidebarDrop,
  sortSidebarFolders,
  sortSidebarItems,
  type MeasuredDropTarget,
  type ResolvedDrop,
  type SidebarDragItem,
  type SidebarMember,
} from "../utils/sidebarOrder";
import { PLATFORM_ORDER, platformBadgeMeta, resolveSocialMediaUrl } from "../utils/socialMeta";
import { SIP_ACCENT } from "../utils/tokens";
import {
  openSubscriptionManager,
  subscriptionActionState,
  SubscriptionMark,
  type SubscriptionActionTarget,
} from "./FeedGroups";
import {
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSync,
  Globe,
  Headphones,
  Ico,
  Mail,
  MessageCircle,
  Plus,
  Rss,
  SlidersHorizontal,
  Tv,
} from "./Icons";
import { PlatformIcon } from "./PlatformIcon";
import { showFolderDialog } from "./SettingsObsidianPanel";

const QIAOMU_DIVIDERS = ["微信公众号", "播客", "Newsletter", "博客与资讯"] as const;

const SORT_LABELS: Record<SidebarSortMode, string> = {
  manual: "手动",
  unread: "未读",
  name: "A–Z",
  recent: "最新",
};

function dividerIcon(div: string): string {
  switch (div) {
    case "微信公众号":
      return MessageCircle;
    case "播客":
      return Headphones;
    case "Newsletter":
      return Mail;
    default:
      return Globe;
  }
}

export interface SidebarSubscriptionsProps {
  personalTreeOpen: { (): boolean; set: (v: boolean) => void; update: (fn: (v: boolean) => boolean) => void };
}

export function SidebarSubscriptions(props: SidebarSubscriptionsProps) {
  const qiaomuTreeOpen = signal(false);
  const socialTreeOpen = signal(false);
  const mediaTreeOpen = signal(false);
  const localTreeOverride = signal<boolean | null>(null);
  const expandedDivider = signal<string | null>(null);
  const expandedSocialBuckets = signal<Record<string, boolean>>({});

  const renamingFolder = signal<string | null>(null);
  const renameFolderInput = signal("");

  // Drag-and-drop state
  const activeDrag = signal<SidebarDragItem | null>(null);
  const dragCursor = signal({ x: 0, y: 0 });
  const activeDrop = signal<ResolvedDrop | null>(null);
  let measuredTargets: MeasuredDropTarget[] = [];
  let suppressPressUntil = 0;

  const dropRefs = new Map<
    string,
    { ref: ViewRef; meta: Omit<MeasuredDropTarget, "id" | "top" | "bottom"> }
  >();

  let lastEscTick = escapeDismissTick();
  effect(() => {
    const t = escapeDismissTick();
    if (t !== lastEscTick) {
      lastEscTick = t;
      renamingFolder.set(null);
    }
  });

  const sortMode = computed<SidebarSortMode>(() => sipSettings().sidebarSortMode ?? "manual");
  const expandedSet = computed(() => new Set(sipSettings().sidebarExpandedFolders ?? []));
  const mutedSocialSet = computed(() => new Set(sipSettings().mutedSocialFeedIds ?? []));
  const socialSidebarView = computed<"people" | "platform" | "group">(
    () => sipSettings().socialSidebarView ?? "people"
  );
  const isLocalTreeOpen = computed(() => localTreeOverride() ?? obsidianSources().length > 0);

  function isFolderExpanded(name: string): boolean {
    return expandedSet().has(name);
  }

  function setFolderExpanded(name: string, expand: boolean) {
    const cur = sipSettings().sidebarExpandedFolders ?? [];
    const next = expand
      ? Array.from(new Set([...cur, name]))
      : cur.filter((f) => f !== name);
    void setSidebarExpandedFolders(next);
  }

  function toggleFolderExpanded(name: string) {
    setFolderExpanded(name, !isFolderExpanded(name));
  }

  function expandOrCollapseAllFolders(expand: boolean) {
    void setSidebarExpandedFolders(expand ? [...feedFolders()] : []);
  }

  function isSocialBucketExpanded(key: string): boolean {
    return expandedSocialBuckets()[key] === true;
  }

  function toggleSocialBucket(key: string) {
    expandedSocialBuckets.update((m) => ({ ...m, [key]: !(m[key] === true) }));
  }

  function cycleSocialSidebarView() {
    const cur = socialSidebarView();
    const next = cur === "people" ? "platform" : cur === "platform" ? "group" : "people";
    void updateSipTypography({ socialSidebarView: next });
  }

  // Build unified cross-modal members per custom folder
  function buildFolderMembers(folderName: string): SidebarMember[] {
    const m = groupIndex().get(folderName);
    if (!m) return [];
    const list: SidebarMember[] = [];
    for (const s of m.qiaomu) {
      list.push({
        subKey: makeSubKey("qiaomu", s.id),
        kind: "qiaomu",
        id: s.id,
        title: s.name,
        unread: 0,
        updatedAt: 0,
        rawQiaomu: s,
      });
    }
    for (const f of m.feeds) {
      list.push({
        subKey: makeSubKey("rss", f.id),
        kind: "rss",
        id: f.id,
        title: f.title,
        unread: Math.max(0, f.unreadCount || 0),
        updatedAt: f.latestPublishedTs ?? f.updatedAt ?? 0,
        rawFeed: f,
      });
    }
    for (const f of m.socials) {
      list.push({
        subKey: makeSubKey("social", f.id),
        kind: "social",
        id: f.id,
        title: f.title,
        unread: mutedSocialSet().has(f.id) ? 0 : Math.max(0, f.unreadCount || 0),
        updatedAt: f.latestPublishedTs ?? f.updatedAt ?? 0,
        rawFeed: f,
      });
    }
    for (const sh of m.shows) {
      list.push({
        subKey: makeSubKey("show", sh.id),
        kind: "show",
        id: sh.id,
        title: sh.title,
        unread: Math.max(0, sh.unplayed || 0),
        updatedAt: sh.updatedAt || 0,
        rawShow: sh,
      });
    }
    for (const obs of m.obsidian) {
      list.push({
        subKey: makeSubKey("obsidian", obs.id),
        kind: "obsidian",
        id: obs.id,
        title: obs.name,
        unread: Math.max(0, obs.unreadCount || 0),
        updatedAt: obs.lastScanAt || obs.createdAt || 0,
        rawObsidian: obs,
      });
    }
    const bucket = folderBucketKey(folderName);
    return sortSidebarItems(list, sortMode(), subscriptionOrder()[bucket]);
  }

  const folderStatsMap = computed(() => {
    const stats = new Map<string, { unread: number; latestTs: number }>();
    for (const folder of feedFolders()) {
      const members = buildFolderMembers(folder);
      let unread = 0;
      let latestTs = 0;
      for (const m of members) {
        unread += m.unread;
        if (m.updatedAt > latestTs) latestTs = m.updatedAt;
      }
      stats.set(folder, { unread, latestTs });
    }
    return stats;
  });

  const orderedFolders = computed(() =>
    sortSidebarFolders(feedFolders(), folderStatsMap(), sortMode())
  );

  const orderedUngroupedRss = computed(() => {
    const list: SidebarMember[] = (groupIndex().get("")?.feeds ?? []).map((f) => ({
      subKey: makeSubKey("rss", f.id),
      kind: "rss",
      id: f.id,
      title: f.title,
      unread: Math.max(0, f.unreadCount || 0),
      updatedAt: f.latestPublishedTs ?? f.updatedAt ?? 0,
      rawFeed: f,
    }));
    return sortSidebarItems(list, sortMode(), subscriptionOrder()[branchBucketKey("rss")]);
  });

  const orderedSocialMembers = computed(() => {
    const list: SidebarMember[] = socialFeeds().map((f) => ({
      subKey: makeSubKey("social", f.id),
      kind: "social",
      id: f.id,
      title: f.title,
      unread: mutedSocialSet().has(f.id) ? 0 : Math.max(0, f.unreadCount || 0),
      updatedAt: f.latestPublishedTs ?? f.updatedAt ?? 0,
      rawFeed: f,
    }));
    return sortSidebarItems(list, sortMode(), subscriptionOrder()[branchBucketKey("social")]);
  });

  const orderedShows = computed(() => {
    const list: SidebarMember[] = subscribedShows().map((sh) => ({
      subKey: makeSubKey("show", sh.id),
      kind: "show",
      id: sh.id,
      title: sh.title,
      unread: Math.max(0, sh.unplayed || 0),
      updatedAt: sh.updatedAt || 0,
      rawShow: sh,
    }));
    return sortSidebarItems(list, sortMode(), subscriptionOrder()[branchBucketKey("show")]);
  });

  const orderedObsidian = computed(() => {
    const list: SidebarMember[] = obsidianSources().map((obs) => ({
      subKey: makeSubKey("obsidian", obs.id),
      kind: "obsidian",
      id: obs.id,
      title: obs.name,
      unread: Math.max(0, obs.unreadCount || 0),
      updatedAt: obs.lastScanAt || obs.createdAt || 0,
      rawObsidian: obs,
    }));
    return sortSidebarItems(list, sortMode(), subscriptionOrder()[branchBucketKey("obsidian")]);
  });

  function orderedQiaomuByDivider(div: string): SidebarMember[] {
    const list: SidebarMember[] = subscribedQiaomuSources()
      .filter((s) => s.divider === div)
      .map((s) => ({
        subKey: makeSubKey("qiaomu", s.id),
        kind: "qiaomu",
        id: s.id,
        title: s.name,
        unread: 0,
        updatedAt: 0,
        rawQiaomu: s,
      }));
    return sortSidebarItems(
      list,
      sortMode(),
      subscriptionOrder()[`${branchBucketKey("qiaomu")}:${div}`]
    );
  }

  const socialPlatformBuckets = computed(() => {
    const map = new Map<string, ReturnType<typeof socialFeeds>>();
    for (const f of socialFeeds()) {
      const pid = (f.platform || "rsshub").toLowerCase();
      const arr = map.get(pid) ?? [];
      arr.push(f);
      map.set(pid, arr);
    }
    const order = [...PLATFORM_ORDER] as string[];
    const extra = [...map.keys()].filter((k) => !order.includes(k)).sort();
    return [...order, ...extra]
      .filter((pid) => (map.get(pid)?.length ?? 0) > 0)
      .map((pid) => {
        const feeds = map.get(pid)!;
        const unread = feeds.reduce(
          (acc, f) => acc + (mutedSocialSet().has(f.id) ? 0 : Math.max(0, f.unreadCount || 0)),
          0
        );
        return { pid, badge: platformBadgeMeta(pid), feeds, unread };
      });
  });

  const socialTopicBuckets = computed(() => {
    const map = new Map<string, ReturnType<typeof socialFeeds>>();
    for (const f of socialFeeds()) {
      const g = (f.groupName || "").trim() || "未分组";
      const arr = map.get(g) ?? [];
      arr.push(f);
      map.set(g, arr);
    }
    return [...map.entries()].map(([name, feeds]) => ({
      name,
      feeds,
      unread: feeds.reduce(
        (acc, f) => acc + (mutedSocialSet().has(f.id) ? 0 : Math.max(0, f.unreadCount || 0)),
        0
      ),
    }));
  });

  const isHnChannelActive = () => {
    const ch = activeChannel();
    return ch.mode === "social" && ch.platform === "hn" && !ch.feedId;
  };

  function getBucketKeys(bucket: string): string[] {
    if (bucket.startsWith("folder:")) {
      const name = bucket.slice("folder:".length);
      return buildFolderMembers(name).map((m) => m.subKey);
    }
    if (bucket === branchBucketKey("rss")) {
      return orderedUngroupedRss().map((m) => m.subKey);
    }
    if (bucket === branchBucketKey("social")) {
      return orderedSocialMembers().map((m) => m.subKey);
    }
    if (bucket === branchBucketKey("show")) {
      return orderedShows().map((m) => m.subKey);
    }
    if (bucket === branchBucketKey("obsidian")) {
      return orderedObsidian().map((m) => m.subKey);
    }
    if (bucket.startsWith(`${branchBucketKey("qiaomu")}:`)) {
      const div = bucket.slice(`${branchBucketKey("qiaomu")}:`.length);
      return orderedQiaomuByDivider(div).map((m) => m.subKey);
    }
    return [];
  }

  async function moveMemberStep(bucket: string, subKey: string, up: boolean) {
    const keys = getBucketKeys(bucket);
    const idx = keys.indexOf(subKey);
    if (idx === -1) return;
    const targetIdx = up ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= keys.length) return;
    const next = [...keys];
    [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
    if (sortMode() !== "manual") {
      await setSidebarSortMode("manual");
      notify("已切换为手动排序");
    }
    await saveSubscriptionOrderBucket(bucket, next);
  }

  async function measureDropTargets(): Promise<MeasuredDropTarget[]> {
    const entries = [...dropRefs.entries()];
    const results = await Promise.all(
      entries.map(async ([id, entry]) => {
        try {
          const m = await entry.ref.measure();
          if (!m) return null;
          return {
            ...entry.meta,
            id,
            top: m.pagePosition.y,
            bottom: m.pagePosition.y + m.bounds.size.height,
          } satisfies MeasuredDropTarget;
        } catch {
          return null;
        }
      })
    );
    return results.filter((r): r is MeasuredDropTarget => r !== null);
  }

  async function commitDragDrop(drag: SidebarDragItem, drop: ResolvedDrop) {
    const wasNonManual = sortMode() !== "manual";

    if (drag.dragKind === "folder" && drop.action === "reorder-folder") {
      const currentOrder = orderedFolders();
      const nextFolders = computeReorderedKeys(
        currentOrder,
        drag.folderName,
        drop.targetFolder,
        drop.position
      );
      if (wasNonManual) {
        await setSidebarSortMode("manual");
        notify("已切换为手动排序");
      }
      await reorderFeedFolders(nextFolders);
      return;
    }

    if (drag.dragKind !== "sub") return;

    const targetMeta = { kind: drag.subKind, id: drag.id, title: drag.title };

    if (drop.action === "move-into-folder") {
      if (drag.currentGroup === drop.folderName) return;
      const destBucket = folderBucketKey(drop.folderName);
      const destKeys = getBucketKeys(destBucket);
      const srcKeys = getBucketKeys(drag.sourceBucket).filter((k) => k !== drag.subKey);
      const nextDestKeys = computeReorderedKeys(destKeys, drag.subKey, null, "after");

      if (wasNonManual) {
        await setSidebarSortMode("manual");
        notify("已切换为手动排序");
      }
      const nextOrders: Record<string, string[]> = { ...subscriptionOrder() };
      if (srcKeys.length === 0) delete nextOrders[drag.sourceBucket];
      else nextOrders[drag.sourceBucket] = srcKeys;
      nextOrders[destBucket] = nextDestKeys;

      const ok = await moveSubscriptionToFolder(targetMeta, drop.folderName, true);
      if (ok) {
        setFolderExpanded(drop.folderName, true);
        await saveSubscriptionOrderMap(nextOrders);
        notify(`已移入「${drop.folderName}」`);
      }
      return;
    }

    if (drop.action === "ungroup-sub") {
      if (!drag.currentGroup) return;
      const srcKeys = getBucketKeys(drag.sourceBucket).filter((k) => k !== drag.subKey);
      const nextOrders: Record<string, string[]> = { ...subscriptionOrder() };
      if (srcKeys.length === 0) delete nextOrders[drag.sourceBucket];
      else nextOrders[drag.sourceBucket] = srcKeys;

      const ok = await moveSubscriptionToFolder(targetMeta, "", true);
      if (ok) {
        await saveSubscriptionOrderMap(nextOrders);
        notify("已移出分组");
      }
      return;
    }

    if (drop.action === "insert-sub") {
      const destBucket = drop.bucket;
      const sameBucket = drag.sourceBucket === destBucket;
      if (wasNonManual) {
        await setSidebarSortMode("manual");
        notify("已切换为手动排序");
      }

      if (sameBucket) {
        const currentKeys = getBucketKeys(destBucket);
        const nextKeys = computeReorderedKeys(
          currentKeys,
          drag.subKey,
          drop.targetSubKey,
          drop.position
        );
        await saveSubscriptionOrderBucket(destBucket, nextKeys);
        return;
      }

      // Cross-folder move + exact slot placement
      const srcKeys = getBucketKeys(drag.sourceBucket).filter((k) => k !== drag.subKey);
      const destKeys = getBucketKeys(destBucket);
      const nextDestKeys = computeReorderedKeys(
        destKeys,
        drag.subKey,
        drop.targetSubKey,
        drop.position
      );
      const nextOrders: Record<string, string[]> = { ...subscriptionOrder() };
      if (srcKeys.length === 0) delete nextOrders[drag.sourceBucket];
      else nextOrders[drag.sourceBucket] = srcKeys;
      nextOrders[destBucket] = nextDestKeys;

      const ok = await moveSubscriptionToFolder(targetMeta, drop.folderName, true);
      if (ok) {
        if (drop.folderName) setFolderExpanded(drop.folderName, true);
        await saveSubscriptionOrderMap(nextOrders);
        notify(drop.folderName ? `已移入「${drop.folderName}」` : "已移出分组");
      }
    }
  }

  function makeDragHandlers(getItem: () => SidebarDragItem) {
    let activeItem: SidebarDragItem | null = null;
    const pan = PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dy) > 5 || Math.abs(g.dx) > 5,
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: (_e, g) => {
        activeItem = getItem();
        suppressPressUntil = Date.now() + 250;
        activeDrag.set(activeItem);
        dragCursor.set({ x: g.moveX, y: g.moveY });
        activeDrop.set(null);
        const snapshotDrag = activeItem;
        void measureDropTargets().then((targets) => {
          measuredTargets = targets;
          if (activeDrag() === snapshotDrag) {
            activeDrop.set(resolveSidebarDrop(snapshotDrag, dragCursor().y, targets));
          }
        });
      },
      onPanResponderMove: (_e, g) => {
        if (!activeItem) return;
        dragCursor.set({ x: g.moveX, y: g.moveY });
        if (measuredTargets.length > 0) {
          activeDrop.set(resolveSidebarDrop(activeItem, g.moveY, measuredTargets));
        }
      },
      onPanResponderRelease: () => {
        const drag = activeItem;
        const drop = activeDrop();
        activeItem = null;
        suppressPressUntil = Date.now() + 200;
        activeDrag.set(null);
        activeDrop.set(null);
        measuredTargets = [];
        if (drag && drop) {
          void commitDragDrop(drag, drop);
        }
      },
      onPanResponderTerminate: () => {
        activeItem = null;
        suppressPressUntil = Date.now() + 200;
        activeDrag.set(null);
        activeDrop.set(null);
        measuredTargets = [];
      },
    });
    return pan.panHandlers;
  }

  function useDropTarget(
    getId: () => string,
    getMeta: () => Omit<MeasuredDropTarget, "id" | "top" | "bottom">
  ) {
    let currentEl: ViewRef | null = null;
    let activeId = "";
    effect(() => {
      const id = getId();
      const meta = getMeta();
      activeId = id;
      if (currentEl) {
        dropRefs.set(id, { ref: currentEl, meta });
      }
      return () => {
        dropRefs.delete(id);
      };
    });
    return (el: ViewRef | null) => {
      currentEl = el;
      if (el && activeId) {
        dropRefs.set(activeId, { ref: el, meta: getMeta() });
      } else if (!el && activeId) {
        dropRefs.delete(activeId);
      }
    };
  }

  function registerTarget(
    id: string,
    meta: Omit<MeasuredDropTarget, "id" | "top" | "bottom">
  ) {
    return useDropTarget(
      () => id,
      () => meta
    );
  }

  function isUngroupDropTarget(bucket: string): boolean {
    const drop = activeDrop();
    return drop?.action === "ungroup-sub" && drop.bucket === bucket;
  }

  async function commitRenameFolder() {
    const oldName = renamingFolder();
    const nextName = renameFolderInput().trim();
    renamingFolder.set(null);
    renameFolderInput.set("");
    if (!oldName || !nextName || oldName === nextName) return;
    await renameFeedFolder(oldName, nextName);
  }

  function openSortMenu(pos: { x: number; y: number }) {
    const cur = sortMode();
    const allExpanded =
      feedFolders().length > 0 && feedFolders().every((f) => isFolderExpanded(f));
    const items: MenuItem[] = [
      {
        label: "手动排序（支持拖拽）",
        checked: cur === "manual",
        onSelect: () => void setSidebarSortMode("manual"),
      },
      {
        label: "未读数优先",
        checked: cur === "unread",
        onSelect: () => void setSidebarSortMode("unread"),
      },
      {
        label: "名称 A–Z",
        checked: cur === "name",
        onSelect: () => void setSidebarSortMode("name"),
      },
      {
        label: "最近更新",
        checked: cur === "recent",
        onSelect: () => void setSidebarSortMode("recent"),
      },
      ...(feedFolders().length > 0
        ? [
            { type: "separator" as const },
            {
              label: allExpanded ? "折叠全部分组" : "展开全部分组",
              onSelect: () => expandOrCollapseAllFolders(!allExpanded),
            },
          ]
        : []),
      { type: "separator" },
      {
        label: "添加本地 / Obsidian 文件夹…",
        onSelect: () => showFolderDialog(),
      },
    ];
    void Menu.popup(items, pos);
  }

  function openFolderContextMenu(folderName: string, pos: { x: number; y: number }) {
    const folders = orderedFolders();
    const idx = folders.indexOf(folderName);
    const members = buildFolderMembers(folderName);
    const readableIds = members.filter((m) => m.kind !== "show").map((m) => m.id);
    const allExpanded = folders.length > 0 && folders.every((f) => isFolderExpanded(f));

    async function moveFolderStep(up: boolean) {
      const targetIdx = up ? idx - 1 : idx + 1;
      if (idx === -1 || targetIdx < 0 || targetIdx >= folders.length) return;
      const next = [...folders];
      [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
      if (sortMode() !== "manual") {
        await setSidebarSortMode("manual");
        notify("已切换为手动排序");
      }
      await reorderFeedFolders(next);
    }

    const items: (MenuItem | false)[] = [
      {
        label: isFolderExpanded(folderName) ? "折叠分组" : "展开分组",
        onSelect: () => toggleFolderExpanded(folderName),
      },
      readableIds.length > 0 && {
        label: "分组全部标为已读",
        onSelect: () => void batchMarkSourcesRead(readableIds),
      },
      {
        label: "重命名分组",
        onSelect: () => {
          renamingFolder.set(folderName);
          renameFolderInput.set(folderName);
        },
      },
      idx > 0 && {
        label: "上移分组",
        onSelect: () => void moveFolderStep(true),
      },
      idx >= 0 &&
        idx < folders.length - 1 && {
          label: "下移分组",
          onSelect: () => void moveFolderStep(false),
        },
      { type: "separator" },
      {
        label: allExpanded ? "折叠全部分组" : "展开全部分组",
        onSelect: () => expandOrCollapseAllFolders(!allExpanded),
      },
      {
        label: "删除分组（保留订阅）",
        onSelect: () => void deleteFeedFolder(folderName, false),
      },
      { type: "separator" },
      {
        label: "管理分组…",
        onSelect: () => openSubscriptionManager({ tab: "groups" }),
      },
    ];
    void Menu.popup(items, pos);
  }

  function openSubscriptionContextMenu(
    member: SidebarMember,
    bucket: string,
    pos: { x: number; y: number }
  ) {
    const folders = feedFolders();
    let target: SubscriptionActionTarget;
    let curGroup = "";
    let openLinkUrl = "";

    if (member.kind === "qiaomu" && member.rawQiaomu) {
      const s = member.rawQiaomu;
      target = {
        kind: "qiaomu",
        id: s.id,
        title: s.name,
        originalName: s.originalName || s.name,
        groupName: s.groupName || "",
      };
      curGroup = (s.groupName || "").trim();
      openLinkUrl = (s.siteUrl || "").trim();
    } else if ((member.kind === "rss" || member.kind === "social") && member.rawFeed) {
      const f = member.rawFeed;
      target = {
        kind: member.kind,
        id: f.id,
        title: f.title,
        groupName: f.groupName || "",
      };
      curGroup = (f.groupName || "").trim();
      openLinkUrl = (f.siteUrl || f.url || "").trim();
    } else if (member.kind === "show" && member.rawShow) {
      const sh = member.rawShow;
      for (const f of folders) {
        if (groupIndex().get(f)?.shows.some((s) => s.id === sh.id)) {
          curGroup = f;
          break;
        }
      }
      target = { kind: "show", id: sh.id, title: sh.title, groupName: curGroup };
      openLinkUrl = (sh.link || sh.feedUrl || "").trim();
    } else if (member.kind === "obsidian" && member.rawObsidian) {
      const obs = member.rawObsidian;
      target = {
        kind: "obsidian",
        id: obs.id,
        title: obs.name,
        groupName: obs.groupName || "",
      };
      curGroup = (obs.groupName || "").trim();
    } else {
      return;
    }

    const bucketKeys = getBucketKeys(bucket);
    const idx = bucketKeys.indexOf(member.subKey);

    const moveItems: MenuItem[] = folders.map((folder) => ({
      label: `移至「${folder}」`,
      checked: curGroup === folder,
      onSelect: () => void moveSubscriptionToFolder(target, folder),
    }));
    if (curGroup) {
      moveItems.push({
        label: "移出分组",
        onSelect: () => void moveSubscriptionToFolder(target, ""),
      });
    }

    const items: (MenuItem | false)[] = [
      {
        label: "立即刷新",
        onSelect: () => void refreshSingleSource(target.kind, target.id, target.title),
      },
      target.kind !== "show" && {
        label: "全部标为已读",
        onSelect: () =>
          void markSourceAllRead(
            target.kind === "rss" ? "personal" : (target.kind as "qiaomu" | "social" | "obsidian"),
            target.id,
            target.title
          ),
      },
      {
        label: "重命名…",
        onSelect: () => {
          if (member.kind === "obsidian" && member.rawObsidian) {
            showFolderDialog(member.rawObsidian);
          } else {
            subscriptionActionState.set({ mode: "rename", target });
          }
        },
      },
      ...(idx > 0
        ? [
            {
              label: "上移",
              onSelect: () => void moveMemberStep(bucket, member.subKey, true),
            },
          ]
        : []),
      ...(idx >= 0 && idx < bucketKeys.length - 1
        ? [
            {
              label: "下移",
              onSelect: () => void moveMemberStep(bucket, member.subKey, false),
            },
          ]
        : []),
      { type: "separator" },
      ...moveItems,
      {
        label: "新建分组并移入…",
        onSelect: () => subscriptionActionState.set({ mode: "new-folder", target }),
      },
      {
        label: "管理分组…",
        onSelect: () => openSubscriptionManager({ tab: "groups" }),
      },
      {
        label: "批量管理订阅…",
        onSelect: () => openSubscriptionManager({ tab: "subscriptions", kind: member.kind }),
      },
      ...(member.kind === "social" && member.rawFeed
        ? [
            { type: "separator" as const },
            {
              label: mutedSocialSet().has(member.rawFeed.id)
                ? "恢复未读红点"
                : "静默（不计未读）",
              onSelect: () => void toggleMuteSocialFeed(member.rawFeed!.id),
            },
          ]
        : []),
      ...(openLinkUrl
        ? [
            { type: "separator" as const },
            {
              label: "在浏览器打开主页",
              onSelect: () => void openUrl(openLinkUrl),
            },
            {
              label: "复制源链接",
              onSelect: () =>
                void Clipboard.write({ text: openLinkUrl }).then(() => notify("已复制链接")),
            },
          ]
        : []),
      { type: "separator" },
      {
        label: "取消订阅",
        onSelect: () => {
          if (member.kind === "qiaomu") {
            void updateQiaomuSourceMeta(member.id, { subscribed: false });
          } else if (member.kind === "rss" || member.kind === "social") {
            void deletePersonalFeedById(member.id);
          } else if (member.kind === "show") {
            void deleteMediaShowById(member.id);
          } else if (member.kind === "obsidian" && member.rawObsidian) {
            showFolderDialog(member.rawObsidian, true);
          }
        },
      },
    ];
    void Menu.popup(items, pos);
  }

  function openMemberChannel(m: SidebarMember) {
    if (m.kind === "qiaomu") {
      void selectChannel({ mode: "qiaomu", sourceId: m.id, label: m.title });
    } else if (m.kind === "rss") {
      void selectChannel({ mode: "personal", feedId: m.id, label: m.title });
    } else if (m.kind === "social") {
      void selectChannel({ mode: "social", feedId: m.id, label: m.title });
    } else if (m.kind === "show") {
      void selectChannel({ mode: "media", showId: m.id, label: m.title });
    } else {
      void selectChannel({ mode: "obsidian", sourceId: m.id, label: m.title });
    }
  }

  function isMemberActive(m: SidebarMember): boolean {
    const ch = activeChannel();
    if (m.kind === "qiaomu") return ch.mode === "qiaomu" && ch.sourceId === m.id;
    if (m.kind === "rss") return ch.mode === "personal" && ch.feedId === m.id;
    if (m.kind === "social") return ch.mode === "social" && ch.feedId === m.id;
    if (m.kind === "show") return ch.mode === "media" && ch.showId === m.id;
    return ch.mode === "obsidian" && ch.sourceId === m.id;
  }

  function memberIcon(m: SidebarMember): string {
    if (m.kind === "qiaomu" && m.rawQiaomu) return dividerIcon(m.rawQiaomu.divider);
    if (m.kind === "rss") return Rss;
    if (m.kind === "social") return MessageCircle;
    if (m.kind === "show") return m.rawShow?.kind === "youtube" ? Tv : Headphones;
    return FolderSync;
  }

  function memberAvatar(m: SidebarMember): string | null {
    let raw: string | null = null;
    if (m.kind === "rss" || m.kind === "social") {
      raw = m.rawFeed?.avatarUrl ?? null;
    } else if (m.kind === "show") {
      raw = m.rawShow?.cover ?? null;
    }
    return raw ? resolveSocialMediaUrl(raw, "image") : null;
  }

  function SubMemberRow(p: {
    member: SidebarMember;
    bucket: string;
    currentGroup: string;
    paddingLeft: number;
    draggable?: boolean;
  }) {
    const m = () => p.member;
    const isDragged = () => {
      const d = activeDrag();
      return d?.dragKind === "sub" && d.subKey === m().subKey;
    };
    const dropPos = () => {
      const drop = activeDrop();
      if (
        drop?.action === "insert-sub" &&
        drop.bucket === p.bucket &&
        drop.targetSubKey === m().subKey
      ) {
        return drop.position;
      }
      return null;
    };
    const rowRef =
      p.draggable !== false
        ? useDropTarget(
            () => `sub:${p.bucket}:${m().subKey}`,
            () => ({
              targetKind: "sub",
              bucket: p.bucket,
              folderName: p.currentGroup,
              subKey: m().subKey,
              subKind: m().kind,
            })
          )
        : undefined;
    const dragHandlers =
      p.draggable !== false
        ? makeDragHandlers(() => ({
            dragKind: "sub",
            subKey: m().subKey,
            subKind: m().kind,
            id: m().id,
            title: m().title,
            sourceBucket: p.bucket,
            currentGroup: p.currentGroup,
            label: m().title,
          }))
        : {};

    return (
      <View class="relative">
        <If when={dropPos() === "before"}>
          <DropLine />
        </If>
        <View
          ref={rowRef}
          {...dragHandlers}
          onPress={() => {
            if (Date.now() < suppressPressUntil) return;
            openMemberChannel(m());
          }}
          onContextMenu={(e) => openSubscriptionContextMenu(m(), p.bucket, e.pagePosition)}
          role="button"
          style={{
            minHeight: 25.5,
            paddingLeft: p.paddingLeft,
            cursor: "pointer",
            opacity: isDragged() ? 0.32 : 1,
          }}
          class={
            isMemberActive(m())
              ? "flex-row items-center justify-between gap-1.5 rounded-lg bg-muted border border-transparent pr-2 py-[2.5px]"
              : "flex-row items-center justify-between gap-1.5 rounded-lg border border-transparent pr-2 py-[2.5px] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:bg-black/[0.08] dark:active:bg-white/[0.12]"
          }
        >
          <View class="flex-row items-center gap-1.5 flex-1 min-w-0">
            <If
              when={m().kind === "rss" || m().kind === "social" || m().kind === "show"}
              else={
                <View style={{ flexShrink: 0, width: 15 }} class="items-center justify-center">
                  <Ico
                    icon={memberIcon(m())}
                    size={12.5}
                    class={isMemberActive(m()) ? SIP_ACCENT.text : "text-muted-foreground/85"}
                  />
                </View>
              }
            >
              <SubscriptionMark id={m().id} title={m().title} cover={memberAvatar(m())} size={15} />
            </If>
            <Text
              class={
                isMemberActive(m())
                  ? "line-clamp-1 text-[12px] leading-[17px] font-medium text-foreground flex-1 min-w-0"
                  : "line-clamp-1 text-[12px] leading-[17px] font-normal text-muted-foreground flex-1 min-w-0"
              }
            >
              {m().title}
            </Text>
          </View>
          <If when={m().unread > 0}>
            <Text class="text-[10.5px] text-muted-foreground/80 px-0.5" style={{ flexShrink: 0 }}>
              {String(m().unread)}
            </Text>
          </If>
        </View>
        <If when={dropPos() === "after"}>
          <DropLine bottom />
        </If>
      </View>
    );
  }

  function DropLine(p: { bottom?: boolean }) {
    return (
      <View
        class="flex-row items-center"
        style={{
          pointerEvents: "none",
          position: "absolute",
          left: 8,
          right: 6,
          top: p.bottom ? undefined : -1,
          bottom: p.bottom ? -1 : undefined,
          height: 2,
          zIndex: 30,
        }}
      >
        <View
          style={{
            width: 5,
            height: 5,
            borderRadius: 99,
            backgroundColor: SIP_ACCENT.mark,
          }}
        />
        <View class="flex-1" style={{ height: 1.5, backgroundColor: SIP_ACCENT.mark }} />
      </View>
    );
  }

  const dragGhostText = computed(() => {
    const d = activeDrag();
    if (!d) return "";
    const drop = activeDrop();
    if (drop?.action === "move-into-folder") return `${d.label} → 移入「${drop.folderName}」`;
    if (drop?.action === "ungroup-sub") return `${d.label} → 移出分组`;
    if (drop?.action === "insert-sub" && drop.folderName && d.dragKind === "sub" && d.currentGroup !== drop.folderName) {
      return `${d.label} → 移入「${drop.folderName}」`;
    }
    return d.label;
  });

  return (
    <View class="gap-0.5">
      {/* Section Header */}
      <View class="flex-row items-center justify-between px-2 pb-1">
        <View class="flex-row items-center gap-1.5 min-w-0">
          <Text class="text-[10.5px] font-semibold tracking-wider text-muted-foreground">订阅</Text>
          <If when={sortMode() !== "manual"}>
            <View
              onPress={(e) => openSortMenu(e.pagePosition)}
              role="button"
              style={{ cursor: "pointer" }}
              class="rounded px-1.5 py-[1px] bg-black/[0.05] dark:bg-white/[0.08] hover:bg-accent active:opacity-75"
            >
              <Text class="text-[9.5px] font-medium text-muted-foreground">
                {SORT_LABELS[sortMode()]}
              </Text>
            </View>
          </If>
        </View>
        <View class="flex-row items-center gap-0.5">
          <View
            testID="sidebar-sort-btn"
            accessibilityLabel="排序与展开选项"
            onPress={(e) => openSortMenu(e.pagePosition)}
            role="button"
            style={{ cursor: "pointer" }}
            class="w-5 h-5 items-center justify-center rounded hover:bg-accent active:opacity-75"
          >
            <Ico
              icon={ArrowUpDown}
              size={11.5}
              class={sortMode() !== "manual" ? SIP_ACCENT.text : "text-muted-foreground"}
            />
          </View>
          <View
            testID="sidebar-manage-subs-btn"
            accessibilityLabel="批量管理订阅"
            onPress={() => openSubscriptionManager({ tab: "subscriptions", kind: "all" })}
            role="button"
            style={{ cursor: "pointer" }}
            class="w-5 h-5 items-center justify-center rounded hover:bg-accent active:opacity-75"
          >
            <Ico icon={SlidersHorizontal} size={11.5} class="text-muted-foreground" />
          </View>
          <View
            testID="sidebar-new-folder-btn"
            accessibilityLabel="管理分组"
            onPress={() => openSubscriptionManager({ tab: "groups" })}
            role="button"
            style={{ cursor: "pointer" }}
            class="w-5 h-5 items-center justify-center rounded hover:bg-accent active:opacity-75"
          >
            <Ico icon={FolderPlus} size={11.5} class="text-muted-foreground" />
          </View>
          <View
            testID="sidebar-add-btn"
            accessibilityLabel="添加订阅"
            onPress={() => openDiscoverPage()}
            onContextMenu={(e) => {
              void Menu.popup(
                [
                  { label: "发现与订阅 RSS / 动态 / 播客…", onSelect: () => openDiscoverPage() },
                  { label: "添加本地 / Obsidian 文件夹…", onSelect: () => showFolderDialog() },
                  { label: "新建或管理分组…", onSelect: () => openSubscriptionManager({ tab: "groups" }) },
                ],
                e.pagePosition
              );
            }}
            role="button"
            style={{ cursor: "pointer" }}
            class="w-5 h-5 items-center justify-center rounded hover:bg-accent active:opacity-75"
          >
            <Ico icon={Plus} size={12} class="text-muted-foreground" />
          </View>
        </View>
      </View>

      {/* Zone A: Cross-Modal Custom Folders (Collapsed by default, distinct folder identity) */}
      <Each of={orderedFolders()}>
        {(folder, index) => {
          const members = computed(() => buildFolderMembers(folder()));
          const folderUnread = computed(() => folderStatsMap().get(folder())?.unread ?? 0);
          const expanded = () => isFolderExpanded(folder());
          const isFolderActive = () => {
            const ch = activeChannel();
            return ch.mode === "personal" && ch.groupName === folder();
          };
          const isDraggedFolder = () => {
            const d = activeDrag();
            return d?.dragKind === "folder" && d.folderName === folder();
          };
          const folderReorderPos = () => {
            const drop = activeDrop();
            if (drop?.action === "reorder-folder" && drop.targetFolder === folder()) {
              return drop.position;
            }
            return null;
          };
          const isDropReceiver = () => {
            const drop = activeDrop();
            return drop?.action === "move-into-folder" && drop.folderName === folder();
          };
          const folderDragHandlers = makeDragHandlers(() => ({
            dragKind: "folder",
            folderName: folder(),
            label: folder(),
          }));

          const folderRef = useDropTarget(
            () => `folder:${folder()}`,
            () => ({
              targetKind: "folder",
              folderName: folder(),
              bucket: folderBucketKey(folder()),
            })
          );

          return (
            <View class="gap-0.5 relative">
              <If when={folderReorderPos() === "before"}>
                <DropLine />
              </If>
              <If
                when={renamingFolder() === folder()}
                else={
                  <View
                    testID={`sidebar-folder-${index()}`}
                    ref={folderRef}
                    {...folderDragHandlers}
                    onContextMenu={(e) => openFolderContextMenu(folder(), e.pagePosition)}
                    style={{
                      minHeight: 27,
                      paddingLeft: 6,
                      cursor: "pointer",
                      opacity: isDraggedFolder() ? 0.32 : 1,
                    }}
                    class={
                      isDropReceiver()
                        ? "flex-row items-center justify-between gap-1 rounded-lg bg-sip-dot/12 border border-sip-dot/50 pr-2 py-[3px]"
                        : isFolderActive()
                          ? "flex-row items-center justify-between gap-1 rounded-lg bg-muted border border-transparent pr-2 py-[3px]"
                          : "flex-row items-center justify-between gap-1 rounded-lg border border-transparent pr-2 py-[3px] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                    }
                  >
                    <View class="flex-row items-center gap-1 flex-1 min-w-0">
                      <View
                        testID={`sidebar-folder-toggle-${index()}`}
                        onPress={() => {
                          if (Date.now() < suppressPressUntil) return;
                          toggleFolderExpanded(folder());
                        }}
                        role="button"
                        style={{ cursor: "pointer", flexShrink: 0 }}
                        class="w-4 h-4 items-center justify-center rounded hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                      >
                        <Ico
                          icon={expanded() ? ChevronDown : ChevronRight}
                          size={10}
                          class="text-muted-foreground/80"
                        />
                      </View>
                      <View
                        onPress={() => {
                          if (Date.now() < suppressPressUntil) return;
                          void selectChannel({
                            mode: "personal",
                            groupName: folder(),
                            label: folder(),
                          });
                        }}
                        role="button"
                        class="flex-row items-center gap-1.5 flex-1 min-w-0"
                      >
                        <Ico
                          icon={expanded() ? FolderOpen : Folder}
                          size={13.5}
                          class={
                            isFolderActive()
                              ? SIP_ACCENT.text
                              : expanded()
                                ? "text-foreground/75"
                                : "text-muted-foreground"
                          }
                        />
                        <Text
                          class={
                            isFolderActive()
                              ? "line-clamp-1 text-[12.5px] leading-[18px] font-semibold text-foreground flex-1 min-w-0"
                              : "line-clamp-1 text-[12.5px] leading-[18px] font-semibold text-foreground/85 flex-1 min-w-0"
                          }
                        >
                          {folder()}
                        </Text>
                      </View>
                    </View>
                    <If
                      when={folderUnread() > 0}
                      else={
                        <If when={!expanded() && members().length > 0}>
                          <Text class="text-[10.5px] text-muted-foreground/55 px-0.5" style={{ flexShrink: 0 }}>
                            {String(members().length)}
                          </Text>
                        </If>
                      }
                    >
                      <View
                        class="rounded-full bg-black/[0.055] dark:bg-white/[0.09] px-1.5 py-[0.5px]"
                        style={{ flexShrink: 0 }}
                      >
                        <Text class="text-[10px] font-semibold text-foreground/75">
                          {String(folderUnread())}
                        </Text>
                      </View>
                    </If>
                  </View>
                }
              >
                <View class="mx-1.5 my-0.5 flex-row items-center gap-1 rounded-lg border border-sip-dot bg-card px-2 py-1">
                  <Input
                    value={renameFolderInput()}
                    autoFocus
                    onChange={(e) => renameFolderInput.set(e.value)}
                    onSubmit={() => void commitRenameFolder()}
                    onBlur={() => void commitRenameFolder()}
                    class="flex-1 text-[12px] text-foreground"
                  />
                </View>
              </If>

              <If when={folderReorderPos() === "after"}>
                <DropLine bottom />
              </If>

              <If when={expanded()}>
                <View class="gap-[1px] pb-1">
                  <Each of={members()}>
                    {(m) => (
                      <SubMemberRow
                        member={m()}
                        bucket={folderBucketKey(folder())}
                        currentGroup={folder()}
                        paddingLeft={26}
                      />
                    )}
                  </Each>
                  <If when={members().length === 0}>
                    <Text class="pl-[26px] py-1 text-[11px] text-muted-foreground/65">
                      拖拽或右键任意订阅移入
                    </Text>
                  </If>
                </View>
              </If>
            </View>
          );
        }}
      </Each>

      {/* Subtle Zone Divider between Custom Folders and Built-in Source Directories */}
      <If when={orderedFolders().length > 0}>
        <View class="mt-2 mb-0.5 pt-1.5 border-t border-border/60 px-2">
          <Text class="text-[10px] font-medium tracking-wider text-muted-foreground/70">来源</Text>
        </View>
      </If>

      {/* Branch 1: 乔木精选 */}
      <View
        onPress={() => qiaomuTreeOpen.update((v) => !v)}
        onContextMenu={(e) =>
          void Menu.popup(
            [
              {
                label: "批量管理「乔木精选」订阅…",
                onSelect: () => openSubscriptionManager({ tab: "subscriptions", kind: "qiaomu" }),
              },
            ],
            e.pagePosition
          )
        }
        role="button"
        style={{ minHeight: 27, paddingLeft: 6, cursor: "pointer" }}
        class="flex-row items-center justify-between gap-1 rounded-lg pr-2 py-[3px] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
      >
        <View class="flex-row items-center gap-1.5 min-w-0">
          <View class="w-4 h-4 items-center justify-center">
            <Ico
              icon={qiaomuTreeOpen() ? ChevronDown : ChevronRight}
              size={10}
              class="text-muted-foreground/80"
            />
          </View>
          <Ico icon={Globe} size={13} class="text-muted-foreground" />
          <Text class="text-[12.5px] leading-[18px] font-medium text-muted-foreground">
            乔木精选
          </Text>
        </View>
        <Text class="text-[10.5px] text-muted-foreground/65">
          {subscribedQiaomuSources().length || ""}
        </Text>
      </View>
      <If when={qiaomuTreeOpen()}>
        <View class="gap-[1px] pb-0.5">
          <Each of={QIAOMU_DIVIDERS}>
            {(div) => {
              const isExpanded = () => expandedDivider() === div();
              const subMembers = computed(() => orderedQiaomuByDivider(div()));
              const totalCatalogCount = computed(
                () => qiaomuSources().filter((s) => s.divider === div()).length
              );
              const isDivActive = () => {
                const ch = activeChannel();
                return ch.mode === "qiaomu" && ch.divider === div() && !ch.sourceId;
              };
              return (
                <View class="gap-[1px]">
                  <View
                    onContextMenu={(e) => {
                      const divName = div();
                      void Menu.popup(
                        [
                          {
                            label: `立即刷新「${divName}」`,
                            onSelect: () => {
                              void sipApi
                                .syncQiaomu({ divider: divName, limit: 80 })
                                .then((res) => {
                                  if (res.sources.length > 0) qiaomuSources.set(res.sources);
                                  if (activeChannel().mode === "qiaomu") void loadCurrentStream(false);
                                  notify(`已同步「${divName}」${res.sync.count} 篇内容`);
                                })
                                .catch((err) => notify(`同步失败：${String(err)}`, "error"));
                            },
                          },
                          {
                            label: `管理「${divName}」精选源…`,
                            onSelect: () => openDiscoverPage("qiaomu", divName),
                          },
                        ],
                        e.pagePosition
                      );
                    }}
                    style={{ minHeight: 25.5, paddingLeft: 20, cursor: "pointer" }}
                    class={
                      isDivActive()
                        ? "flex-row items-center justify-between gap-1 rounded-lg bg-muted border border-transparent pr-2 py-[2.5px]"
                        : "flex-row items-center justify-between gap-1 rounded-lg border border-transparent pr-2 py-[2.5px] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                    }
                  >
                    <View
                      onPress={() =>
                        void selectChannel({ mode: "qiaomu", divider: div(), label: div() })
                      }
                      role="button"
                      class="flex-row items-center gap-1.5 flex-1 min-w-0"
                    >
                      <Ico
                        icon={dividerIcon(div())}
                        size={12.5}
                        class={isDivActive() ? SIP_ACCENT.text : "text-muted-foreground/85"}
                      />
                      <Text
                        class={
                          isDivActive()
                            ? "line-clamp-1 text-[12px] leading-[17px] font-medium text-foreground flex-1 min-w-0"
                            : "line-clamp-1 text-[12px] leading-[17px] text-muted-foreground flex-1 min-w-0"
                        }
                      >
                        {div()}
                      </Text>
                    </View>
                    <View class="flex-row items-center gap-1" style={{ flexShrink: 0 }}>
                      <If when={subMembers().length > 0}>
                        <Text class="text-[10.5px] text-muted-foreground/75">
                          {String(subMembers().length)}
                        </Text>
                        <View
                          onPress={() => expandedDivider.set(isExpanded() ? null : div())}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="w-4 h-4 items-center justify-center rounded hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                        >
                          <Ico
                            icon={isExpanded() ? ChevronDown : ChevronRight}
                            size={10}
                            class="text-muted-foreground"
                          />
                        </View>
                      </If>
                    </View>
                  </View>
                  <If when={isExpanded()}>
                    <View class="gap-[1px]">
                      <Each of={subMembers()}>
                        {(m) => (
                          <SubMemberRow
                            member={m()}
                            bucket={`${branchBucketKey("qiaomu")}:${div()}`}
                            currentGroup={m().rawQiaomu?.groupName?.trim() || ""}
                            paddingLeft={34}
                          />
                        )}
                      </Each>
                      <If when={totalCatalogCount() > subMembers().length}>
                        <View
                          onPress={() => openDiscoverPage("qiaomu", div())}
                          role="button"
                          style={{ cursor: "pointer", paddingLeft: 34 }}
                          class="pr-2 py-1 rounded-lg hover:bg-accent"
                        >
                          <Text class="text-[11px] text-muted-foreground">
                            + 更多（目录共 {totalCatalogCount()} 个）
                          </Text>
                        </View>
                      </If>
                    </View>
                  </If>
                </View>
              );
            }}
          </Each>
          {/* Built-in zero-subscription Hacker News entry */}
          <View
            testID="sidebar-qiaomu-hn"
            role="button"
            style={{ minHeight: 25.5, paddingLeft: 20, cursor: "pointer" }}
            onPress={() =>
              void selectChannel({
                mode: "social",
                platform: "hn",
                label: "Hacker News 速读",
              })
            }
            class={
              isHnChannelActive()
                ? "flex-row items-center justify-between gap-1.5 rounded-lg bg-muted border border-transparent pr-2 py-[2.5px]"
                : "flex-row items-center justify-between gap-1.5 rounded-lg border border-transparent pr-2 py-[2.5px] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            }
          >
            <View class="flex-row items-center gap-1.5 flex-1 min-w-0">
              <PlatformIcon platform="hn" size={13.5} variant="badge" />
              <Text
                class={
                  isHnChannelActive()
                    ? "line-clamp-1 text-[12px] font-medium text-foreground"
                    : "line-clamp-1 text-[12px] text-muted-foreground"
                }
              >
                Hacker News 速读
              </Text>
            </View>
          </View>
        </View>
      </If>

      {/* Branch 2: 我的 RSS */}
      <View
        ref={registerTarget("branch:rss", {
          targetKind: "branch",
          subKind: "rss",
          bucket: branchBucketKey("rss"),
        })}
        onPress={() => props.personalTreeOpen.update((v) => !v)}
        onContextMenu={(e) =>
          void Menu.popup(
            [
              {
                label: "批量管理「我的 RSS」订阅…",
                onSelect: () => openSubscriptionManager({ tab: "subscriptions", kind: "rss" }),
              },
            ],
            e.pagePosition
          )
        }
        role="button"
        style={{ minHeight: 27, paddingLeft: 6, cursor: "pointer" }}
        class={
          isUngroupDropTarget(branchBucketKey("rss"))
            ? "flex-row items-center justify-between gap-1 rounded-lg bg-sip-dot/12 border border-sip-dot/50 pr-2 py-[3px]"
            : "flex-row items-center justify-between gap-1 rounded-lg border border-transparent pr-2 py-[3px] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
        }
      >
        <View class="flex-row items-center gap-1.5 min-w-0">
          <View class="w-4 h-4 items-center justify-center">
            <Ico
              icon={props.personalTreeOpen() ? ChevronDown : ChevronRight}
              size={10}
              class="text-muted-foreground/80"
            />
          </View>
          <Ico icon={Rss} size={13} class="text-muted-foreground" />
          <Text class="text-[12.5px] leading-[18px] font-medium text-muted-foreground">
            我的 RSS
          </Text>
        </View>
        <Text class="text-[10.5px] text-muted-foreground/65">
          {rssPersonalFeeds().length || ""}
        </Text>
      </View>
      <If when={props.personalTreeOpen()}>
        <View class="gap-[1px] pb-0.5">
          <BranchRow
            label="全部个人订阅"
            icon={Rss}
            active={() => {
              const ch = activeChannel();
              return ch.mode === "personal" && !ch.feedId && !ch.groupName;
            }}
            onPress={() => void selectChannel({ mode: "personal", label: "全部个人订阅" })}
          />
          <If
            when={rssPersonalFeeds().length > 0}
            else={
              <View
                onPress={() => openDiscoverPage()}
                role="button"
                style={{ cursor: "pointer" }}
                class="ml-5 mr-2 my-1 rounded-md border border-dashed border-border px-2.5 py-1.5 hover:bg-accent"
              >
                <Text class="text-[11px] text-muted-foreground">+ 添加 RSS 或导入 OPML</Text>
              </View>
            }
          >
            <Each of={orderedUngroupedRss()}>
              {(m) => (
                <SubMemberRow
                  member={m()}
                  bucket={branchBucketKey("rss")}
                  currentGroup=""
                  paddingLeft={22}
                />
              )}
            </Each>
          </If>
        </View>
      </If>

      {/* Branch 3: 动态 (Clean header row; grouping toggle moved inside expanded view) */}
      <If when={sipSettings().showSocial !== false}>
        <View
          ref={registerTarget("branch:social", {
            targetKind: "branch",
            subKind: "social",
            bucket: branchBucketKey("social"),
          })}
          onContextMenu={(e) =>
            void Menu.popup(
              [
                {
                  label: "批量管理「动态」订阅…",
                  onSelect: () => openSubscriptionManager({ tab: "subscriptions", kind: "social" }),
                },
              ],
              e.pagePosition
            )
          }
          style={{ minHeight: 27, paddingLeft: 6 }}
          class={
            isUngroupDropTarget(branchBucketKey("social"))
              ? "flex-row items-center justify-between gap-1 rounded-lg bg-sip-dot/12 border border-sip-dot/50 pr-2 py-[3px]"
              : "flex-row items-center justify-between gap-1 rounded-lg border border-transparent pr-2 py-[3px] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
          }
        >
          <View
            testID="sidebar-social-branch"
            onPress={() => socialTreeOpen.update((v) => !v)}
            role="button"
            style={{ cursor: "pointer" }}
            class="flex-1 flex-row items-center gap-1.5 min-w-0"
          >
            <View class="w-4 h-4 items-center justify-center">
              <Ico
                icon={socialTreeOpen() ? ChevronDown : ChevronRight}
                size={10}
                class="text-muted-foreground/80"
              />
            </View>
            <Ico icon={MessageCircle} size={13} class="text-muted-foreground" />
            <Text class="text-[12.5px] leading-[18px] font-medium text-muted-foreground">
              动态
            </Text>
          </View>
          <View class="flex-row items-center gap-0.5" style={{ flexShrink: 0 }}>
            <View
              testID="sidebar-social-manage-btn"
              accessibilityLabel="批量管理动态订阅"
              onPress={() => openSubscriptionManager({ tab: "subscriptions", kind: "social" })}
              role="button"
              style={{ cursor: "pointer" }}
              class="w-5 h-5 items-center justify-center rounded hover:bg-accent active:opacity-75"
            >
              <Ico icon={SlidersHorizontal} size={11} class="text-muted-foreground/70" />
            </View>
            <If when={socialFeeds().length > 0}>
              <Text class="text-[10.5px] text-muted-foreground/65 px-0.5">
                {String(socialFeeds().length)}
              </Text>
            </If>
          </View>
        </View>
        <If when={socialTreeOpen()}>
          <View class="gap-[1px] pb-0.5">
            <View
              style={{ paddingLeft: 22 }}
              class="flex-row items-center justify-between pr-2 py-0.5"
            >
              <Text class="text-[10px] text-muted-foreground/70">视图</Text>
              <View
                testID="sidebar-social-groupby-btn"
                onPress={cycleSocialSidebarView}
                role="button"
                style={{ cursor: "pointer" }}
                class="rounded px-1.5 py-[1px] bg-black/[0.045] dark:bg-white/[0.08] hover:bg-accent active:opacity-75"
              >
                <Text class="text-[10px] font-medium text-muted-foreground">
                  {socialSidebarView() === "platform"
                    ? "按平台"
                    : socialSidebarView() === "group"
                      ? "按主题"
                      : "按人物"}
                </Text>
              </View>
            </View>
            <BranchRow
              testID="sidebar-social-all"
              label="全部动态"
              icon={MessageCircle}
              active={() => {
                const ch = activeChannel();
                return ch.mode === "social" && !ch.feedId && !ch.platform;
              }}
              onPress={() => void selectChannel({ mode: "social", label: "全部动态" })}
            />
            <If
              when={
                !(
                  socialSidebarView() === "platform" &&
                  socialPlatformBuckets().some((b) => b.pid === "hn")
                )
              }
            >
              <View
                testID="sidebar-social-hn"
                role="button"
                style={{ minHeight: 25.5, paddingLeft: 22, cursor: "pointer" }}
                onPress={() =>
                  void selectChannel({ mode: "social", platform: "hn", label: "Hacker News" })
                }
                class={
                  isHnChannelActive()
                    ? "flex-row items-center justify-between gap-1.5 rounded-lg bg-muted border border-transparent pr-2 py-[2.5px]"
                    : "flex-row items-center justify-between gap-1.5 rounded-lg border border-transparent pr-2 py-[2.5px] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                }
              >
                <View class="flex-row items-center gap-1.5 flex-1 min-w-0">
                  <PlatformIcon platform="hn" size={13.5} variant="badge" />
                  <Text
                    class={
                      isHnChannelActive()
                        ? "line-clamp-1 text-[12px] font-medium text-foreground"
                        : "line-clamp-1 text-[12px] text-muted-foreground"
                    }
                  >
                    Hacker News
                  </Text>
                </View>
              </View>
            </If>

            <If when={socialSidebarView() === "platform"}>
              <Each of={socialPlatformBuckets()}>
                {(bucket) => {
                  const key = () => `plat:${bucket().pid}`;
                  const activePlat = () => {
                    const ch = activeChannel();
                    return ch.mode === "social" && ch.platform === bucket().pid && !ch.feedId;
                  };
                  const bucketMembers = computed<SidebarMember[]>(() =>
                    sortSidebarItems(
                      bucket().feeds.map((f) => ({
                        subKey: makeSubKey("social", f.id),
                        kind: "social" as const,
                        id: f.id,
                        title: f.title,
                        unread: mutedSocialSet().has(f.id) ? 0 : Math.max(0, f.unreadCount || 0),
                        updatedAt: f.latestPublishedTs ?? f.updatedAt ?? 0,
                        rawFeed: f,
                      })),
                      sortMode(),
                      subscriptionOrder()[branchBucketKey("social")]
                    )
                  );
                  return (
                    <View class="gap-[1px]">
                      <View class="flex-row items-center gap-1 pl-4 pr-2 py-[2.5px] rounded-lg hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
                        <View
                          onPress={() => toggleSocialBucket(key())}
                          role="button"
                          style={{ cursor: "pointer" }}
                          class="w-4 h-4 items-center justify-center rounded hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                        >
                          <Ico
                            icon={isSocialBucketExpanded(key()) ? ChevronDown : ChevronRight}
                            size={10}
                            class="text-muted-foreground"
                          />
                        </View>
                        <View
                          testID={`sidebar-social-platform-${bucket().pid}`}
                          onPress={() =>
                            void selectChannel({
                              mode: "social",
                              platform: bucket().pid,
                              label: bucket().badge.label,
                            })
                          }
                          role="button"
                          style={{ cursor: "pointer" }}
                          class={
                            activePlat()
                              ? "flex-1 flex-row items-center justify-between gap-2 rounded-md bg-accent px-1.5 py-0.5"
                              : "flex-1 flex-row items-center justify-between gap-2 rounded-md px-1.5 py-0.5"
                          }
                        >
                          <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
                            <PlatformIcon platform={bucket().pid} size={13.5} variant="badge" />
                            <Text
                              class={
                                activePlat()
                                  ? "text-[12px] font-medium text-foreground line-clamp-1"
                                  : "text-[12px] text-muted-foreground line-clamp-1"
                              }
                            >
                              {bucket().badge.label}
                            </Text>
                          </View>
                          <Text class="text-[10.5px] text-muted-foreground/75">
                            {bucket().unread > 0
                              ? String(bucket().unread)
                              : String(bucket().feeds.length)}
                          </Text>
                        </View>
                      </View>
                      <If when={isSocialBucketExpanded(key())}>
                        <Each of={bucketMembers()}>
                          {(m) => (
                            <SubMemberRow
                              member={m()}
                              bucket={branchBucketKey("social")}
                              currentGroup={m().rawFeed?.groupName?.trim() || ""}
                              paddingLeft={34}
                              draggable={false}
                            />
                          )}
                        </Each>
                      </If>
                    </View>
                  );
                }}
              </Each>
            </If>

            <If when={socialSidebarView() === "group"}>
              <Each of={socialTopicBuckets()}>
                {(bucket) => {
                  const key = () => `grp:${bucket().name}`;
                  const bucketMembers = computed<SidebarMember[]>(() =>
                    sortSidebarItems(
                      bucket().feeds.map((f) => ({
                        subKey: makeSubKey("social", f.id),
                        kind: "social" as const,
                        id: f.id,
                        title: f.title,
                        unread: mutedSocialSet().has(f.id) ? 0 : Math.max(0, f.unreadCount || 0),
                        updatedAt: f.latestPublishedTs ?? f.updatedAt ?? 0,
                        rawFeed: f,
                      })),
                      sortMode(),
                      subscriptionOrder()[branchBucketKey("social")]
                    )
                  );
                  return (
                    <View class="gap-[1px]">
                      <View
                        onPress={() => toggleSocialBucket(key())}
                        role="button"
                        style={{ cursor: "pointer" }}
                        class="flex-row items-center justify-between gap-2 pl-5 pr-2 py-1 rounded-lg hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                      >
                        <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
                          <Ico
                            icon={isSocialBucketExpanded(key()) ? ChevronDown : ChevronRight}
                            size={10}
                            class="text-muted-foreground"
                          />
                          <Ico icon={Folder} size={12.5} class="text-muted-foreground" />
                          <Text class="text-[12px] text-muted-foreground line-clamp-1">
                            {bucket().name}
                          </Text>
                        </View>
                        <Text class="text-[10.5px] text-muted-foreground/75">
                          {bucket().unread > 0
                            ? String(bucket().unread)
                            : String(bucket().feeds.length)}
                        </Text>
                      </View>
                      <If when={isSocialBucketExpanded(key())}>
                        <Each of={bucketMembers()}>
                          {(m) => (
                            <SubMemberRow
                              member={m()}
                              bucket={branchBucketKey("social")}
                              currentGroup={m().rawFeed?.groupName?.trim() || ""}
                              paddingLeft={34}
                              draggable={false}
                            />
                          )}
                        </Each>
                      </If>
                    </View>
                  );
                }}
              </Each>
            </If>

            <If when={socialSidebarView() === "people"}>
              <Each of={orderedSocialMembers()}>
                {(m) => (
                  <SubMemberRow
                    member={m()}
                    bucket={branchBucketKey("social")}
                    currentGroup={m().rawFeed?.groupName?.trim() || ""}
                    paddingLeft={22}
                  />
                )}
              </Each>
            </If>
          </View>
        </If>
      </If>

      {/* Branch 4: 频道与播客 */}
      <View
        ref={registerTarget("branch:show", {
          targetKind: "branch",
          subKind: "show",
          bucket: branchBucketKey("show"),
        })}
        onPress={() => mediaTreeOpen.update((v) => !v)}
        onContextMenu={(e) =>
          void Menu.popup(
            [
              {
                label: "批量管理「频道与播客」订阅…",
                onSelect: () => openSubscriptionManager({ tab: "subscriptions", kind: "show" }),
              },
            ],
            e.pagePosition
          )
        }
        role="button"
        style={{ minHeight: 27, paddingLeft: 6, cursor: "pointer" }}
        class={
          isUngroupDropTarget(branchBucketKey("show"))
            ? "flex-row items-center justify-between gap-1 rounded-lg bg-sip-dot/12 border border-sip-dot/50 pr-2 py-[3px]"
            : "flex-row items-center justify-between gap-1 rounded-lg border border-transparent pr-2 py-[3px] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
        }
      >
        <View class="flex-row items-center gap-1.5 min-w-0">
          <View class="w-4 h-4 items-center justify-center">
            <Ico
              icon={mediaTreeOpen() ? ChevronDown : ChevronRight}
              size={10}
              class="text-muted-foreground/80"
            />
          </View>
          <Ico icon={Headphones} size={13} class="text-muted-foreground" />
          <Text class="text-[12.5px] leading-[18px] font-medium text-muted-foreground">
            频道与播客
          </Text>
        </View>
        <Text class="text-[10.5px] text-muted-foreground/65">
          {subscribedShows().length || ""}
        </Text>
      </View>
      <If when={mediaTreeOpen()}>
        <View class="gap-[1px] pb-0.5">
          <BranchRow
            label="全部音视频"
            icon={Tv}
            active={() => {
              const ch = activeChannel();
              return ch.mode === "media" && !ch.showId;
            }}
            onPress={() => void selectChannel({ mode: "media", label: "全部音视频" })}
          />
          <Each of={orderedShows()}>
            {(m) => {
              let curGroup = "";
              for (const f of feedFolders()) {
                if (groupIndex().get(f)?.shows.some((s) => s.id === m().id)) {
                  curGroup = f;
                  break;
                }
              }
              return (
                <SubMemberRow
                  member={m()}
                  bucket={branchBucketKey("show")}
                  currentGroup={curGroup}
                  paddingLeft={22}
                />
              );
            }}
          </Each>
        </View>
      </If>

      {/* Branch 5: 本地文件夹 (Multi-folder Obsidian / Markdown vaults) */}
      <View
        ref={registerTarget("branch:obsidian", {
          targetKind: "branch",
          subKind: "obsidian",
          bucket: branchBucketKey("obsidian"),
        })}
        onContextMenu={(e) =>
          void Menu.popup(
            [
              { label: "添加本地 / Obsidian 文件夹…", onSelect: () => showFolderDialog() },
              {
                label: "刷新全部本地文件夹",
                onSelect: () => void rescanObsidianSource(),
              },
              {
                label: "管理本地文件夹…",
                onSelect: () => openSubscriptionManager({ tab: "subscriptions", kind: "obsidian" }),
              },
            ],
            e.pagePosition
          )
        }
        style={{ minHeight: 27, paddingLeft: 6 }}
        class={
          isUngroupDropTarget(branchBucketKey("obsidian"))
            ? "flex-row items-center justify-between gap-1 rounded-lg bg-sip-dot/12 border border-sip-dot/50 pr-2 py-[3px]"
            : "flex-row items-center justify-between gap-1 rounded-lg border border-transparent pr-2 py-[3px] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
        }
      >
        <View
          testID="sidebar-local-branch"
          onPress={() => localTreeOverride.set(!isLocalTreeOpen())}
          role="button"
          style={{ cursor: "pointer" }}
          class="flex-1 flex-row items-center gap-1.5 min-w-0"
        >
          <View class="w-4 h-4 items-center justify-center">
            <Ico
              icon={isLocalTreeOpen() ? ChevronDown : ChevronRight}
              size={10}
              class="text-muted-foreground/80"
            />
          </View>
          <Ico icon={FolderSync} size={13} class="text-muted-foreground" />
          <Text class="text-[12.5px] leading-[18px] font-medium text-muted-foreground">
            本地文件夹
          </Text>
        </View>
        <View class="flex-row items-center gap-0.5" style={{ flexShrink: 0 }}>
          <View
            testID="sidebar-add-local-folder-btn"
            accessibilityLabel="添加本地文件夹"
            onPress={() => showFolderDialog()}
            role="button"
            style={{ cursor: "pointer" }}
            class="w-5 h-5 items-center justify-center rounded hover:bg-accent active:opacity-75"
          >
            <Ico icon={Plus} size={11.5} class="text-muted-foreground/70" />
          </View>
          <If when={obsidianSources().length > 0}>
            <Text class="text-[10.5px] text-muted-foreground/65 px-0.5">
              {String(obsidianSources().length)}
            </Text>
          </If>
        </View>
      </View>
      <If when={isLocalTreeOpen()}>
        <View class="gap-[1px] pb-0.5">
          <If
            when={orderedObsidian().length > 0}
            else={
              <View
                onPress={() => showFolderDialog()}
                role="button"
                style={{ cursor: "pointer" }}
                class="ml-5 mr-2 my-1 rounded-md border border-dashed border-border px-2.5 py-1.5 hover:bg-accent"
              >
                <Text class="text-[11px] text-muted-foreground">
                  + 添加 Obsidian / Markdown 文件夹
                </Text>
              </View>
            }
          >
            <Each of={orderedObsidian()}>
              {(m) => (
                <SubMemberRow
                  member={m()}
                  bucket={branchBucketKey("obsidian")}
                  currentGroup={m().rawObsidian?.groupName?.trim() || ""}
                  paddingLeft={22}
                />
              )}
            </Each>
          </If>
        </View>
      </If>

      {/* Floating Drag Ghost */}
      <If when={activeDrag()}>
        <Overlay
          anchor={{ x: dragCursor().x + 14, y: dragCursor().y - 12 }}
          placement="bottom"
          align="start"
        >
          <View
            style={{ pointerEvents: "none" }}
            class="rounded-lg border border-border bg-card px-2.5 py-1 shadow-md"
          >
            <Text class="text-[11.5px] font-medium text-foreground">{dragGhostText()}</Text>
          </View>
        </Overlay>
      </If>
    </View>
  );
}

function BranchRow(p: {
  testID?: string;
  label: string;
  icon: string;
  active: () => boolean;
  onPress: () => void;
}) {
  return (
    <View
      testID={p.testID}
      onPress={p.onPress}
      role="button"
      style={{ minHeight: 25.5, paddingLeft: 22, cursor: "pointer" }}
      class={
        p.active()
          ? "flex-row items-center gap-1.5 rounded-lg bg-muted border border-transparent pr-2 py-[2.5px]"
          : "flex-row items-center gap-1.5 rounded-lg border border-transparent pr-2 py-[2.5px] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
      }
    >
      <View style={{ flexShrink: 0, width: 15 }} class="items-center justify-center">
        <Ico
          icon={p.icon}
          size={12.5}
          class={p.active() ? SIP_ACCENT.text : "text-muted-foreground/85"}
        />
      </View>
      <Text
        class={
          p.active()
            ? "line-clamp-1 text-[12px] leading-[17px] font-medium text-foreground flex-1 min-w-0"
            : "line-clamp-1 text-[12px] leading-[17px] text-muted-foreground flex-1 min-w-0"
        }
      >
        {p.label}
      </Text>
    </View>
  );
}
