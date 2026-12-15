import { describe, expect, it } from "vitest";
import { createSpendingStore, SPENDING_STORAGE_NAME } from "#src/shared/spending/spending-store.ts";

const NOW_MS = 1_800_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;

function fakeStorage(initial?: string): Storage {
  const items = new Map<string, string>();
  if (initial !== undefined) items.set(SPENDING_STORAGE_NAME, initial);
  return {
    get length() {
      return items.size;
    },
    clear: () => {
      items.clear();
    },
    getItem: (name) => items.get(name) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (name) => {
      items.delete(name);
    },
    setItem: (name, value) => {
      items.set(name, value);
    },
  };
}

const spend = (id: string, atMs: number, isConfirmed = true) => ({
  id,
  model: "fast-chat",
  totalShannons: 1_530_000_000n,
  atMs,
  isConfirmed,
});

describe("spending store", () => {
  it("keeps limits and spends across a reload", () => {
    const storage = fakeStorage();
    const store = createSpendingStore(
      () => storage,
      () => NOW_MS,
    );
    const limits = {
      dailyShannons: 2_000_000_000n,
      perModelShannons: new Map([["fast-chat", 1n]]),
    };
    expect(store.saveLimits(limits)).toBe(true);
    expect(store.recordSpend(spend("a", NOW_MS, false))).toBe(true);
    expect(store.recordSpend(spend("a", NOW_MS))).toBe(true);
    const reloaded = createSpendingStore(
      () => storage,
      () => NOW_MS,
    ).load();
    expect(reloaded).toEqual({ limits, spends: [spend("a", NOW_MS)] });
  });

  it("forgets a spend by id and drops spends older than two days", () => {
    const storage = fakeStorage();
    const store = createSpendingStore(
      () => storage,
      () => NOW_MS,
    );
    store.recordSpend(spend("old", NOW_MS - 3 * DAY_MS));
    store.recordSpend(spend("a", NOW_MS));
    store.recordSpend(spend("b", NOW_MS));
    store.forgetSpend("a");
    expect(store.load()?.spends).toEqual([spend("b", NOW_MS)]);
  });

  it("reads an unreadable value as undefined, and only saving limits replaces it", () => {
    const storage = fakeStorage('{"version":1,"perModelShannons":[],"spends":[{"id":1}]}');
    const store = createSpendingStore(
      () => storage,
      () => NOW_MS,
    );
    expect(store.load()).toBeUndefined();
    expect(store.recordSpend(spend("a", NOW_MS))).toBe(false);
    expect(store.saveLimits({ perModelShannons: new Map() })).toBe(true);
    expect(store.load()).toEqual({ limits: { perModelShannons: new Map() }, spends: [] });
  });

  it("holds no limits in storage that cannot be used, and says a save failed", () => {
    const store = createSpendingStore(
      () => {
        throw new Error("storage blocked");
      },
      () => NOW_MS,
    );
    expect(store.load()).toEqual({ limits: { perModelShannons: new Map() }, spends: [] });
    expect(store.saveLimits({ perModelShannons: new Map() })).toBe(false);
  });
});
