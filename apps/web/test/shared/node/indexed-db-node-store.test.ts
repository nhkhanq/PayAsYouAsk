import type { StoredNode } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import type { PendingChat } from "#src/shared/node/pending-chat.ts";
import { createIndexedDbNodeStore } from "#src/shared/node/indexed-db-node-store.ts";
import type { SetupRecord } from "#src/shared/node/setup-record.ts";

type Handler = (() => void) | null;

type FakeRequest = {
  result: unknown;
  error: null;
  onsuccess: Handler;
  onerror: Handler;
  onupgradeneeded?: Handler;
};

// Only what the store calls: open, one object store, put/get/delete, and an atomic commit.
function memoryIndexedDb() {
  const data = new Map<string, unknown>();
  let hasStore = false;
  const later = (run: () => void): void => {
    setTimeout(run, 0);
  };
  const request = (): FakeRequest => ({
    result: undefined,
    error: null,
    onsuccess: null,
    onerror: null,
  });

  function transaction() {
    const staged: (() => void)[] = [];
    const tx = {
      error: null,
      oncomplete: null as Handler,
      onerror: null as Handler,
      onabort: null as Handler,
      objectStore: () => ({
        put: (value: unknown, key: string) => {
          staged.push(() => data.set(key, structuredClone(value)));
        },
        delete: (key: string) => {
          staged.push(() => data.delete(key));
        },
        get: (key: string) => {
          const read = request();
          later(() => {
            read.result = structuredClone(data.get(key));
            read.onsuccess?.();
          });
          return read;
        },
      }),
    };
    later(() => {
      for (const step of staged) step();
      tx.oncomplete?.();
    });
    return tx;
  }

  const database = {
    createObjectStore: () => {
      hasStore = true;
    },
    transaction,
    close: () => undefined,
  };

  const factory = {
    open: () => {
      const opening = request();
      opening.result = database;
      later(() => {
        if (!hasStore) opening.onupgradeneeded?.();
        opening.onsuccess?.();
      });
      return opening;
    },
  };
  return { factory: factory as unknown as IDBFactory, data };
}

const NODE: StoredNode = {
  keys: { nodeKey: new Uint8Array(32).fill(1), ckbKey: new Uint8Array(32).fill(2) },
  databasePrefix: "payasyouask:testnet:restored",
  knownChannels: [],
};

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

describe("IndexedDB node store: redemption progress", () => {
  it("saves, reads back and clears the setup record", async () => {
    const { factory } = memoryIndexedDb();
    const store = createIndexedDbNodeStore(() => factory);
    await store.saveSetup(SETUP);
    expect(await store.loadSetup()).toEqual(SETUP);
    await store.clearSetup();
    expect(await store.loadSetup()).toBeUndefined();
  });

  it("drops the old keys' setup when restored keys replace them", async () => {
    const { factory, data } = memoryIndexedDb();
    const store = createIndexedDbNodeStore(() => factory);
    await store.saveSetup(SETUP);
    await store.replaceNode(NODE, { databasePrefix: NODE.databasePrefix });
    expect(await store.loadSetup()).toBeUndefined();
    expect(data.has("redeem-setup")).toBe(false);
    expect(await store.loadBackupMark()).toEqual({ databasePrefix: NODE.databasePrefix });
    expect((await store.load())?.databasePrefix).toBe(NODE.databasePrefix);
  });
});

describe("IndexedDB node store: pending chat", () => {
  const PENDING: PendingChat = {
    messageId: "message-1",
    model: "fast-chat",
    prompt: "Hello",
    invoice: "fibt1example0invoice",
    token: "ab".repeat(40),
    priceUsdMicros: 10_000n,
    priceShannons: 1_500_000_000n,
    quotedFeeShannons: 30_000_000n,
    askedAtMs: 1,
  };

  it("saves, reads back and clears the pending message", async () => {
    const { factory } = memoryIndexedDb();
    const store = createIndexedDbNodeStore(() => factory);
    await store.savePendingChat(PENDING);
    expect(await store.loadPendingChat()).toEqual(PENDING);
    await store.clearPendingChat();
    expect(await store.loadPendingChat()).toBeUndefined();
  });

  it("drops the old keys' pending message when restored keys replace them", async () => {
    const { factory, data } = memoryIndexedDb();
    const store = createIndexedDbNodeStore(() => factory);
    await store.savePendingChat(PENDING);
    await store.replaceNode(NODE, { databasePrefix: NODE.databasePrefix });
    expect(data.has("pending-chat")).toBe(false);
  });
});
