import type { Channel, ChannelStateName } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import { NODE_KEYS_DATABASE_NAME } from "#src/shared/node/indexed-db-node-store.ts";
import type { SetupRecord } from "#src/shared/node/setup-record.ts";
import {
  checkClearData,
  clearNodeData,
  removeNode,
  type DatabaseFactory,
} from "#src/features/wallet/clear-data.ts";

const PREFIX = "payasyouask:testnet:one";

function channelIn(stateName: ChannelStateName, stateFlags: readonly string[] = []): Channel {
  return {
    channel_id: `0x${"22".repeat(32)}`,
    is_public: false,
    is_acceptor: false,
    is_one_way: true,
    channel_outpoint: undefined,
    pubkey: `02${"aa".repeat(32)}`,
    funding_udt_type_script: undefined,
    state: { state_name: stateName, state_flags: stateFlags },
    local_balance: 0n,
    offered_tlc_balance: 0n,
    remote_balance: 0n,
    received_tlc_balance: 0n,
    pending_tlcs: [],
    latest_commitment_transaction_hash: undefined,
    created_at: 0n,
    enabled: true,
    tlc_expiry_delta: 0n,
    tlc_fee_proportional_millionths: 0n,
    shutdown_transaction_hash: undefined,
    failure_detail: undefined,
  };
}

type Ending = "success" | "error" | "blocked";

// Each delete request fires its events in order, one per tick, as IndexedDB does.
function fakeFactory(
  names: readonly string[],
  eventsFor: (name: string) => readonly Ending[] = () => ["success"],
) {
  const deletedNames: string[] = [];
  const requestedNames: string[] = [];
  const factory: DatabaseFactory = {
    databases: () => Promise.resolve(names.map((name) => ({ name, version: 1 }))),
    deleteDatabase(name) {
      requestedNames.push(name);
      const request = {} as IDBOpenDBRequest;
      eventsFor(name).forEach((ending, index) => {
        setTimeout(
          () => {
            if (ending === "success") deletedNames.push(name);
            const handler = {
              success: request.onsuccess,
              error: request.onerror,
              blocked: request.onblocked,
            }[ending];
            handler?.call(request, new Event(ending) as IDBVersionChangeEvent);
          },
          (index + 1) * 5,
        );
      });
      return request;
    },
  };
  return { factory, deletedNames, requestedNames };
}

describe("checkClearData", () => {
  it("refuses CLEAR_CHANNEL_OPEN while any channel is not closed", () => {
    for (const state of [
      "ChannelReady",
      "ShuttingDown",
      "AwaitingChannelReady",
      "Stale",
    ] as const) {
      expect(
        checkClearData({ channels: [channelIn("Closed"), channelIn(state)], hasBackup: true }),
      ).toEqual({ refuse: "CLEAR_CHANNEL_OPEN" });
    }
  });

  it("refuses CLEAR_CHANNEL_OPEN while a forced close still waits for on-chain settlement", () => {
    const forced = channelIn("Closed", ["UNCOOPERATIVE_REMOTE", "WAITING_ONCHAIN_SETTLEMENT"]);
    expect(checkClearData({ channels: [forced], hasBackup: true })).toEqual({
      refuse: "CLEAR_CHANNEL_OPEN",
    });
  });

  it("warns CLEAR_NO_BACKUP when no backup was saved", () => {
    expect(checkClearData({ channels: [channelIn("Closed")], hasBackup: false })).toEqual({
      ok: true,
      warn: "CLEAR_NO_BACKUP",
    });
  });

  it("allows it with a backup and no open channel", () => {
    expect(checkClearData({ channels: [], hasBackup: true })).toEqual({ ok: true });
  });
});

describe("clearNodeData", () => {
  const OTHERS = ["/payasyouask/testnet", "payasyouask:testnet:two", "unrelated"];

  it("deletes the prefix's databases, then the keys, and nothing else", async () => {
    const { factory, deletedNames } = fakeFactory([
      PREFIX,
      `${PREFIX}/store`,
      NODE_KEYS_DATABASE_NAME,
      ...OTHERS,
    ]);
    await clearNodeData(factory, PREFIX);
    expect(deletedNames).toEqual([PREFIX, `${PREFIX}/store`, NODE_KEYS_DATABASE_NAME]);
  });

  it("keeps the keys when a node database delete fails", async () => {
    const { factory, requestedNames } = fakeFactory(
      [`${PREFIX}/store`, NODE_KEYS_DATABASE_NAME],
      (name) => (name === NODE_KEYS_DATABASE_NAME ? ["success"] : ["error"]),
    );
    await expect(clearNodeData(factory, PREFIX)).rejects.toMatchObject({
      code: "CLEAR_DELETE_FAILED",
    });
    expect(requestedNames).not.toContain(NODE_KEYS_DATABASE_NAME);
  });

  it("waits through a blocked delete until it succeeds, then deletes the keys", async () => {
    const { factory, deletedNames } = fakeFactory(
      [`${PREFIX}/store`, NODE_KEYS_DATABASE_NAME],
      (name) => (name === NODE_KEYS_DATABASE_NAME ? ["success"] : ["blocked", "success"]),
    );
    await clearNodeData(factory, PREFIX);
    expect(deletedNames).toEqual([`${PREFIX}/store`, NODE_KEYS_DATABASE_NAME]);
  });

  it("reports a delete blocked past the wait as unconfirmed, keeping the keys", async () => {
    const { factory, requestedNames } = fakeFactory(
      [`${PREFIX}/store`, NODE_KEYS_DATABASE_NAME],
      (name) => (name === NODE_KEYS_DATABASE_NAME ? ["success"] : ["blocked"]),
    );
    await expect(clearNodeData(factory, PREFIX, 20)).rejects.toMatchObject({
      code: "CLEAR_DELETE_UNCONFIRMED",
    });
    expect(requestedNames).not.toContain(NODE_KEYS_DATABASE_NAME);
  });

  it("refuses an empty prefix, which would match every database", async () => {
    const { factory, deletedNames } = fakeFactory(OTHERS);
    await expect(clearNodeData(factory, "")).rejects.toThrow(RangeError);
    expect(deletedNames).toEqual([]);
  });
});

