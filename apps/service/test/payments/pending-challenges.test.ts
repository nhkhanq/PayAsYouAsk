import { describe, expect, it } from "vitest";
import { createPendingChallenges } from "#src/payments/pending-challenges.ts";

const NOW_MS = 1_000_000;

describe("createPendingChallenges", () => {
  it("returns a stored entry until it expires, then forgets it", () => {
    const pending = createPendingChallenges<string>({ maxEntries: 10 });
    expect(pending.set("key", { expiresAtMs: NOW_MS + 5, value: "challenge" }, NOW_MS)).toBe(true);
    expect(pending.get("key", NOW_MS + 4)?.value).toBe("challenge");
    expect(pending.get("key", NOW_MS + 5)).toBeUndefined();
  });

  it("refuses a new key once full of unexpired entries, and accepts it after they expire", () => {
    const pending = createPendingChallenges<string>({ maxEntries: 1 });
    pending.set("first", { expiresAtMs: NOW_MS + 5, value: "a" }, NOW_MS);
    expect(pending.set("second", { expiresAtMs: NOW_MS + 5, value: "b" }, NOW_MS)).toBe(false);
    expect(pending.set("first", { expiresAtMs: NOW_MS + 5, value: "c" }, NOW_MS)).toBe(true);
    expect(pending.set("second", { expiresAtMs: NOW_MS + 9, value: "b" }, NOW_MS + 5)).toBe(true);
  });

  it("deletes an entry", () => {
    const pending = createPendingChallenges<string>({ maxEntries: 10 });
    pending.set("key", { expiresAtMs: NOW_MS + 5, value: "a" }, NOW_MS);
    pending.delete("key");
    expect(pending.get("key", NOW_MS)).toBeUndefined();
  });
});
