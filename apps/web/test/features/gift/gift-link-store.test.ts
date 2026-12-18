import { formatVoucherCode, VOUCHER_BYTES } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import {
  createGiftLinkStore,
  GIFT_LINKS_KEPT,
  GIFT_LINKS_STORAGE_NAME,
  type SavedGiftLink,
} from "#src/features/gift/gift-link-store.ts";

const codeOf = (seed: number): string =>
  formatVoucherCode(Uint8Array.from({ length: VOUCHER_BYTES }, (_, index) => (seed + index) % 256));

const linkOf = (seed: number): SavedGiftLink => ({
  giftCode: codeOf(seed),
  voucherEnding: "F112",
  madeAtMs: seed,
  expiresAtMs: seed + 100,
});

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => {
      items.clear();
    },
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

describe("gift links kept on this device", () => {
  it("keeps each link made, newest first, across loads", () => {
    const storage = memoryStorage();
    const store = createGiftLinkStore(() => storage);
    expect(store.load()).toEqual([]);
    expect(store.add(linkOf(1))).toBe(true);
    expect(store.add(linkOf(2))).toBe(true);
    expect(createGiftLinkStore(() => storage).load()).toEqual([linkOf(2), linkOf(1)]);
  });

  it("forgets one link and keeps the others", () => {
    const storage = memoryStorage();
    const store = createGiftLinkStore(() => storage);
    store.add(linkOf(1));
    store.add(linkOf(2));
    expect(store.forget(codeOf(2))).toBe(true);
    expect(store.load()).toEqual([linkOf(1)]);
  });

  it(`keeps the newest ${String(GIFT_LINKS_KEPT)} only`, () => {
    const storage = memoryStorage();
    const store = createGiftLinkStore(() => storage);
    for (let seed = 0; seed < GIFT_LINKS_KEPT + 2; seed += 1) store.add(linkOf(seed));
    const kept = store.load();
    expect(kept).toHaveLength(GIFT_LINKS_KEPT);
    expect(kept[0]).toEqual(linkOf(GIFT_LINKS_KEPT + 1));
  });

  it("drops entries that are not a gift link, and starts empty on a corrupted value", () => {
    const storage = memoryStorage();
    storage.setItem(
      GIFT_LINKS_STORAGE_NAME,
      JSON.stringify({
        version: 1,
        links: [linkOf(1), { ...linkOf(2), giftCode: "PAYA-1234" }, { giftCode: codeOf(3) }],
      }),
    );
    expect(createGiftLinkStore(() => storage).load()).toEqual([linkOf(1)]);
    storage.setItem(GIFT_LINKS_STORAGE_NAME, "{not json");
    expect(createGiftLinkStore(() => storage).load()).toEqual([]);
  });

  it("answers false when the browser refuses to store", () => {
    const refusing = memoryStorage();
    refusing.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
    expect(createGiftLinkStore(() => refusing).add(linkOf(1))).toBe(false);
  });
});
