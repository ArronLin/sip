/**
 * [INPUT]: depends on nsh (computed, signal)
 * [OUTPUT]: exports createKeyedRecordStore and replaceRecordEntries for fine-grained per-ID reactive subscriptions without whole-map fan-out
 * [POS]: Store performance utility inspired by Orca's per-ID subscription architecture for large subtitle/article/task collections
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { computed, signal } from "nsh";

/**
 * Immutably updates only changed keys in a string-keyed record, preserving object identity when unchanged.
 */
export function replaceRecordEntries<T>(
  prev: Record<string, T>,
  patch: Record<string, T | undefined>,
  equals: (a: T | undefined, b: T | undefined) => boolean = Object.is,
): { next: Record<string, T>; changedKeys: string[] } {
  const changedKeys: string[] = [];
  let next: Record<string, T> | null = null;
  for (const key of Object.keys(patch)) {
    const incoming = patch[key];
    const existing = prev[key];
    if (equals(existing, incoming)) continue;
    if (!next) next = { ...prev };
    if (incoming === undefined) {
      delete next[key];
    } else {
      next[key] = incoming;
    }
    changedKeys.push(key);
  }
  return { next: next ?? prev, changedKeys };
}

/**
 * Keyed reactive store where each ID maintains its own signal so updating one entry
 * never triggers recomputation in subscribers of sibling entries.
 */
export function createKeyedRecordStore<T>(
  equals: (a: T | undefined, b: T | undefined) => boolean = Object.is,
) {
  const entrySignals = new Map<string, ReturnType<typeof signal<T | undefined>>>();
  const keysSignal = signal<string[]>([]);

  function getOrCreate(id: string) {
    let s = entrySignals.get(id);
    if (!s) {
      s = signal<T | undefined>(undefined);
      entrySignals.set(id, s);
    }
    return s;
  }

  return {
    get(id: string | null | undefined): T | undefined {
      if (!id) return undefined;
      return getOrCreate(id)();
    },
    useEntry(idGetter: () => string | null | undefined) {
      return computed(() => {
        const id = idGetter();
        return id ? getOrCreate(id)() : undefined;
      });
    },
    set(id: string, value: T) {
      const s = getOrCreate(id);
      const had = s() !== undefined;
      if (equals(s(), value)) return false;
      s.set(value);
      if (!had) {
        keysSignal.set([...keysSignal(), id]);
      }
      return true;
    },
    patchMany(entries: Record<string, T | undefined>): string[] {
      const changed: string[] = [];
      let keysDirty = false;
      const keySet = new Set(keysSignal());
      for (const [id, value] of Object.entries(entries)) {
        const s = getOrCreate(id);
        if (equals(s(), value)) continue;
        s.set(value);
        changed.push(id);
        if (value === undefined) {
          if (keySet.delete(id)) keysDirty = true;
        } else if (!keySet.has(id)) {
          keySet.add(id);
          keysDirty = true;
        }
      }
      if (keysDirty) keysSignal.set([...keySet]);
      return changed;
    },
    delete(id: string) {
      const s = entrySignals.get(id);
      if (!s || s() === undefined) return false;
      s.set(undefined);
      keysSignal.set(keysSignal().filter((k) => k !== id));
      return true;
    },
    keys: keysSignal,
    clear() {
      for (const s of entrySignals.values()) {
        if (s() !== undefined) s.set(undefined);
      }
      keysSignal.set([]);
    },
  };
}
