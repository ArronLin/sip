/**
 * [INPUT]: signal and Storage from "nsh", sipApi from "../api/client"
 * [OUTPUT]: exports labsUnlocked, labsFlags, unlockLabs, isLabEnabled, setLabEnabled, LAB_ITEMS (incl. bypassBlueskyFilter synced to native SQLite KV)
 * [POS]: Experimental features gate unlocked via 5-tap gesture in SettingsAboutPanel (mirrors SubCast labs.ts)
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { signal, Storage } from "nsh";
import { sipApi } from "../api/client";

const STORAGE_KEY = "sip.labs.v1";

export type LabFlagId = "costPreview" | "shadowCloudScore" | "bypassBlueskyFilter";

export interface LabItemMeta {
  id: LabFlagId;
  title: string;
  desc: string;
}

export const LAB_ITEMS: readonly LabItemMeta[] = [
  {
    id: "costPreview",
    title: "高耗时 AI 任务预估提示",
    desc: "在执行整篇精读、导读或深度画像前展示预估耗时与参考消耗。",
  },
  {
    id: "shadowCloudScore",
    title: "跟读云端识别增强",
    desc: "未下载本地语音模型时自动使用已配置的 DeepSeek / 云端 ASR 进行跟读打分。",
  },
  {
    id: "bypassBlueskyFilter",
    title: "关闭 Bluesky 过滤（测试模式）",
    desc: "绕过 Bluesky 搜索与预览的 NSFW 及中文严格匹配过滤，并在搜索结果标注原本命中的过滤规则。",
  },
] as const;

interface StoredLabs {
  unlocked: boolean;
  flags: Partial<Record<LabFlagId, boolean>>;
}

export const labsUnlocked = signal<boolean>(false);
export const labsFlags = signal<Partial<Record<LabFlagId, boolean>>>({ shadowCloudScore: true });

void Storage.getItem(STORAGE_KEY)
  .then((raw) => {
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<StoredLabs>;
    if (typeof parsed.unlocked === "boolean") labsUnlocked.set(parsed.unlocked);
    if (parsed.flags && typeof parsed.flags === "object") {
      const merged = { shadowCloudScore: true, ...parsed.flags };
      labsFlags.set(merged);
      if (typeof parsed.flags.bypassBlueskyFilter === "boolean") {
        void sipApi.setBlueskyFilterBypass(parsed.flags.bypassBlueskyFilter).catch(() => {});
      }
    }
  })
  .catch(() => {});

function persist(next: StoredLabs) {
  void Storage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => {});
}

export function unlockLabs() {
  labsUnlocked.set(true);
  persist({ unlocked: true, flags: labsFlags() });
}

export function isLabEnabled(id: LabFlagId): boolean {
  const val = labsFlags()[id];
  if (val !== undefined) return Boolean(val);
  return id === "shadowCloudScore";
}

export function setLabEnabled(id: LabFlagId, enabled: boolean) {
  const next = { ...labsFlags(), [id]: enabled };
  labsFlags.set(next);
  persist({ unlocked: labsUnlocked(), flags: next });
  if (id === "bypassBlueskyFilter") {
    void sipApi.setBlueskyFilterBypass(enabled).catch(() => {});
  }
}
