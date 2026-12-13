/**
 * [INPUT]: sipApi 读取内置榜单，bookStore 提供本地书名。
 * [OUTPUT]: 共享静态书目和首屏排序。按当前窗口的搜索、主题和个人清单筛选。
 * [POS]: 书架和全局发现共用。只缓存静态数据，读取失败后允许重试。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed } from "nsh";
import { sipApi } from "../api/client";
import { books } from "../store/bookStore";
import type { HackerBookEntry } from "../types";

export type Ranking = "best" | "top" | "lindy" | "foryou" | "mine";
interface Topic {
  slug: string;
  name: string;
  en?: string;
  n?: number;
}
export interface Catalog {
  entries: HackerBookEntry[];
  best: HackerBookEntry[];
  topics: Topic[];
}

function best(entries: HackerBookEntry[]) {
  return entries
    .filter((b) => b.q != null)
    .sort((a, b) => (b.q ?? 0) - (a.q ?? 0) || (b.ru ?? 0) - (a.ru ?? 0))
    .slice(0, 50);
}

let catalogRequest: Promise<Catalog> | undefined;
export function loadCatalog() {
  if (!catalogRequest) {
    catalogRequest = Promise.all([sipApi.hackerbooksFetch("books"), sipApi.hackerbooksFetch("topics")])
      .then(([b, t]) => {
        if (!Array.isArray(b.data) || !Array.isArray(t.data)) throw new Error("内置书目格式错误");
        const entries = b.data as HackerBookEntry[];
        const topics = (t.data as Topic[]).filter((t) => t.slug !== "other").slice(0, 18);
        return { entries, topics, best: best(entries) };
      })
      .catch((error) => {
        catalogRequest = undefined;
        throw error;
      });
  }
  return catalogRequest;
}

export function visibleBooks(
  catalog: () => Catalog | null,
  sharedQuery: () => string,
  hbTopic: () => string,
  hbView: () => Ranking,
  hbLists: () => { want: string[]; read: string[] },
) {
  const localTitleSet = computed(() => {
    const s = new Set<string>();
    for (const b of books()) {
      s.add(b.title.toLowerCase().trim());
    }
    return s;
  });

  return computed(() => {
    const all = catalog()?.entries ?? [];
    const q = sharedQuery().trim().toLowerCase();
    const tp = hbTopic();
    const v = hbView();
    if (v === "best" && !q && !tp) return catalog()?.best ?? [];

    let pool = tp ? all.filter((b) => Array.isArray(b.tp) && b.tp.includes(tp)) : all.slice();

    if (q) {
      pool = pool.filter((b) => {
        const hay = `${b.t} ${b.tz || ""} ${(b.a || []).join(" ")}`.toLowerCase();
        return hay.includes(q);
      });
    }

    if (v === "mine") {
      const lists = hbLists();
      const mineSet = new Set([...lists.want, ...lists.read]);
      return pool.filter((b) => mineSet.has(b.id)).slice(0, 60);
    }
    if (v === "foryou") {
      const lists = hbLists();
      const seedIds = new Set([...lists.want, ...lists.read]);
      const topicScore = new Map<string, number>();
      const local = localTitleSet();
      for (const b of all) {
        const owned = local.has((b.t || "").toLowerCase()) || local.has((b.tz || "").toLowerCase());
        if (seedIds.has(b.id) || owned) {
          for (const slug of b.tp || []) topicScore.set(slug, (topicScore.get(slug) || 0) + 1);
        }
      }
      return pool
        .filter((b) => !seedIds.has(b.id))
        .sort((a, b) => {
          const sa = (a.tp || []).reduce((acc, s) => acc + (topicScore.get(s) || 0), 0);
          const sb = (b.tp || []).reduce((acc, s) => acc + (topicScore.get(s) || 0), 0);
          return sb - sa || (b.q ?? 0) - (a.q ?? 0);
        })
        .slice(0, 40);
    }
    if (v === "top") {
      return pool.sort((a, b) => (b.s ?? 0) - (a.s ?? 0) || (b.u ?? 0) - (a.u ?? 0)).slice(0, 50);
    }
    if (v === "lindy") {
      const cut = new Date().getFullYear() - 30;
      return pool
        .filter((b) => typeof b.y === "number" && b.y <= cut && (b.q ?? 0) > 0)
        .sort((a, b) => (b.q ?? 0) - (a.q ?? 0))
        .slice(0, 50);
    }
    return best(pool);
  });
}
