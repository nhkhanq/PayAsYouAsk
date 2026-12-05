export type UsedTokenStore = {
  readonly isUsed: (tokenId: string) => boolean;
  /** Atomic insert-if-absent; refuses a token past its expiry. */
  readonly claim: (tokenId: string, expiresAtMs: number, nowMs: number) => boolean;
  readonly markServed: (tokenId: string) => void;
  /** Undoes a claim that was not served, so the same token may be retried. */
  readonly release: (tokenId: string) => void;
  readonly prune: (nowMs: number) => void;
};

type Entry = { readonly expiresAtMs: number; isServed: boolean };

// In memory: a restart forgets served tokens, so one may be served again until it expires.
export function createMemoryUsedTokenStore(): UsedTokenStore {
  const entries = new Map<string, Entry>();
  const prune = (nowMs: number): void => {
    for (const [tokenId, entry] of entries) {
      if (entry.expiresAtMs <= nowMs) entries.delete(tokenId);
    }
  };
  return {
    isUsed: (tokenId) => entries.has(tokenId),
    claim(tokenId, expiresAtMs, nowMs) {
      // Refused before pruning: pruning would forget this very token and let it be claimed again.
      if (expiresAtMs <= nowMs) return false;
      prune(nowMs);
      if (entries.has(tokenId)) return false;
      entries.set(tokenId, { expiresAtMs, isServed: false });
      return true;
    },
    markServed(tokenId) {
      const entry = entries.get(tokenId);
      if (entry !== undefined) entry.isServed = true;
    },
    release(tokenId) {
      if (entries.get(tokenId)?.isServed === false) entries.delete(tokenId);
    },
    prune,
  };
}
