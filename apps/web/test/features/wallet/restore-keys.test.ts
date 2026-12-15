import type { NodeKeys } from "@payasyouask/core";
import type { StoredNode } from "@payasyouask/fiber";
import { beforeAll, describe, expect, it } from "vitest";
import { en } from "#src/shared/i18n/messages/en.ts";
import { RESERVED_DATABASE_PREFIXES } from "#src/shared/node/stored-node.ts";
import type { SetupRecord } from "#src/shared/node/setup-record.ts";
import type { BackupMark } from "#src/shared/node/backup-mark.ts";
import { createBackupFile } from "#src/features/wallet/key-backup-file.ts";
import {
  restoreFromBackupFile,
  restoreNodeKeys,
  type RestoreStore,
} from "#src/features/wallet/restore-keys.ts";

const SCRYPT_TIMEOUT_MS = 60_000;
const OLD_PREFIX = "payasyouask:testnet:old";
const NEW_PREFIX = "payasyouask:testnet:new";
const PASSWORD = "correct horse battery";
const CHANNEL = { channelId: `0x${"22".repeat(32)}`, peerPubkey: `02${"aa".repeat(32)}` };

const keysOf = (nodeByte: number, ckbByte: number): NodeKeys => ({
  nodeKey: new Uint8Array(32).fill(nodeByte),
  ckbKey: new Uint8Array(32).fill(ckbByte),
});

const SETUP: SetupRecord = {
  step: "transfer",
  txHash: `0x${"ab".repeat(32)}`,
  amountShannons: 15_000_000_000n,
  reserveShannons: 10_000_000_000n,
  valueUsdCents: 100n,
  isRateSimulated: true,
  resellerPubkey: `02${"aa".repeat(32)}`,
  resellerAddress: "/dns4/reseller.example/tcp/443/wss/p2p/QmPeer",
  startedAtMs: 1,
};

function memoryStore(initial: StoredNode | undefined, setup?: SetupRecord | Error) {
  const state: { node: StoredNode | undefined; mark: BackupMark | undefined; writes: string[] } = {
    node: initial,
    mark: undefined,
    writes: [],
  };
  const copy = (node: StoredNode): StoredNode => ({
    ...node,
    keys: { nodeKey: node.keys.nodeKey.slice(), ckbKey: node.keys.ckbKey.slice() },
  });
  const store: RestoreStore = {
    load: () => Promise.resolve(state.node && copy(state.node)),
    loadSetup: () => (setup instanceof Error ? Promise.reject(setup) : Promise.resolve(setup)),
    replaceNode(node, mark) {
      state.writes.push("replaceNode");
      state.node = copy(node);
      state.mark = mark;
      return Promise.resolve();
    },
    saveBackupMark(mark) {
      state.writes.push("saveBackupMark");
      state.mark = mark;
      return Promise.resolve();
    },
  };
  return { store, state };
}

const current = (knownChannels: StoredNode["knownChannels"] = []): StoredNode => ({
  keys: keysOf(1, 2),
  databasePrefix: OLD_PREFIX,
  knownChannels,
});

const restoring = keysOf(3, 4);
const holdsNothing = (): Promise<bigint> => Promise.resolve(0n);

