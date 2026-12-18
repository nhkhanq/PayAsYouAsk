import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createShareFiles,
  createShareStore,
  SHARE_ID_PATTERN,
  type ShareLimits,
  type StoredShare,
} from "#src/storage/share-store.ts";

const LIMITS: ShareLimits = {
  maxBytes: 100,
  ttlMs: 1000,
  maxShares: 3,
  maxTotalBytes: 1000,
  perClientPerHour: 2,
};

function storeAt(startMs = 0, limits: ShareLimits = LIMITS) {
  const clock = { nowMs: startMs };
  let counter = 0;
  const saved = new Map<string, StoredShare>();
  const store = createShareStore({
    limits,
    now: () => clock.nowMs,
    randomId: () => `share-id-${String((counter += 1)).padStart(13, "0")}`,
    files: {
      load: () => [...saved.values()],
      save: (share) => {
        saved.set(share.id, share);
      },
      remove: (id) => {
        saved.delete(id);
      },
    },
  });
  return { clock, store, saved };
}

describe("share store", () => {
  it("keeps a shared page until it expires, then forgets it and its file", () => {
    const { clock, store, saved } = storeAt();
    const put = store.put("<p>hi</p>", "client-a");
    expect(put).toEqual({ ok: { id: "share-id-0000000000001", expiresAtMs: 1000 } });
    expect(store.get("share-id-0000000000001")?.html).toBe("<p>hi</p>");
    expect(saved.size).toBe(1);
    clock.nowMs = 1000;
    expect(store.get("share-id-0000000000001")).toBeUndefined();
    expect(saved.size).toBe(0);
  });

  it("refuses a page above the size cap, counted in UTF-8 bytes", () => {
    const { store } = storeAt();
    expect(store.put("a".repeat(101), "c")).toEqual({ refuse: "SHARE_TOO_LARGE" });
    expect(store.put("ệ".repeat(34), "c")).toEqual({ refuse: "SHARE_TOO_LARGE" });
    expect("ok" in store.put("a".repeat(100), "c")).toBe(true);
  });

  it("limits how many pages one client shares in an hour", () => {
    const { clock, store } = storeAt(0, { ...LIMITS, ttlMs: 10 * 3_600_000, maxShares: 10 });
    expect("ok" in store.put("1", "client-a")).toBe(true);
    expect("ok" in store.put("2", "client-a")).toBe(true);
    expect(store.put("3", "client-a")).toEqual({ refuse: "SHARE_RATE_LIMITED" });
    expect("ok" in store.put("3", "client-b")).toBe(true);
    clock.nowMs = 3_600_000;
    expect("ok" in store.put("4", "client-a")).toBe(true);
  });

  it("refuses new pages while the store is full of unexpired ones", () => {
    const { clock, store } = storeAt(0, { ...LIMITS, perClientPerHour: 100 });
    for (const html of ["1", "2", "3"]) expect("ok" in store.put(html, "c")).toBe(true);
    expect(store.put("4", "c")).toEqual({ refuse: "SHARE_STORE_FULL" });
    clock.nowMs = 1000;
    expect("ok" in store.put("4", "c")).toBe(true);
  });

  it("refuses a page that would take all pages together above the total size", () => {
    const { clock, store } = storeAt(0, { ...LIMITS, maxTotalBytes: 150, perClientPerHour: 100 });
    expect(store.put("a".repeat(100), "c")).toHaveProperty("ok");
    expect(store.refusalOf("b".repeat(51), "c")).toBe("SHARE_STORE_FULL");
    expect(store.put("b".repeat(51), "c")).toEqual({ refuse: "SHARE_STORE_FULL" });
    expect(store.put("b".repeat(50), "c")).toHaveProperty("ok");
    clock.nowMs = 1000;
    expect(store.put("c".repeat(100), "c")).toHaveProperty("ok");
  });

  it("loads unexpired pages saved by an earlier run and drops expired ones", () => {
    const store = createShareStore({
      limits: LIMITS,
      now: () => 500,
      randomId: () => "unused-id-000000000000",
      files: {
        load: () => [
          { id: "kept-id-00000000000000", html: "kept", expiresAtMs: 900 },
          { id: "gone-id-00000000000000", html: "gone", expiresAtMs: 400 },
        ],
        save: () => undefined,
        remove: () => undefined,
      },
    });
    expect(store.get("kept-id-00000000000000")?.html).toBe("kept");
    expect(store.get("gone-id-00000000000000")).toBeUndefined();
  });

  it("makes ids that the share path pattern accepts", () => {
    expect(SHARE_ID_PATTERN.test("share-id-0000000000001")).toBe(true);
    expect(SHARE_ID_PATTERN.test("../etc/passwd")).toBe(false);
    expect(SHARE_ID_PATTERN.test("short")).toBe(false);
  });
});

describe("share files", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("saves, loads and removes each page as its own file, skipping unreadable ones", () => {
    const dir = mkdtempSync(join(tmpdir(), "shares-"));
    dirs.push(dir);
    const files = createShareFiles(dir);
    files.save({ id: "abcdefghijklmnopqrstuv", html: "<b>x</b>", expiresAtMs: 42 });
    writeFileSync(join(dir, "broken-id-000000000000.json"), "not json");
    writeFileSync(join(dir, "notes.txt"), "ignored");
    expect(files.load()).toEqual([
      { id: "abcdefghijklmnopqrstuv", html: "<b>x</b>", expiresAtMs: 42 },
    ]);
    files.remove("abcdefghijklmnopqrstuv");
    expect(readdirSync(dir).sort()).toEqual(["broken-id-000000000000.json", "notes.txt"]);
  });
});
