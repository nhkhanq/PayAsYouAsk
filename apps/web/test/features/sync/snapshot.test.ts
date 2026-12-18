import { describe, expect, it } from "vitest";
import {
  EMPTY_SNAPSHOT,
  emptyItems,
  fitSnapshot,
  mergeSnapshots,
  readSnapshot,
  syncedIdsOf,
  TOMBSTONE_KEEP_MS,
  type Snapshot,
  type SyncItem,
} from "#src/features/sync/snapshot.ts";

const NOW = 1_800_000_000_000;
const item = (id: string, at: number, text = id): SyncItem => ({ id, at, data: { text } });
const withChats = (chats: readonly SyncItem[], deleted: Record<string, number> = {}): Snapshot => ({
  v: 1,
  items: { ...emptyItems(), chats },
  deleted,
});

describe("mergeSnapshots", () => {
  it("keeps the newer copy of each item and lists what this device must take in", () => {
    const { merged, changes } = mergeSnapshots({
      local: { ...emptyItems(), chats: [item("a", 5, "mine"), item("b", 1, "old")] },
      remote: withChats([item("a", 3, "theirs"), item("b", 4, "new"), item("c", 2)]),
      synced: undefined,
      nowMs: NOW,
    });
    expect(merged.items.chats).toEqual([item("a", 5, "mine"), item("b", 4, "new"), item("c", 2)]);
    expect(changes.chats.put).toEqual([item("b", 4, "new"), item("c", 2)]);
    expect(changes.chats.remove).toEqual([]);
  });

  it("deletes everywhere an item synced before and since removed here", () => {
    const { merged, changes } = mergeSnapshots({
      local: emptyItems(),
      remote: withChats([item("a", 3)]),
      synced: { ...syncedIdsOf(EMPTY_SNAPSHOT), chats: ["a"] },
      nowMs: NOW,
    });
    expect(merged.items.chats).toEqual([]);
    expect(merged.deleted).toEqual({ "chats:a": NOW });
    expect(changes.chats.put).toEqual([]);
  });

  it("never deletes an item this device has not synced before", () => {
    const { merged, changes } = mergeSnapshots({
      local: emptyItems(),
      remote: withChats([item("a", 3)]),
      synced: undefined,
      nowMs: NOW,
    });
    expect(merged.items.chats).toEqual([item("a", 3)]);
    expect(changes.chats.put).toEqual([item("a", 3)]);
  });

  it("removes here an item deleted elsewhere, unless it changed here after", () => {
    const { merged, changes } = mergeSnapshots({
      local: { ...emptyItems(), chats: [item("a", NOW - 10), item("b", NOW + 1)] },
      remote: withChats([], { "chats:a": NOW - 5, "chats:b": NOW }),
      synced: undefined,
      nowMs: NOW,
    });
    expect(merged.items.chats).toEqual([item("b", NOW + 1)]);
    expect(changes.chats.remove).toEqual(["a"]);
  });

  it("forgets deletions older than the time they are kept", () => {
    const { merged } = mergeSnapshots({
      local: emptyItems(),
      remote: withChats([], { "chats:old": NOW - TOMBSTONE_KEEP_MS, "chats:new": NOW - 1 }),
      synced: undefined,
      nowMs: NOW,
    });
    expect(merged.deleted).toEqual({ "chats:new": NOW - 1 });
  });
});

describe("readSnapshot", () => {
  it("drops damaged items and refuses anything that is not a snapshot", () => {
    expect(readSnapshot({ v: 2, items: {} })).toBeUndefined();
    expect(readSnapshot("x")).toBeUndefined();
    const read = readSnapshot({
      v: 1,
      items: { chats: [item("a", 1), { id: "", at: 1 }, { id: "b", at: "1" }], projects: "x" },
      deleted: { "chats:z": 4, "chats:y": "no" },
    });
    expect(read).toEqual(withChats([item("a", 1)], { "chats:z": 4 }));
  });
});

describe("fitSnapshot", () => {
  it("drops the oldest apps first, then documents, then chats, and keeps workspaces", () => {
    const snapshot: Snapshot = {
      v: 1,
      items: {
        chats: [item("c1", 1), item("c2", 2)],
        workspaces: [item("w", 0)],
        documents: [item("d", 9)],
        projects: [item("p1", 8), item("p2", 3)],
      },
      deleted: {},
    };
    const count = (candidate: Snapshot): number =>
      Object.values(candidate.items).reduce((sum, items) => sum + items.length, 0);
    const fit = fitSnapshot(snapshot, count, 2);
    expect(fit.isCut).toBe(true);
    expect(fit.snapshot.items).toEqual({
      chats: [item("c2", 2)],
      workspaces: [item("w", 0)],
      documents: [],
      projects: [],
    });
    expect(fitSnapshot(snapshot, count, 99)).toEqual({ snapshot, isCut: false });
  });
});
