import { creditAccountId, parseCreditKey } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import {
  CREDIT_KEY_STORAGE_NAME,
  createCreditKeyStore,
} from "#src/features/credit/credit-key-store.ts";

function fakeStorage(initial?: string): Storage {
  const items = new Map<string, string>();
  if (initial !== undefined) items.set(CREDIT_KEY_STORAGE_NAME, initial);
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

const bytes = (fill: number) => (length: number) => new Uint8Array(length).fill(fill);
const OTHER_KEY = "B".repeat(42) + "A";

describe("credit key store", () => {
  it("creates one key on first use and returns the same key afterwards", () => {
    const storage = fakeStorage();
    const store = createCreditKeyStore(() => storage, bytes(7));
    expect(store.read()).toEqual({ ok: undefined });
    const created = store.readOrCreate();
    if (!("ok" in created)) throw new Error("expected a key");
    const parsed = parseCreditKey(created.ok.creditKey);
    if (!("ok" in parsed)) throw new Error("expected a canonical key");
    expect(created.ok.accountId).toBe(creditAccountId(parsed.ok));
    const again = createCreditKeyStore(() => storage, bytes(9)).readOrCreate();
    expect(again).toEqual(created);
  });

  it("refuses to replace an existing key on restore", () => {
    const storage = fakeStorage();
    const store = createCreditKeyStore(() => storage, bytes(7));
    const created = store.readOrCreate();
    expect(store.restore(OTHER_KEY)).toEqual({ refuse: "CREDIT_KEY_EXISTS" });
    expect(store.read()).toEqual(created);
  });

  it("restores a valid key on a device without one and refuses an invalid key", () => {
    const store = createCreditKeyStore(() => fakeStorage(), bytes(7));
    expect(store.restore("not a key")).toEqual({ refuse: "CREDIT_KEY_INVALID" });
    const restored = store.restore(` ${OTHER_KEY} `);
    expect("ok" in restored && restored.ok.creditKey).toBe(OTHER_KEY);
  });

  it("reports a stored value that is not a canonical key and does not overwrite it", () => {
    const storage = fakeStorage("garbled");
    const store = createCreditKeyStore(() => storage, bytes(7));
    expect(store.readOrCreate()).toEqual({ refuse: "CREDIT_KEY_UNREADABLE" });
    expect(store.restore(OTHER_KEY)).toEqual({ refuse: "CREDIT_KEY_UNREADABLE" });
    expect(storage.getItem(CREDIT_KEY_STORAGE_NAME)).toBe("garbled");
  });

  it("reports storage that throws as unavailable", () => {
    const store = createCreditKeyStore(() => {
      throw new Error("SecurityError");
    }, bytes(7));
    expect(store.readOrCreate()).toEqual({ refuse: "CREDIT_KEY_STORE_UNAVAILABLE" });
  });
});
