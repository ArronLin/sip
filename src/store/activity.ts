/**
 * [INPUT]: depends on nsh (computed, signal) and activeTasks / openEpisode from ./appStore
 * [OUTPUT]: exports ActivityEntry, clientActivityTasks, mergedActivities, runningActivityCount, failedActivityCount, activityCenterOpen, openActivityCenter, upsertClientActivity, trackClientActivity, dismissCompletedActivities
 * [POS]: Unified background task and "Needs You" inbox store aggregating Rust backend tasks and frontend async jobs
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, signal } from "nsh";
import { activeTasks, openEpisode } from "./appStore";

export type ActivityStatus = "running" | "done" | "error";

export interface ActivityEntry {
  id: string;
  kind: string;
  title: string;
  message: string;
  status: ActivityStatus;
  progress?: number;
  updatedAt: number;
  source: "backend" | "client";
  onOpen?: () => void;
  onRetry?: () => void;
}

export const activityCenterOpen = signal(false);
const clientTasks = signal<ActivityEntry[]>([]);
const dismissedBackendIds = signal<Record<string, number>>({});

export function openActivityCenter() {
  activityCenterOpen.set(true);
}

export function closeActivityCenter() {
  activityCenterOpen.set(false);
}

export function upsertClientActivity(entry: Omit<ActivityEntry, "source" | "updatedAt"> & { updatedAt?: number }) {
  const next: ActivityEntry = {
    ...entry,
    source: "client",
    updatedAt: entry.updatedAt ?? Date.now(),
  };
  const list = clientTasks().filter((it) => it.id !== next.id);
  clientTasks.set([next, ...list].slice(0, 30));
}

export async function trackClientActivity<T>(
  opts: {
    id: string;
    kind: string;
    title: string;
    runningMessage?: string;
    doneMessage?: string;
    onOpen?: () => void;
    onRetry?: () => void;
  },
  runner: () => Promise<T>,
): Promise<T> {
  upsertClientActivity({
    id: opts.id,
    kind: opts.kind,
    title: opts.title,
    message: opts.runningMessage ?? "进行中…",
    status: "running",
    onOpen: opts.onOpen,
    onRetry: opts.onRetry,
  });
  try {
    const res = await runner();
    upsertClientActivity({
      id: opts.id,
      kind: opts.kind,
      title: opts.title,
      message: opts.doneMessage ?? "已完成",
      status: "done",
      progress: 1,
      onOpen: opts.onOpen,
    });
    return res;
  } catch (err) {
    upsertClientActivity({
      id: opts.id,
      kind: opts.kind,
      title: opts.title,
      message: String(err),
      status: "error",
      onRetry: opts.onRetry,
    });
    throw err;
  }
}

export function dismissCompletedActivities() {
  clientTasks.set(clientTasks().filter((it) => it.status === "running"));
  const dismissed = { ...dismissedBackendIds() };
  for (const t of activeTasks()) {
    if (t.done) {
      dismissed[t.id] = t.updatedAt;
    }
  }
  dismissedBackendIds.set(dismissed);
}

function backendTaskTitle(kind: string): string {
  switch (kind) {
    case "transcribe":
      return "音视频转写";
    case "translate":
      return "字幕双语翻译";
    case "model":
      return "离线模型下载";
    default:
      return "后台任务";
  }
}

export const mergedActivities = computed<ActivityEntry[]>(() => {
  const dismissed = dismissedBackendIds();
  const backend: ActivityEntry[] = [];
  for (const t of activeTasks()) {
    if (t.done && dismissed[t.id] === t.updatedAt) continue;
    const status: ActivityStatus = !t.done ? "running" : t.error ? "error" : "done";
    let onOpen: (() => void) | undefined;
    if (t.id.startsWith("transcribe:") || t.id.startsWith("translate:")) {
      const epId = t.id.slice(t.id.indexOf(":") + 1);
      if (epId) {
        onOpen = () => {
          closeActivityCenter();
          void openEpisode(epId);
        };
      }
    }
    backend.push({
      id: `backend:${t.id}`,
      kind: t.kind,
      title: backendTaskTitle(t.kind),
      message: t.error || t.message || (status === "running" ? "处理中…" : "已完成"),
      status,
      progress: typeof t.progress === "number" ? t.progress : undefined,
      updatedAt: t.updatedAt || Date.now(),
      source: "backend",
      onOpen,
    });
  }
  const all = [...backend, ...clientTasks()];
  const rank = (s: ActivityStatus) => (s === "running" ? 0 : s === "error" ? 1 : 2);
  return all.sort((a, b) => rank(a.status) - rank(b.status) || b.updatedAt - a.updatedAt);
});

export const runningActivityCount = computed(
  () => mergedActivities().filter((it) => it.status === "running").length,
);

export const failedActivityCount = computed(
  () => mergedActivities().filter((it) => it.status === "error").length,
);
