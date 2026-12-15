import { describe, expect, it } from "vitest";
import type { FakeHandler } from "#test/fixtures/fake-fiber-js.ts";
import { channelJson } from "#test/fixtures/fake-fiber-js.ts";
import {
  fakeInstance,
  type FakeInstance,
  type FakeStores,
} from "#test/fixtures/fake-fiber-instance.ts";
import {
  GET_PAYMENT_FAILED,
  GET_PAYMENT_SUCCESS,
  LIST_CHANNELS,
  NEW_INVOICE_SHA256,
  NODE_INFO,
  PARSE_INVOICE_SHA256,
  SEND_PAYMENT_DRY_RUN,
  SEND_PAYMENT_NO_PATH,
} from "#test/fixtures/fnn-0-10-1.ts";
import {
  createNodeLifecycle,
  type NodeLifecycle,
  type NodeLifecycleOptions,
  type NodeLockResult,
  type NodeSnapshot,
  type NodeStore,
  type StoredNode,
  type VisibilitySource,
} from "#src/node-lifecycle.ts";
import type { PayInput } from "#src/user-channel.ts";

const RESELLER = LIST_CHANNELS.reply.result.channels[0]?.pubkey ?? "";
const RESELLER_ADDRESS = "/dns4/bob/tcp/8228/ws/p2p/QmYuSm9vvbh8bQ1PCeHwj1m8NLhvKRkXhn6TUAbgAvjeAa";
const PREFIX = "payasyouask:testnet:abc";
const CHANNEL_ID = `0x${"11".repeat(32)}`;
const INVOICE = NEW_INVOICE_SHA256.reply.result.invoice_address;
const INVOICE_HASH = NEW_INVOICE_SHA256.reply.result.invoice.data.payment_hash;
const NOW_MS = Number(BigInt(NEW_INVOICE_SHA256.reply.result.invoice.data.timestamp)) + 1000;
const PAY_INPUT: PayInput = {
  invoice: INVOICE,
  quote: {
    amountShannons: 100_000_000n,
    payeePublicKey: NODE_INFO.reply.result.pubkey,
    currency: "Fibd",
    routingFeeShannons: 100_000n,
  },
  maxFeeRatePerThousand: 150n,
};
const INFLIGHT = { ...GET_PAYMENT_FAILED.reply.result, status: "Inflight", failed_error: null };
const KEYS = { nodeKey: new Uint8Array(32).fill(7), ckbKey: new Uint8Array(32).fill(9) };

type Order = string[];

// Assumes the Web Locks behaviour the app relies on: one holder per name until it releases.
function fakeLock(): { acquire: () => Promise<NodeLockResult>; releases: () => number } {
  let isHeld = false;
  let releases = 0;
  return {
    acquire: () => {
      if (isHeld) return Promise.resolve({ refuse: "NODE_IN_OTHER_TAB" });
      isHeld = true;
      return Promise.resolve({
        ok: {
          release: () => {
            isHeld = false;
            releases += 1;
          },
        },
      });
    },
    releases: () => releases,
  };
}

function memoryStore(order: Order, initial?: StoredNode): NodeStore & { saved: StoredNode[] } {
  const saved: StoredNode[] = [];
  let current = initial;
  return {
    saved,
    load: () => Promise.resolve(current),
    save: (node) => {
      order.push("save");
      saved.push(node);
      current = node;
      return Promise.resolve();
    },
  };
}

// Assumes the browser flips document.visibilityState before it fires visibilitychange.
function fakeVisibility(): VisibilitySource & {
  hide: () => void;
  show: () => void;
  listenerCount: () => number;
} {
  let isHidden = false;
  const listeners = new Set<() => void>();
  const fire = (): void => {
    for (const listener of listeners) listener();
  };
  return {
    isHidden: () => isHidden,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hide() {
      isHidden = true;
      fire();
    },
    show() {
      isHidden = false;
      fire();
    },
    listenerCount: () => listeners.size,
  };
}

