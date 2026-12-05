import { describe, expect, it } from "vitest";
import { createMemoryUsedTokenStore } from "#src/used-tokens.ts";

const NOW_MS = 1_000_000;
const EXPIRES_AT_MS = NOW_MS + 60_000;

describe("createMemoryUsedTokenStore", () => {
  it("refuses a second claim of the same token", () => {
    const store = createMemoryUsedTokenStore();
    expect(store.claim("a", EXPIRES_AT_MS, NOW_MS)).toBe(true);
    expect(store.claim("a", EXPIRES_AT_MS, NOW_MS)).toBe(false);
    expect(store.isUsed("a")).toBe(true);
    expect(store.isUsed("b")).toBe(false);
  });

  it("refuses to claim a token whose expiry has passed, even one already served", () => {
    const store = createMemoryUsedTokenStore();
    expect(store.claim("fresh", NOW_MS, NOW_MS)).toBe(false);
    store.claim("a", NOW_MS + 10, NOW_MS);
    store.markServed("a");
    expect(store.claim("a", NOW_MS + 10, NOW_MS + 10)).toBe(false);
  });

  it("lets a released claim be claimed again", () => {
    const store = createMemoryUsedTokenStore();
    store.claim("a", EXPIRES_AT_MS, NOW_MS);
    store.release("a");
    expect(store.isUsed("a")).toBe(false);
    expect(store.claim("a", EXPIRES_AT_MS, NOW_MS)).toBe(true);
  });

  it("keeps a served token used even after a release attempt", () => {
    const store = createMemoryUsedTokenStore();
    store.claim("a", EXPIRES_AT_MS, NOW_MS);
    store.markServed("a");
    store.release("a");
    expect(store.claim("a", EXPIRES_AT_MS, NOW_MS)).toBe(false);
  });

  it("prunes only entries past their expiry", () => {
    const store = createMemoryUsedTokenStore();
    store.claim("old", NOW_MS + 10, NOW_MS);
    store.markServed("old");
    store.claim("new", EXPIRES_AT_MS, NOW_MS);
    store.markServed("new");
    store.prune(NOW_MS + 10);
    expect(store.isUsed("old")).toBe(false);
    expect(store.isUsed("new")).toBe(true);
  });
});