describe("restoreNodeKeys", () => {
  it("saves new keys, prefix and mark, with no channels, in an empty store", async () => {
    const { store, state } = memoryStore(undefined);
    const result = await restoreNodeKeys({
      store,
      keys: restoring,
      newDatabasePrefix: () => NEW_PREFIX,
      readOnChainShannons: holdsNothing,
    });
    expect(result).toEqual({ ok: "RESTORED" });
    expect(state.node).toEqual({
      keys: keysOf(3, 4),
      databasePrefix: NEW_PREFIX,
      knownChannels: [],
    });
    expect(state.mark).toEqual({ databasePrefix: NEW_PREFIX });
    expect(state.writes).toEqual(["replaceNode"]);
  });

  it("replaces keys that hold nothing on chain and know no channel", async () => {
    const { store, state } = memoryStore(current());
    const reads: NodeKeys[] = [];
    const result = await restoreNodeKeys({
      store,
      keys: restoring,
      newDatabasePrefix: () => NEW_PREFIX,
      readOnChainShannons: (keys) => {
        reads.push(keys);
        return Promise.resolve(0n);
      },
    });
    expect(result).toEqual({ ok: "RESTORED" });
    expect(reads).toEqual([keysOf(1, 2)]);
    expect(state.node?.databasePrefix).toBe(NEW_PREFIX);
  });

  it("refuses RESTORE_CHANNEL_EXISTS when the browser's keys know a channel", async () => {
    const { store, state } = memoryStore(current([CHANNEL]));
    const result = await restoreNodeKeys({
      store,
      keys: restoring,
      newDatabasePrefix: () => NEW_PREFIX,
      readOnChainShannons: holdsNothing,
    });
    expect(result).toEqual({ refuse: "RESTORE_CHANNEL_EXISTS" });
    expect(state.writes).toEqual([]);
    expect(state.node).toEqual(current([CHANNEL]));
  });

  it.each<[string, SetupRecord]>([
    ["a transfer on its way", SETUP],
    ["a channel being opened", { ...SETUP, step: "channel", openAskedAtMs: 2 }],
  ])(
    "refuses RESTORE_SETUP_IN_PROGRESS with %s, though the keys hold nothing yet",
    async (_case, setup) => {
      const { store, state } = memoryStore(current(), setup);
      const result = await restoreNodeKeys({
        store,
        keys: restoring,
        newDatabasePrefix: () => NEW_PREFIX,
        readOnChainShannons: holdsNothing,
      });
      expect(result).toEqual({ refuse: "RESTORE_SETUP_IN_PROGRESS" });
      expect(state.writes).toEqual([]);
    },
  );

  it.each<[string, SetupRecord, string]>([
    [
      "a transfer not settled yet",
      { ...SETUP, isDiscarded: true },
      "RESTORE_SETUP_STOPPED_TRANSFER",
    ],
    [
      "an open not settled yet",
      { ...SETUP, step: "channel", openAskedAtMs: 2, isDiscarded: true },
      "RESTORE_SETUP_STOPPED_OPEN",
    ],
  ])("refuses a stopped setup with %s as %s", async (_case, setup, code) => {
    const { store, state } = memoryStore(current(), setup);
    const result = await restoreNodeKeys({
      store,
      keys: restoring,
      newDatabasePrefix: () => NEW_PREFIX,
      readOnChainShannons: holdsNothing,
    });
    expect(result).toEqual({ refuse: code });
    expect(state.writes).toEqual([]);
  });

  it("says money may be on its way only for a stopped transfer, never for a stopped open", () => {
    expect(en["restore.RESTORE_SETUP_STOPPED_TRANSFER"]).toContain("on its way");
    expect(en["restore.RESTORE_SETUP_STOPPED_OPEN"]).not.toContain("on its way");
    expect(en["clear.CLEAR_SETUP_STOPPED_TRANSFER"]).toContain("on its way");
    expect(en["clear.CLEAR_SETUP_STOPPED_OPEN"]).not.toContain("on its way");
  });

  it("restores once the node has settled a stopped open that left no channel", async () => {
    const settled: SetupRecord = { ...SETUP, step: "channel", isDiscarded: true };
    const { store } = memoryStore(current(), settled);
    const result = await restoreNodeKeys({
      store,
      keys: restoring,
      newDatabasePrefix: () => NEW_PREFIX,
      readOnChainShannons: holdsNothing,
    });
    expect(result).toEqual({ ok: "RESTORED" });
  });

  it("restores over a ready setup, whose channel the keys already know of", async () => {
    const ready: SetupRecord = { ...SETUP, step: "ready", channelId: `0x${"cd".repeat(32)}` };
    const { store } = memoryStore(current(), ready);
    const result = await restoreNodeKeys({
      store,
      keys: restoring,
      newDatabasePrefix: () => NEW_PREFIX,
      readOnChainShannons: holdsNothing,
    });
    expect(result).toEqual({ ok: "RESTORED" });
  });

  it("refuses RESTORE_FUNDS_UNKNOWN when the saved progress cannot be read", async () => {
    const { store, state } = memoryStore(current(), new Error("IndexedDB failed"));
    const result = await restoreNodeKeys({
      store,
      keys: restoring,
      newDatabasePrefix: () => NEW_PREFIX,
      readOnChainShannons: holdsNothing,
    });
    expect(result).toEqual({ refuse: "RESTORE_FUNDS_UNKNOWN" });
    expect(state.writes).toEqual([]);
  });

  it("refuses RESTORE_FUNDS_PRESENT when the browser's keys hold one shannon", async () => {
    const { store, state } = memoryStore(current());
    const result = await restoreNodeKeys({
      store,
      keys: restoring,
      newDatabasePrefix: () => NEW_PREFIX,
      readOnChainShannons: () => Promise.resolve(1n),
    });
    expect(result).toEqual({ refuse: "RESTORE_FUNDS_PRESENT" });
    expect(state.writes).toEqual([]);
  });

  it("refuses RESTORE_FUNDS_UNKNOWN when the balance cannot be read", async () => {
    const { store, state } = memoryStore(current());
    const result = await restoreNodeKeys({
      store,
      keys: restoring,
      newDatabasePrefix: () => NEW_PREFIX,
      readOnChainShannons: () => Promise.reject(new TypeError("no network")),
    });
    expect(result).toEqual({ refuse: "RESTORE_FUNDS_UNKNOWN" });
    expect(state.writes).toEqual([]);
  });

  it("only marks the backup when the browser already has these keys", async () => {
    const { store, state } = memoryStore(current([CHANNEL]));
    const result = await restoreNodeKeys({
      store,
      keys: keysOf(1, 2),
      newDatabasePrefix: () => NEW_PREFIX,
      readOnChainShannons: () => Promise.reject(new Error("must not be read")),
    });
    expect(result).toEqual({ ok: "ALREADY_THESE_KEYS" });
    expect(state.writes).toEqual(["saveBackupMark"]);
    expect(state.mark).toEqual({ databasePrefix: OLD_PREFIX });
  });

  it.each([OLD_PREFIX, ...RESERVED_DATABASE_PREFIXES])(
    "never reuses the prefix %s",
    async (prefix) => {
      const { store, state } = memoryStore(current());
      const restore = restoreNodeKeys({
        store,
        keys: restoring,
        newDatabasePrefix: () => prefix,
        readOnChainShannons: holdsNothing,
      });
      await expect(restore).rejects.toMatchObject({ code: "RESTORE_PREFIX_REUSED" });
      expect(state.writes).toEqual([]);
    },
  );
});

