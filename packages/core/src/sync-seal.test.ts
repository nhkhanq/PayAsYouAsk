import { utf8ToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import {
  openSnapshot,
  sealSnapshot,
  SYNC_ID_PATTERN,
  SYNC_TOKEN_PATTERN,
  SyncInputError,
  syncIdOfToken,
  syncKeysOf,
} from "#src/sync-seal.ts";

const nodeKey = (fill: number): Uint8Array => new Uint8Array(32).fill(fill);
const NONCE = new Uint8Array(24).fill(7);
const SNAPSHOT = utf8ToBytes('{"chats":[]}');

describe("sync keys", () => {
  it("are the same for the same node key and differ for another", () => {
    const a = syncKeysOf(nodeKey(1));
    expect(syncKeysOf(nodeKey(1))).toEqual(a);
    const b = syncKeysOf(nodeKey(2));
    expect(b.syncId).not.toBe(a.syncId);
    expect(b.token).not.toBe(a.token);
  });

  it("give a token the service can turn into the id, but not into the seal key", () => {
    const keys = syncKeysOf(nodeKey(1));
    expect(keys.token).toMatch(SYNC_TOKEN_PATTERN);
    expect(keys.syncId).toMatch(SYNC_ID_PATTERN);
    expect(syncIdOfToken(keys.token)).toBe(keys.syncId);
  });

  it("refuse a node key that is not 32 bytes, and a malformed token", () => {
    expect(() => syncKeysOf(new Uint8Array(31))).toThrow(SyncInputError);
    expect(syncIdOfToken("short")).toBeUndefined();
    expect(syncIdOfToken("!".repeat(43))).toBeUndefined();
  });
});

describe("sealed snapshots", () => {
  it("open with the same node key on another device", () => {
    const sealed = sealSnapshot(syncKeysOf(nodeKey(1)).sealKey, SNAPSHOT, NONCE);
    expect(openSnapshot(syncKeysOf(nodeKey(1)).sealKey, sealed)).toEqual(SNAPSHOT);
  });

  it("do not open with another key, with any byte changed, or cut short", () => {
    const { sealKey } = syncKeysOf(nodeKey(1));
    const sealed = sealSnapshot(sealKey, SNAPSHOT, NONCE);
    expect(openSnapshot(syncKeysOf(nodeKey(2)).sealKey, sealed)).toBeUndefined();
    for (const at of [0, 4, 10, sealed.length - 1]) {
      const changed = Uint8Array.from(sealed);
      changed[at] = (changed[at] ?? 0) ^ 1;
      expect(openSnapshot(sealKey, changed)).toBeUndefined();
    }
    expect(openSnapshot(sealKey, sealed.subarray(0, 20))).toBeUndefined();
  });

  it("refuse a nonce that is not 24 bytes", () => {
    expect(() =>
      sealSnapshot(syncKeysOf(nodeKey(1)).sealKey, SNAPSHOT, new Uint8Array(12)),
    ).toThrow(SyncInputError);
  });
});