function storedWithChannel(peerAddress?: string): StoredNode {
  return {
    keys: KEYS,
    databasePrefix: PREFIX,
    knownChannels: [
      {
        channelId: CHANNEL_ID,
        peerPubkey: RESELLER,
        ...(peerAddress === undefined ? {} : { peerAddress }),
      },
    ],
  };
}

function storesWithChannel(): FakeStores {
  return new Map([[PREFIX, [CHANNEL_ID]]]);
}

function dryRun(feeShannons: bigint): unknown {
  return { ...SEND_PAYMENT_DRY_RUN.reply.result, fee: `0x${feeShannons.toString(16)}` };
}

function payHandlers(getPayment: FakeHandler): Record<string, FakeHandler> {
  return {
    ["parse_invoice"]: () => PARSE_INVOICE_SHA256.reply.result,
    ["send_payment"]: (params) =>
      params.dry_run === true ? dryRun(100_000n) : SEND_PAYMENT_DRY_RUN.reply.result,
    ["get_payment"]: getPayment,
  };
}

type Setup = {
  readonly lifecycle: NodeLifecycle;
  readonly fiber: FakeInstance;
  readonly created: FakeInstance[];
  readonly visibility: ReturnType<typeof fakeVisibility>;
  readonly store: ReturnType<typeof memoryStore>;
  readonly order: Order;
  readonly phases: string[];
  readonly calls: (name: string) => readonly unknown[];
};

function setup(
  options: {
    readonly stored?: StoredNode;
    readonly stores?: FakeStores;
    readonly extra?: Record<string, FakeHandler>;
    readonly hangOnStart?: boolean;
    readonly overrides?: Partial<NodeLifecycleOptions>;
  } = {},
): Setup {
  const order: Order = [];
  const stores = options.stores ?? new Map<string, string[]>();
  const created: FakeInstance[] = [];
  const store = memoryStore(order, options.stored);
  const visibility = fakeVisibility();
  const fiber = fakeInstance(stores, {
    ...(options.hangOnStart === true ? { hangOnStart: true } : {}),
    ...(options.extra === undefined ? {} : { extra: options.extra }),
  });
  const realStart = fiber.start;
  const tracked: FakeInstance = {
    ...fiber,
    start: (...args) => {
      order.push("start");
      return realStart(...args);
    },
  };
  const lifecycle = createNodeLifecycle({
    createFiber: () => {
      created.push(tracked);
      return tracked;
    },
    config: "fiber: {}",
    store,
    visibility,
    createKeys: () => KEYS,
    newDatabasePrefix: () => PREFIX,
    startTimeoutMs: 40,
    peerPollIntervalMs: 1,
    connectTimeoutMs: 20,
    intervals: { pollIntervalMs: 1, openTimeoutMs: 30, payTimeoutMs: 30, closeTimeoutMs: 30 },
    nowMs: () => NOW_MS,
    ...options.overrides,
  });
  const phases: string[] = [];
  lifecycle.subscribe(() => {
    const snapshot = lifecycle.getSnapshot();
    const shown = "phase" in snapshot ? snapshot.phase : snapshot.stopped;
    if (phases.at(-1) !== shown) phases.push(shown);
  });
  const calls = (name: string): readonly unknown[] =>
    fiber.calls.filter((call) => call.name === name).map((call) => call.args[0]);
  return { lifecycle, fiber, created, visibility, store, order, phases, calls };
}