describe("restoreFromBackupFile", () => {
  let backup: Uint8Array;

  beforeAll(async () => {
    const made = await createBackupFile({
      keys: keysOf(3, 4),
      password: PASSWORD,
      passwordAgain: PASSWORD,
    });
    if (!("ok" in made)) throw new Error("expected a backup");
    backup = made.ok;
  }, SCRYPT_TIMEOUT_MS);

  function steps() {
    const order: string[] = [];
    return {
      order,
      stopNode: () => {
        order.push("stop");
        return Promise.resolve();
      },
      lockStore: () => {
        order.push("lock");
        return Promise.resolve({ ok: { release: () => order.push("release") } });
      },
    };
  }

  it(
    "refuses a wrong password before the node is stopped",
    async () => {
      const { store, state } = memoryStore(current());
      const { order, stopNode, lockStore } = steps();
      const result = await restoreFromBackupFile({
        bytes: backup,
        password: `${PASSWORD}!`,
        store,
        stopNode,
        lockStore,
        newDatabasePrefix: () => NEW_PREFIX,
        readOnChainShannons: holdsNothing,
      });
      expect(result).toEqual({ refuse: "BACKUP_UNREADABLE" });
      expect(order).toEqual([]);
      expect(state.writes).toEqual([]);
    },
    SCRYPT_TIMEOUT_MS,
  );

  it.each<[string, SetupRecord, string]>([
    ["a setup under way", SETUP, "RESTORE_SETUP_IN_PROGRESS"],
    ["a stopped transfer", { ...SETUP, isDiscarded: true }, "RESTORE_SETUP_STOPPED_TRANSFER"],
    [
      "a stopped open",
      { ...SETUP, step: "channel", openAskedAtMs: 2, isDiscarded: true },
      "RESTORE_SETUP_STOPPED_OPEN",
    ],
  ])(
    "refuses %s without stopping the node, so it keeps settling the setup",
    async (_case, setup, code) => {
      const { store, state } = memoryStore(current(), setup);
      const { order, stopNode, lockStore } = steps();
      const result = await restoreFromBackupFile({
        bytes: backup,
        password: PASSWORD,
        store,
        stopNode,
        lockStore,
        newDatabasePrefix: () => NEW_PREFIX,
        readOnChainShannons: holdsNothing,
      });
      expect(result).toEqual({ refuse: code });
      expect(order).toEqual([]);
      expect(state.writes).toEqual([]);
    },
    SCRYPT_TIMEOUT_MS,
  );

  it(
    "stops the node, holds the lock while replacing, and releases it on a refusal too",
    async () => {
      const restored = memoryStore(current());
      const first = steps();
      const input = {
        bytes: backup,
        password: PASSWORD,
        newDatabasePrefix: () => NEW_PREFIX,
        readOnChainShannons: holdsNothing,
      };
      const ok = await restoreFromBackupFile({ ...input, ...first, store: restored.store });
      expect(ok).toEqual({ ok: "RESTORED" });
      expect(first.order).toEqual(["stop", "lock", "release"]);
      expect(restored.state.node?.keys).toEqual(keysOf(3, 4));

      const refused = memoryStore(current([CHANNEL]));
      const second = steps();
      const no = await restoreFromBackupFile({ ...input, ...second, store: refused.store });
      expect(no).toEqual({ refuse: "RESTORE_CHANNEL_EXISTS" });
      expect(second.order).toEqual(["stop", "lock", "release"]);
    },
    SCRYPT_TIMEOUT_MS,
  );
});
