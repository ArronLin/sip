/**
 * [INPUT]: depends on signal from "nsh"
 * [OUTPUT]: exports auxiliaryModelHealth tracker (config vs runtime sliding-window failure tracking, 3-fail warn, 5-fail 60s cooldown, auto-recovery on success) and resolveLightestEffort helper
 * [POS]: Shared background AI health monitor consumed by appStore background translation queues and SettingsAiScenarios health notice
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { signal } from "nsh";

export type AuxiliaryTaskId =
  | "titleTranslate"
  | "bilingualArticle"
  | "subtitleTranslate"
  | "smartChapters"
  | "hnSummary";

export type AuxiliaryHealthStatus = "healthy" | "degraded" | "paused";

export interface AuxiliaryTaskHealth {
  taskId: AuxiliaryTaskId;
  label: string;
  status: AuxiliaryHealthStatus;
  reason: string;
  isConfigError: boolean;
  recentFailures: number;
  recentTotal: number;
  cooldownUntilMs: number;
  updatedAtMs: number;
}

export const AUX_WINDOW_SIZE = 10;
export const AUX_WARN_FAILURES = 3;
export const AUX_PAUSE_FAILURES = 5;
export const AUX_COOLDOWN_MS = 60_000;

const TASK_LABELS: Record<AuxiliaryTaskId, string> = {
  titleTranslate: "标题自动翻译",
  bilingualArticle: "双语对照翻译",
  subtitleTranslate: "字幕批量翻译",
  smartChapters: "智能章节划分",
  hnSummary: "HN 讨论速读",
};

const DETERMINISTIC_CONFIG_RE =
  /(?:401|403|unauthorized|forbidden|invalid.?api.?key|api.?key.*(?:missing|invalid|required)|insufficient.?balance|quota.?exceeded|not.?configured|未配置|密钥无效|余额不足|权限不足)/i;

export function isDeterministicConfigError(errorMessage: string): boolean {
  return DETERMINISTIC_CONFIG_RE.test(errorMessage);
}

/**
 * Picks the lightest safe reasoning effort for lightweight background/auxiliary tasks:
 * prefers "low", then "medium", and intentionally avoids "minimal" which can fail on custom models.
 */
export function resolveLightestEffort(
  declaredEfforts: readonly string[] | undefined | null,
): string | undefined {
  if (!declaredEfforts || declaredEfforts.length === 0) return undefined;
  const normalized = declaredEfforts.map((e) => e.trim().toLowerCase());
  const lowIdx = normalized.indexOf("low");
  if (lowIdx >= 0) return declaredEfforts[lowIdx];
  const medIdx = normalized.indexOf("medium");
  if (medIdx >= 0) return declaredEfforts[medIdx];
  return undefined;
}

interface InternalTaskRecord {
  outcomes: boolean[]; // true = success, false = failure (sliding window of AUX_WINDOW_SIZE)
  health: AuxiliaryTaskHealth;
}

export interface AuxiliaryHealthMonitor {
  reportSuccess: (taskId: AuxiliaryTaskId, nowMs?: number) => AuxiliaryTaskHealth;
  reportFailure: (taskId: AuxiliaryTaskId, rawError: unknown, nowMs?: number) => AuxiliaryTaskHealth;
  isCoolingDown: (taskId: AuxiliaryTaskId, nowMs?: number) => boolean;
  getTaskHealth: (taskId: AuxiliaryTaskId) => AuxiliaryTaskHealth;
  getUnhealthyTasks: (nowMs?: number) => AuxiliaryTaskHealth[];
  resetTask: (taskId: AuxiliaryTaskId) => void;
  resetAll: () => void;
}

function defaultHealth(taskId: AuxiliaryTaskId): AuxiliaryTaskHealth {
  return {
    taskId,
    label: TASK_LABELS[taskId],
    status: "healthy",
    reason: "",
    isConfigError: false,
    recentFailures: 0,
    recentTotal: 0,
    cooldownUntilMs: 0,
    updatedAtMs: 0,
  };
}