async function until(lifecycle: NodeLifecycle, test: (s: NodeSnapshot) => boolean): Promise<void> {
  const deadlineMs = Date.now() + 1000;
  while (!test(lifecycle.getSnapshot())) {
    if (Date.now() > deadlineMs) throw new Error("condition not reached");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

const isPhase = (phase: string) => (snapshot: NodeSnapshot) =>
  "phase" in snapshot && snapshot.phase === phase;

const paymentState = (snapshot: NodeSnapshot): string | undefined =>
  "phase" in snapshot ? snapshot.payment?.state : undefined;

function realSends(fiber: FakeInstance): number {
  return fiber.calls.filter(
    (call) =>
      call.name === "send_payment" &&
      (call.args[0] as Readonly<Record<string, unknown>>).dry_run !== true,
  ).length;
}

describe("first start", () => {
  it("creates and saves keys and a prefix before start, then goes starting to ready", async () => {
    const { lifecycle, fiber, store, order, phases } = setup();
    await lifecycle.start();
    expect(order).toEqual(["save", "start"]);
    expect(store.saved[0]).toEqual({ keys: KEYS, databasePrefix: PREFIX, knownChannels: [] });
    expect(fiber.started).toEqual({ prefix: PREFIX, keys: [KEYS.nodeKey, KEYS.ckbKey] });
    expect(phases).toEqual(["starting", "ready"]);
    expect(lifecycle.getSnapshot()).toMatchObject({
      phase: "ready",
      nodeId: NODE_INFO.reply.result.pubkey,
    });
  });

  it("never starts when saving the new keys fails", async () => {
    const failing: NodeStore = {
      load: () => Promise.resolve(undefined),
      save: () => Promise.reject(new Error("quota")),
    };
    const { lifecycle, order } = setup({ overrides: { store: failing } });
    await lifecycle.start();
    expect(order).not.toContain("start");
    expect(lifecycle.getSnapshot()).toEqual({ stopped: "NODE_STORE_FAILED" });
  });

  it("never creates, saves or starts when loading the stored keys fails", async () => {
    let keysCreated = 0;
    const saved: StoredNode[] = [];
    const unreadable: NodeStore = {
      load: () => Promise.reject(new Error("STORED_NODE_UNREADABLE")),
      save: (node) => {
        saved.push(node);
        return Promise.resolve();
      },
    };
    const createKeys = () => {
      keysCreated += 1;
      return KEYS;
    };
    const { lifecycle, order } = setup({ overrides: { store: unreadable, createKeys } });
    await lifecycle.start();
    expect(lifecycle.getSnapshot()).toEqual({ stopped: "NODE_STORE_FAILED" });
    expect(saved).toEqual([]);
    expect(keysCreated).toBe(0);
    expect(order).not.toContain("start");
  });

  it("keeps one key pair when two pages start at once on an empty store", async () => {
    const order: Order = [];
    const store = memoryStore(order);
    const lock = fakeLock();
    let keyPairs = 0;
    const createKeys = () => {
      keyPairs += 1;
      const fill = keyPairs * 16;
      return { nodeKey: new Uint8Array(32).fill(fill), ckbKey: new Uint8Array(32).fill(fill + 1) };
    };
    const overrides = { store, createKeys, lockStore: lock.acquire };
    const first = setup({ overrides });
    const second = setup({ overrides });
    await Promise.all([first.lifecycle.start(), second.lifecycle.start()]);
    const outcomes = [first, second].map(({ lifecycle }) => lifecycle.getSnapshot());
    expect(outcomes).toContainEqual({ stopped: "NODE_IN_OTHER_TAB" });
    expect(outcomes.filter((snapshot) => "phase" in snapshot)).toHaveLength(1);
    expect(store.saved).toHaveLength(1);
    expect(keyPairs).toBe(1);
  });

  it("starts one node when start is called twice", async () => {
    const { lifecycle, created, order } = setup();
    await Promise.all([lifecycle.start(), lifecycle.start()]);
    expect(created).toHaveLength(1);
    expect(order.filter((step) => step === "start")).toHaveLength(1);
  });

  it("creates real 32-byte keys by default", async () => {
    const { lifecycle, store } = setup({ overrides: { createKeys: undefined } });
    await lifecycle.start();
    const keys = store.saved[0]?.keys;
    expect(keys?.nodeKey).toHaveLength(32);
    expect(keys?.ckbKey).toHaveLength(32);
    expect(keys?.nodeKey).not.toEqual(keys?.ckbKey);
  });
});

describe("reload", () => {
  it("restores the same keys, prefix and channel, reconnects by the stored address", async () => {
    const { lifecycle, fiber, phases, calls, order } = setup({
      stored: storedWithChannel(RESELLER_ADDRESS),
      stores: storesWithChannel(),
    });
    await lifecycle.start();
    await until(lifecycle, isPhase("ready"));
    expect(order).toEqual(["start"]);
    expect(fiber.started).toEqual({ prefix: PREFIX, keys: [KEYS.nodeKey, KEYS.ckbKey] });
    expect(phases).toEqual(["starting", "connecting", "ready"]);
    expect(calls("connect_peer")).toEqual([{ address: RESELLER_ADDRESS }]);
    const snapshot = lifecycle.getSnapshot();
    const channel = "phase" in snapshot ? snapshot.channels[0] : undefined;
    expect(channel?.channel_id).toBe(CHANNEL_ID);
    expect(channel?.state.state_name).toBe("ChannelReady");
    expect(channel?.local_balance).toBe(
      BigInt(LIST_CHANNELS.reply.result.channels[0]?.local_balance ?? 0),
    );
  });

  it("refuses NODE_STORAGE_LOST, stops the node and never connects a peer", async () => {
    const { lifecycle, fiber, calls } = setup({ stored: storedWithChannel(RESELLER_ADDRESS) });
    await lifecycle.start();
    expect(lifecycle.getSnapshot()).toEqual({
      stopped: "NODE_STORAGE_LOST",
      missingChannelIds: [CHANNEL_ID],
    });
    expect(calls("connect_peer")).toEqual([]);
    expect(fiber.stops.count).toBe(1);
  });

  it("connects by pubkey when no address was stored", async () => {
    const { lifecycle, calls } = setup({
      stored: storedWithChannel(),
      stores: storesWithChannel(),
    });
    await lifecycle.start();
    await until(lifecycle, isPhase("ready"));
    expect(calls("connect_peer")).toEqual([{ pubkey: RESELLER }]);
  });

  it("stays connecting and dials again after the timeout when the peer never lists", async () => {
    const { lifecycle, calls } = setup({
      stored: storedWithChannel(RESELLER_ADDRESS),
      stores: storesWithChannel(),
      extra: { ["connect_peer"]: () => null },
    });
    await lifecycle.start();
    const deadlineMs = Date.now() + 1000;
    while (calls("connect_peer").length < 2 && Date.now() < deadlineMs) {
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    expect(calls("connect_peer").length).toBeGreaterThanOrEqual(2);
    expect(lifecycle.getSnapshot()).toMatchObject({ phase: "connecting" });
    await lifecycle.stop();
  });

  it("saves a listed open channel it did not know, and skips a closed one", async () => {
    const closedId = `0x${"33".repeat(32)}`;
    const { lifecycle, store } = setup({
      stored: { keys: KEYS, databasePrefix: PREFIX, knownChannels: [] },
      extra: {
        ["list_channels"]: () => ({
          channels: [channelJson(CHANNEL_ID, "ChannelReady"), channelJson(closedId, "Closed")],
        }),
      },
    });
    await lifecycle.start();
    await until(lifecycle, isPhase("ready"));
    expect(store.saved.at(-1)?.knownChannels).toEqual([
      { channelId: CHANNEL_ID, peerPubkey: RESELLER },
    ]);
  });
});

describe("openings not yet funded", () => {
  const listing = (stateName: string) => ({
    ["list_channels"]: () => ({ channels: [channelJson(CHANNEL_ID, stateName)] }),
  });
  const empty = (): StoredNode => ({ keys: KEYS, databasePrefix: PREFIX, knownChannels: [] });

  it("does not save a NegotiatingFunding channel listed at start", async () => {
    const { lifecycle, store } = setup({ stored: empty(), extra: listing("NegotiatingFunding") });
    await lifecycle.start();
    await until(lifecycle, isPhase("ready"));
    expect(store.saved).toEqual([]);
  });

  it("starts normally again once that opening has vanished", async () => {
    const first = setup({ stored: empty(), extra: listing("NegotiatingFunding") });
    await first.lifecycle.start();
    await until(first.lifecycle, isPhase("ready"));
    await first.lifecycle.stop();
    const stored = (await first.store.load()) ?? empty();
    const again = setup({ stored, extra: { ["list_channels"]: () => ({ channels: [] }) } });
    await again.lifecycle.start();
    await until(again.lifecycle, isPhase("ready"));
    expect(again.lifecycle.getSnapshot()).toMatchObject({ phase: "ready" });
  });

  it("does not save an AwaitingChannelReady channel: its funding tx can still be rejected", async () => {
    const { lifecycle, store } = setup({ stored: empty(), extra: listing("AwaitingChannelReady") });
    await lifecycle.start();
    await until(lifecycle, isPhase("ready"));
    expect(store.saved).toEqual([]);
  });
});

describe("start outcomes", () => {
  it("reports NODE_START_TIMEOUT and stops the node when start never resolves", async () => {
    const { lifecycle, fiber } = setup({ hangOnStart: true });
    await lifecycle.start();
    expect(lifecycle.getSnapshot()).toEqual({ stopped: "NODE_START_TIMEOUT" });
    expect(fiber.stops.count).toBe(1);
  });

  it("reports NODE_START_FAILED when start rejects", async () => {
    const fiber = fakeInstance(new Map());
    const failing: FakeInstance = { ...fiber, start: () => Promise.reject(new Error("wasm")) };
    const { lifecycle } = setup({ overrides: { createFiber: () => failing } });
    await lifecycle.start();
    expect(lifecycle.getSnapshot()).toEqual({ stopped: "NODE_START_FAILED" });
  });

  it("stops with NODE_IN_OTHER_TAB before reading the store when the lock is held", async () => {
    let loads = 0;
    const store: NodeStore = {
      load: () => {
        loads += 1;
        return Promise.resolve(storedWithChannel());
      },
      save: () => Promise.resolve(),
    };
    const { lifecycle, order } = setup({
      overrides: { store, lockStore: () => Promise.resolve({ refuse: "NODE_IN_OTHER_TAB" }) },
    });
    await lifecycle.start();
    expect(lifecycle.getSnapshot()).toEqual({ stopped: "NODE_IN_OTHER_TAB" });
    expect(loads).toBe(0);
    expect(order).not.toContain("start");
  });

  it("releases the lock on stop", async () => {
    const lock = fakeLock();
    const { lifecycle } = setup({ overrides: { lockStore: lock.acquire } });
    await lifecycle.start();
    await lifecycle.stop();
    expect(lock.releases()).toBe(1);
  });

  it("releases the lock when start fails, so another tab is not refused", async () => {
    const lock = fakeLock();
    const fiber = fakeInstance(new Map());
    const failing: FakeInstance = { ...fiber, start: () => Promise.reject(new Error("wasm")) };
    const { lifecycle } = setup({
      overrides: { createFiber: () => failing, lockStore: lock.acquire },
    });
    await lifecycle.start();
    expect(lifecycle.getSnapshot()).toEqual({ stopped: "NODE_START_FAILED" });
    expect(lock.releases()).toBe(1);
  });

  it("releases the lock once a start that timed out is stopped", async () => {
    const lock = fakeLock();
    const { lifecycle, fiber } = setup({
      hangOnStart: true,
      overrides: { lockStore: lock.acquire },
    });
    await lifecycle.start();
    expect(lifecycle.getSnapshot()).toEqual({ stopped: "NODE_START_TIMEOUT" });
    expect(fiber.stops.count).toBe(1);
    expect(lock.releases()).toBe(1);
  });
});

describe("visibility", () => {
  it.each(["starting", "connecting", "ready"])(
    "shows paused when hidden while %s",
    async (phase) => {
      const { lifecycle, visibility } = setup({
        stored: storedWithChannel(RESELLER_ADDRESS),
        stores: storesWithChannel(),
        ...(phase === "connecting" ? { extra: { ["connect_peer"]: () => null } } : {}),
      });
      const starting = lifecycle.start();
      if (phase !== "starting") {
        await starting;
        await until(lifecycle, isPhase(phase));
      }
      visibility.hide();
      expect(lifecycle.getSnapshot()).toMatchObject({ phase: "paused" });
      await starting;
      expect(lifecycle.getSnapshot()).toMatchObject({ phase: "paused" });
      await lifecycle.stop();
    },
  );

  it("goes connecting then ready on show, dialling only peers list_peers lacks", async () => {
    const { lifecycle, visibility, phases, calls, fiber } = setup({
      stored: storedWithChannel(RESELLER_ADDRESS),
      stores: storesWithChannel(),
    });
    await lifecycle.start();
    await until(lifecycle, isPhase("ready"));
    visibility.hide();
    visibility.show();
    await until(lifecycle, isPhase("ready"));
    expect(phases).toEqual(["starting", "connecting", "ready", "paused", "connecting", "ready"]);
    expect(calls("connect_peer")).toHaveLength(1);

    visibility.hide();
    fiber.peers.clear();
    visibility.show();
    await until(lifecycle, isPhase("ready"));
    expect(calls("connect_peer")).toHaveLength(2);
  });

  it("stops listening on stop, so a later show makes no call", async () => {
    const { lifecycle, visibility, fiber } = setup({
      stored: storedWithChannel(RESELLER_ADDRESS),
      stores: storesWithChannel(),
    });
    await lifecycle.start();
    await until(lifecycle, isPhase("ready"));
    await lifecycle.stop();
    const callCount = fiber.calls.length;
    expect(fiber.stops.count).toBe(1);
    expect(visibility.listenerCount()).toBe(0);
    visibility.hide();
    visibility.show();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fiber.calls).toHaveLength(callCount);
    expect(lifecycle.getSnapshot()).toEqual({ stopped: "NODE_STOPPED" });
  });
});

describe("pay", () => {
  it("waits NODE_NOT_READY before ready, without any call", async () => {
    const { lifecycle, fiber } = setup({ hangOnStart: true });
    void lifecycle.start();
    expect(await lifecycle.pay(PAY_INPUT)).toEqual({ wait: "NODE_NOT_READY" });
    expect(fiber.calls).toEqual([]);
  });

  it("waits NODE_NOT_READY while paused", async () => {
    const { lifecycle, visibility } = setup({
      extra: payHandlers(() => GET_PAYMENT_SUCCESS.reply.result),
    });
    await lifecycle.start();
    visibility.hide();
    expect(await lifecycle.pay(PAY_INPUT)).toEqual({ wait: "NODE_NOT_READY" });
  });

  it("waits PAYMENT_IN_FLIGHT while a payment has no outcome, with no second send", async () => {
    const { lifecycle, fiber } = setup({ extra: payHandlers(() => INFLIGHT) });
    await lifecycle.start();
    const first = lifecycle.pay(PAY_INPUT);
    expect(await lifecycle.pay(PAY_INPUT)).toEqual({ wait: "PAYMENT_IN_FLIGHT" });
    await first;
    expect(await lifecycle.pay(PAY_INPUT)).toEqual({ wait: "PAYMENT_IN_FLIGHT" });
    expect(realSends(fiber)).toBe(1);
  });

  it("tracks Success as reached", async () => {
    const { lifecycle } = setup({ extra: payHandlers(() => GET_PAYMENT_SUCCESS.reply.result) });
    await lifecycle.start();
    expect(await lifecycle.pay(PAY_INPUT)).toMatchObject({ outcome: "reached" });
    expect(lifecycle.getSnapshot()).toMatchObject({
      payment: { paymentHash: INVOICE_HASH, state: "reached", payment: { status: "Success" } },
    });
  });

  it("lists the channels again once a payment settles, so the shown balance follows", async () => {
    let lists = 0;
    const { lifecycle } = setup({
      extra: {
        ...payHandlers(() => GET_PAYMENT_SUCCESS.reply.result),
        ["list_channels"]: () => {
          lists += 1;
          return { channels: lists === 1 ? [] : [channelJson(CHANNEL_ID, "ChannelReady")] };
        },
      },
    });
    await lifecycle.start();
    await until(lifecycle, isPhase("ready"));
    await lifecycle.pay(PAY_INPUT);
    await until(lifecycle, (snapshot) => "channels" in snapshot && snapshot.channels.length === 1);
    expect(lists).toBe(2);
  });

  it("lists the channels again on a timer, so a close by the peer shows", async () => {
    let lists = 0;
    const { lifecycle } = setup({
      extra: {
        ["list_channels"]: () => {
          lists += 1;
          return { channels: lists === 1 ? [channelJson(CHANNEL_ID, "ChannelReady")] : [] };
        },
      },
      overrides: { channelRefreshMs: 5 },
    });
    await lifecycle.start();
    await until(lifecycle, (snapshot) => "channels" in snapshot && snapshot.channels.length === 0);
    await lifecycle.stop();
  });

  it("tracks Failed as failed", async () => {
    const { lifecycle } = setup({ extra: payHandlers(() => GET_PAYMENT_FAILED.reply.result) });
    await lifecycle.start();
    await lifecycle.pay(PAY_INPUT);
    expect(lifecycle.getSnapshot()).toMatchObject({
      payment: { state: "failed", payment: { status: "Failed" } },
    });
  });

  it("tracks a payment stuck Inflight as not-confirmed, neither reached nor failed", async () => {
    const { lifecycle } = setup({ extra: payHandlers(() => INFLIGHT) });
    await lifecycle.start();
    expect(await lifecycle.pay(PAY_INPUT)).toMatchObject({ outcome: "timeout" });
    expect(paymentState(lifecycle.getSnapshot())).toBe("not-confirmed");
  });

  it("tracks nothing for PAY_NO_ROUTE_YET, since nothing was sent", async () => {
    const { lifecycle } = setup({
      extra: {
        ...payHandlers(() => GET_PAYMENT_SUCCESS.reply.result),
        ["send_payment"]: () => {
          throw new Error(SEND_PAYMENT_NO_PATH.reply.error.message);
        },
      },
    });
    await lifecycle.start();
    expect(await lifecycle.pay(PAY_INPUT)).toMatchObject({ wait: "PAY_NO_ROUTE_YET" });
    expect(paymentState(lifecycle.getSnapshot())).toBeUndefined();
  });

  it("shows not-confirmed at once when hidden mid-payment, then the real Success", async () => {
    let isSettled = false;
    const { lifecycle, visibility } = setup({
      extra: payHandlers(() => (isSettled ? GET_PAYMENT_SUCCESS.reply.result : INFLIGHT)),
    });
    await lifecycle.start();
    const paying = lifecycle.pay(PAY_INPUT);
    await until(lifecycle, (s) => paymentState(s) === "confirming");
    visibility.hide();
    expect(paymentState(lifecycle.getSnapshot())).toBe("not-confirmed");
    isSettled = true;
    await paying;
    expect(paymentState(lifecycle.getSnapshot())).toBe("reached");
  });

  it.each([
    ["Success", GET_PAYMENT_SUCCESS.reply.result, "reached"],
    ["Failed", GET_PAYMENT_FAILED.reply.result, "failed"],
  ])(
    "polls the same hash on return after a hidden timeout and shows %s",
    async (_, settled, shown) => {
      let isSettled = false;
      const { lifecycle, visibility, fiber, calls } = setup({
        extra: payHandlers(() => (isSettled ? settled : INFLIGHT)),
      });
      await lifecycle.start();
      const paying = lifecycle.pay(PAY_INPUT);
      await until(lifecycle, (s) => paymentState(s) === "confirming");
      visibility.hide();
      expect(await paying).toMatchObject({ outcome: "timeout" });
      expect(paymentState(lifecycle.getSnapshot())).toBe("not-confirmed");
      isSettled = true;
      visibility.show();
      await until(lifecycle, (s) => paymentState(s) === shown);
      expect(realSends(fiber)).toBe(1);
      const polled = calls("get_payment").map((args) => JSON.stringify(args));
      expect(new Set(polled)).toEqual(new Set([JSON.stringify({ payment_hash: INVOICE_HASH })]));
    },
  );

  it("stays not-confirmed when the resumed poll times out again", async () => {
    const { lifecycle, visibility, fiber } = setup({ extra: payHandlers(() => INFLIGHT) });
    await lifecycle.start();
    const paying = lifecycle.pay(PAY_INPUT);
    visibility.hide();
    await paying;
    const pollsBefore = fiber.calls.filter((call) => call.name === "get_payment").length;
    visibility.show();
    await until(lifecycle, (s) => paymentState(s) === "confirming");
    await until(lifecycle, (s) => paymentState(s) === "not-confirmed");
    expect(fiber.calls.filter((call) => call.name === "get_payment").length).toBeGreaterThan(
      pollsBefore,
    );
    expect(realSends(fiber)).toBe(1);
  });

  it.each([
    ["not found", "Payment session not found"],
    ["outcome unknown", "Fiber worker failed"],
  ])("stays not-confirmed when the resumed poll reads %s", async (_, message) => {
    let isResumed = false;
    const { lifecycle, visibility } = setup({
      extra: payHandlers(() => {
        if (isResumed) throw new Error(message);
        return INFLIGHT;
      }),
    });
    await lifecycle.start();
    const paying = lifecycle.pay(PAY_INPUT);
    visibility.hide();
    await paying;
    isResumed = true;
    visibility.show();
    await until(lifecycle, (s) => paymentState(s) === "confirming");
    await until(lifecycle, (s) => paymentState(s) === "not-confirmed");
  });

  it("keeps a payment not-confirmed when its poll throws after the send", async () => {
    const { lifecycle, fiber } = setup({
      extra: payHandlers(() => {
        throw new Error("Unexpected payment state");
      }),
    });
    await lifecycle.start();
    await expect(lifecycle.pay(PAY_INPUT)).rejects.toMatchObject({ code: "RPC_ERROR" });
    expect(lifecycle.getSnapshot()).toMatchObject({
      payment: { paymentHash: INVOICE_HASH, state: "not-confirmed" },
    });
    const other = { ...PAY_INPUT, invoice: "fibd1another" };
    expect(await lifecycle.pay(other)).toEqual({ wait: "PAYMENT_IN_FLIGHT" });
    expect(realSends(fiber)).toBe(1);
  });

  it("allows a retry of the same invoice after a dry-run error", async () => {
    let dryRuns = 0;
    const { lifecycle, fiber } = setup({
      extra: {
        ...payHandlers(() => GET_PAYMENT_SUCCESS.reply.result),
        ["send_payment"]: (params) => {
          if (params.dry_run !== true) return SEND_PAYMENT_DRY_RUN.reply.result;
          dryRuns += 1;
          if (dryRuns === 1) throw new Error("Invalid route hint");
          return dryRun(100_000n);
        },
      },
    });
    await lifecycle.start();
    await expect(lifecycle.pay(PAY_INPUT)).rejects.toMatchObject({ code: "RPC_ERROR" });
    expect(paymentState(lifecycle.getSnapshot())).toBe("not-confirmed");
    expect(await lifecycle.pay(PAY_INPUT)).toMatchObject({ outcome: "reached" });
    expect(paymentState(lifecycle.getSnapshot())).toBe("reached");
    expect(realSends(fiber)).toBe(1);
  });

  it("stops polling the payment on stop", async () => {
    const { lifecycle, fiber } = setup({
      extra: payHandlers(() => INFLIGHT),
      overrides: {
        intervals: { pollIntervalMs: 1, openTimeoutMs: 30, payTimeoutMs: 5000, closeTimeoutMs: 30 },
      },
    });
    await lifecycle.start();
    const paying = lifecycle.pay(PAY_INPUT).catch((error: unknown) => error);
    await until(lifecycle, (s) => paymentState(s) === "confirming");
    await lifecycle.stop();
    await paying;
    const polls = fiber.calls.filter((call) => call.name === "get_payment").length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fiber.calls.filter((call) => call.name === "get_payment")).toHaveLength(polls);
  });
});
