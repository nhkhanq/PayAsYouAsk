export type PendingEntry<T> = { readonly expiresAtMs: number; readonly value: T };

export type PendingChallenges<T> = {
  readonly get: (key: string, nowMs: number) => PendingEntry<T> | undefined;
  /** False when full of unexpired entries: a new key is refused rather than an old one dropped. */
  readonly set: (key: string, entry: PendingEntry<T>, nowMs: number) => boolean;
  readonly delete: (key: string) => void;
};

export function createPendingChallenges<T>(options: {
  readonly maxEntries: number;
}): PendingChallenges<T> {
  const entries = new Map<string, PendingEntry<T>>();
  const prune = (nowMs: number): void => {
    for (const [key, entry] of entries) {
      if (entry.expiresAtMs <= nowMs) entries.delete(key);
    }
  };
  return {
    get(key, nowMs) {
      const entry = entries.get(key);
      if (entry === undefined || entry.expiresAtMs > nowMs) return entry;
      entries.delete(key);
      return undefined;
    },
    set(key, entry, nowMs) {
      if (!entries.has(key) && entries.size >= options.maxEntries) prune(nowMs);
      if (!entries.has(key) && entries.size >= options.maxEntries) return false;
      entries.set(key, entry);
      return true;
    },
    delete: (key) => {
      entries.delete(key);
    },
  };
}