export function createAuxiliaryHealthMonitor(
  onChange?: (unhealthy: AuxiliaryTaskHealth[]) => void,
): AuxiliaryHealthMonitor {
  const records = new Map<AuxiliaryTaskId, InternalTaskRecord>();

  function getOrCreate(taskId: AuxiliaryTaskId): InternalTaskRecord {
    let rec = records.get(taskId);
    if (!rec) {
      rec = { outcomes: [], health: defaultHealth(taskId) };
      records.set(taskId, rec);
    }
    return rec;
  }

  function emit(nowMs = Date.now()) {
    if (onChange) onChange(getUnhealthyTasks(nowMs));
  }

  function reportSuccess(taskId: AuxiliaryTaskId, nowMs = Date.now()): AuxiliaryTaskHealth {
    const rec = getOrCreate(taskId);
    rec.outcomes.push(true);
    if (rec.outcomes.length > AUX_WINDOW_SIZE) rec.outcomes.shift();
    const hadIssue = rec.health.status !== "healthy";
    rec.health = {
      ...defaultHealth(taskId),
      recentTotal: rec.outcomes.length,
      recentFailures: rec.outcomes.filter((ok) => !ok).length,
      updatedAtMs: nowMs,
    };
    if (hadIssue) emit(nowMs);
    return rec.health;
  }

  function reportFailure(
    taskId: AuxiliaryTaskId,
    rawError: unknown,
    nowMs = Date.now(),
  ): AuxiliaryTaskHealth {
    const rec = getOrCreate(taskId);
    const reason = String(rawError ?? "请求失败")
      .replace(/^Error:\s*/i, "")
      .trim()
      .slice(0, 180);
    rec.outcomes.push(false);
    if (rec.outcomes.length > AUX_WINDOW_SIZE) rec.outcomes.shift();
    const failures = rec.outcomes.filter((ok) => !ok).length;
    const isConfig = isDeterministicConfigError(reason);

    let status: AuxiliaryHealthStatus = "healthy";
    let cooldownUntilMs = 0;

    if (isConfig || failures >= AUX_PAUSE_FAILURES) {
      status = "paused";
      cooldownUntilMs = nowMs + AUX_COOLDOWN_MS;
    } else if (failures >= AUX_WARN_FAILURES) {
      status = "degraded";
    }

    rec.health = {
      taskId,
      label: TASK_LABELS[taskId],
      status,
      reason: reason || "请求失败",
      isConfigError: isConfig,
      recentFailures: failures,
      recentTotal: rec.outcomes.length,
      cooldownUntilMs,
      updatedAtMs: nowMs,
    };
    if (status !== "healthy") emit(nowMs);
    return rec.health;
  }

  function isCoolingDown(taskId: AuxiliaryTaskId, nowMs = Date.now()): boolean {
    const rec = records.get(taskId);
    if (!rec) return false;
    return rec.health.status === "paused" && nowMs < rec.health.cooldownUntilMs;
  }

  function getTaskHealth(taskId: AuxiliaryTaskId): AuxiliaryTaskHealth {
    return records.get(taskId)?.health ?? defaultHealth(taskId);
  }

  function getUnhealthyTasks(nowMs = Date.now()): AuxiliaryTaskHealth[] {
    const list: AuxiliaryTaskHealth[] = [];
    for (const rec of records.values()) {
      if (rec.health.status === "healthy") continue;
      list.push({
        ...rec.health,
        cooldownUntilMs: rec.health.cooldownUntilMs > nowMs ? rec.health.cooldownUntilMs : 0,
      });
    }
    return list;
  }

  function resetTask(taskId: AuxiliaryTaskId) {
    records.delete(taskId);
    emit();
  }

  function resetAll() {
    records.clear();
    emit();
  }

  return {
    reportSuccess,
    reportFailure,
    isCoolingDown,
    getTaskHealth,
    getUnhealthyTasks,
    resetTask,
    resetAll,
  };
}

/** Reactive list of currently degraded or paused background AI tasks for Settings UI. */
export const unhealthyAuxiliaryTasks = signal<AuxiliaryTaskHealth[]>([]);

export const auxiliaryModelHealth = createAuxiliaryHealthMonitor((unhealthy) => {
  unhealthyAuxiliaryTasks.set(unhealthy);
});