describe("removeNode", () => {
  function steps(channels: readonly Channel[], setup?: SetupRecord) {
    const order: string[] = [];
    const { factory, deletedNames } = fakeFactory([PREFIX, NODE_KEYS_DATABASE_NAME]);
    return {
      order,
      deletedNames,
      input: {
        listChannels: () => {
          order.push("list");
          return Promise.resolve(channels);
        },
        loadSetup: () => {
          order.push("setup");
          return Promise.resolve(setup);
        },
        stopNode: () => {
          order.push("stop");
          return Promise.resolve();
        },
        lockStore: () => {
          order.push("lock");
          return Promise.resolve({ ok: { release: () => order.push("release") } });
        },
        factory: {
          databases: factory.databases,
          deleteDatabase: (name: string) => {
            order.push(`delete ${name}`);
            return factory.deleteDatabase(name);
          },
        },
        databasePrefix: PREFIX,
      },
    };
  }

  it("refuses on a channel open in the fresh listing, before stopping anything", async () => {
    const { input, order, deletedNames } = steps([channelIn("ChannelReady")]);
    expect(await removeNode(input)).toEqual({ refuse: "CLEAR_CHANNEL_OPEN" });
    expect(order).toEqual(["setup", "list"]);
    expect(deletedNames).toEqual([]);
  });

  it("stops the node and holds the key-store lock while deleting", async () => {
    const { input, order } = steps([channelIn("Closed", ["COOPERATIVE"])]);
    expect(await removeNode(input)).toEqual({ ok: true });
    expect(order).toEqual([
      "setup",
      "list",
      "stop",
      "lock",
      `delete ${PREFIX}`,
      `delete ${NODE_KEYS_DATABASE_NAME}`,
      "release",
    ]);
  });

  const SETUP: SetupRecord = {
    step: "channel",
    txHash: `0x${"ab".repeat(32)}`,
    amountShannons: 15_000_000_000n,
    reserveShannons: 10_000_000_000n,
    valueUsdCents: 100n,
    isRateSimulated: true,
    resellerPubkey: `02${"aa".repeat(32)}`,
    resellerAddress: "/dns4/reseller.example/tcp/443/wss/p2p/QmPeer",
    startedAtMs: 1,
  };

  it.each<[string, SetupRecord]>([
    ["money on its way", { ...SETUP, step: "transfer" }],
    ["a channel asked for but not listed yet", { ...SETUP, openAskedAtMs: 2 }],
  ])("refuses CLEAR_SETUP_IN_PROGRESS with %s, before stopping anything", async (_case, setup) => {
    const { input, order, deletedNames } = steps([], setup);
    expect(await removeNode(input)).toEqual({ refuse: "CLEAR_SETUP_IN_PROGRESS" });
    expect(order).toEqual(["setup"]);
    expect(deletedNames).toEqual([]);
  });

  it.each<[string, SetupRecord, string]>([
    [
      "a transfer not settled yet",
      { ...SETUP, step: "transfer", isDiscarded: true },
      "CLEAR_SETUP_STOPPED_TRANSFER",
    ],
    [
      "an open not settled yet",
      { ...SETUP, openAskedAtMs: 2, isDiscarded: true },
      "CLEAR_SETUP_STOPPED_OPEN",
    ],
  ])(
    "refuses a stopped setup with %s as %s, before stopping anything",
    async (_case, setup, code) => {
      const { input, order, deletedNames } = steps([], setup);
      expect(await removeNode(input)).toEqual({ refuse: code });
      expect(order).toEqual(["setup"]);
      expect(deletedNames).toEqual([]);
    },
  );

  it("removes a node once its stopped open was settled with no channel", async () => {
    const { input } = steps([], { ...SETUP, isDiscarded: true });
    expect(await removeNode(input)).toEqual({ ok: true });
  });

  it("removes a node whose setup is ready", async () => {
    const { input } = steps([], { ...SETUP, step: "ready", channelId: `0x${"cd".repeat(32)}` });
    expect(await removeNode(input)).toEqual({ ok: true });
  });

  it("refuses NODE_IN_OTHER_TAB and deletes nothing when another tab holds the lock", async () => {
    const { input, deletedNames } = steps([]);
    const refused = {
      ...input,
      lockStore: () => Promise.resolve({ refuse: "NODE_IN_OTHER_TAB" as const }),
    };
    expect(await removeNode(refused)).toEqual({ refuse: "NODE_IN_OTHER_TAB" });
    expect(deletedNames).toEqual([]);
  });
});
