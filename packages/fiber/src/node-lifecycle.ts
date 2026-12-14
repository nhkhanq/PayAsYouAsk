// Runs the page's in-page node: keys first, restore, reconnect, pause when hidden, track a payment.
import { NODE_SECRET_KEY_BYTES, type NodeKeys } from "@payasyouask/core";
import type { FiberRpcClient } from "#src/fiber-rpc-client.ts";
import { startInPageNode, type FiberJsInstance, type InPageNode } from "#src/in-page-node.ts";
import { pollUntil } from "#src/poll-until.ts";
import { FiberRpcError } from "#src/rpc-error.ts";
import type { FiberRpcLogger } from "#src/rpc-transport.ts";
import type { Channel, ChannelStateName, ListPeersResult, PaymentResult } from "#src/rpc-types.ts";
import {
  createUserChannelOps,
  type PaymentOutcome,
  type PayInput,
  type PayResult,
  type UserChannelIntervals,
  type UserChannelLogger,
  type UserChannelOps,
} from "#src/user-channel.ts";

// Only here is the funding tx known to be on chain.
const READY_STATES: ReadonlySet<ChannelStateName> = new Set(["ChannelReady", "ShuttingDown"]);
const DEFAULT_CHANNEL_REFRESH_MS = 30_000;

export type NodePhase = "starting" | "connecting" | "ready" | "paused";

export type NodeStoppedCode =
  | "NODE_STORAGE_LOST"
  | "NODE_START_TIMEOUT"
  | "NODE_START_FAILED"
  | "NODE_STORE_FAILED"
  | "NODE_IN_OTHER_TAB"
  | "NODE_STOPPED";

export type KnownChannel = {
  readonly channelId: string;
  readonly peerPubkey: string;
  readonly peerAddress?: string;
};

export type StoredNode = {
  readonly keys: NodeKeys;
  readonly databasePrefix: string;
  readonly knownChannels: readonly KnownChannel[];
};

export type NodeStore = {
  readonly load: () => Promise<StoredNode | undefined>;
  readonly save: (node: StoredNode) => Promise<void>;
};

export type VisibilitySource = {
  readonly isHidden: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
};

export type NodeLockResult =
  { readonly ok: { readonly release: () => void } } | { readonly refuse: "NODE_IN_OTHER_TAB" };

export type TrackedPayment =
  | { readonly paymentHash: string; readonly state: "confirming" | "not-confirmed" }
  | {
      readonly paymentHash: string;
      readonly state: "reached" | "failed";
      readonly payment: PaymentResult;
    };

export type NodeSnapshot =
  | {
      readonly phase: NodePhase;
      readonly nodeId?: string;
      readonly channels: readonly Channel[];
      readonly payment?: TrackedPayment;
    }
  | { readonly stopped: Exclude<NodeStoppedCode, "NODE_STORAGE_LOST"> }
  | { readonly stopped: "NODE_STORAGE_LOST"; readonly missingChannelIds: readonly string[] };

export type LifecyclePayResult =
  PayResult | { readonly wait: "NODE_NOT_READY" | "PAYMENT_IN_FLIGHT" };

export type NodeLifecycleOptions = {
  readonly createFiber: () => FiberJsInstance;
  readonly config: string;
  readonly store: NodeStore;
  readonly visibility: VisibilitySource;
  readonly createKeys?: (() => NodeKeys) | undefined;
  readonly newDatabasePrefix: () => string;
  /** Taken before the keys are read: two pages could each save new keys, or race on one prefix. */
  readonly lockStore?: () => Promise<NodeLockResult>;
  readonly startTimeoutMs: number;
  readonly peerPollIntervalMs: number;
  readonly connectTimeoutMs: number;
  readonly intervals: UserChannelIntervals;
  readonly logger?: UserChannelLogger;
  readonly rpcLogger?: FiberRpcLogger;
  readonly nowMs?: () => number;
  /** How often a shown page lists its channels again, so a close by the peer shows. */
  readonly channelRefreshMs?: number;
};

export type NodeLifecycle = {
  readonly start: () => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly pay: (input: PayInput) => Promise<LifecyclePayResult>;
  readonly rememberChannel: (channel: KnownChannel) => Promise<void>;
  /** Open, list and close; pay through `pay` so the payment is tracked. */
  readonly channelOps: () => UserChannelOps | undefined;
  /** The same object until the next change, as `useSyncExternalStore` requires. */
  readonly getSnapshot: () => NodeSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
};

type Tracking = {
  readonly paymentHash: string;
  readonly invoice: string;
  isPolling: boolean;
  canRetry: boolean;
  settled?: { readonly state: "reached" | "failed"; readonly payment: PaymentResult };
};

type Stopped = Extract<NodeSnapshot, { readonly stopped: NodeStoppedCode }>;

function randomKeys(): NodeKeys {
  return {
    nodeKey: crypto.getRandomValues(new Uint8Array(NODE_SECRET_KEY_BYTES)),
    ckbKey: crypto.getRandomValues(new Uint8Array(NODE_SECRET_KEY_BYTES)),
  };
}

function errorCode(error: unknown): string {
  if (error instanceof FiberRpcError) return error.code;
  if (error instanceof Error && "code" in error) return String(error.code);
  return error instanceof Error ? error.name : "UNKNOWN";
}

function listedPubkeys(result: ListPeersResult | undefined): ReadonlySet<string> {
  return new Set(result?.peers.map((peer) => peer.pubkey));
}

export function createNodeLifecycle(options: NodeLifecycleOptions): NodeLifecycle {
  const { store, visibility, logger } = options;
  const listeners = new Set<() => void>();

  let underlying: "starting" | "connecting" | "ready" = "starting";
  let stopped: Stopped | undefined;
  let stored: StoredNode | undefined;
  let node: InPageNode | undefined;
  let ops: UserChannelOps | undefined;
  let nodeId: string | undefined;
  let channels: readonly Channel[] = [];
  let closedChannelIds: ReadonlySet<string> = new Set();
  let tracking: Tracking | undefined;
  let isPaying = false;
  let isStopRequested = false;
  let connectAbort: AbortController | undefined;
  const paymentAbort = new AbortController();
  let releaseLock: (() => void) | undefined;
  let unsubscribeVisibility: (() => void) | undefined;
  let startPromise: Promise<void> | undefined;
  let snapshot: NodeSnapshot = { phase: "starting", channels };
  let refreshTimer: ReturnType<typeof setInterval> | undefined;

  function buildSnapshot(): NodeSnapshot {
    if (stopped !== undefined) return stopped;
    const isHidden = visibility.isHidden();
    const payment = tracking === undefined ? undefined : trackedPayment(tracking, isHidden);
    return {
      phase: isHidden ? "paused" : underlying,
      channels,
      ...(nodeId === undefined ? {} : { nodeId }),
      ...(payment === undefined ? {} : { payment }),
    };
  }

  function trackedPayment(current: Tracking, isHidden: boolean): TrackedPayment {
    const { paymentHash, settled } = current;
    if (settled !== undefined) return { paymentHash, ...settled };
    // A hidden tab may be frozen, so nothing it shows can be confirmed; never "failed" from this.
    return { paymentHash, state: current.isPolling && !isHidden ? "confirming" : "not-confirmed" };
  }

  function update(): void {
    snapshot = buildSnapshot();
    for (const listener of listeners) listener();
  }

  function release(): void {
    releaseLock?.();
    releaseLock = undefined;
  }

  function stopWith(next: Stopped): void {
    stopped = next;
    clearInterval(refreshTimer);
    connectAbort?.abort();
    logger?.(`node stopped ${next.stopped}`);
    update();
  }

  async function saveStored(next: StoredNode): Promise<void> {
    await store.save(next);
    stored = next;
  }

  async function loadOrCreate(): Promise<StoredNode> {
    const existing = await store.load();
    if (existing !== undefined) return existing;
    const created: StoredNode = {
      keys: (options.createKeys ?? randomKeys)(),
      databasePrefix: options.newDatabasePrefix(),
      knownChannels: [],
    };
    // Saved before start: a node that opens a channel with keys that were never saved loses it.
    await store.save(created);
    return created;
  }

  function peersToConnect(): readonly KnownChannel[] {
    const byPubkey = new Map<string, KnownChannel>();
    for (const known of stored?.knownChannels ?? []) {
      if (closedChannelIds.has(known.channelId)) continue;
      const previous = byPubkey.get(known.peerPubkey);
      if (previous?.peerAddress === undefined) byPubkey.set(known.peerPubkey, known);
    }
    return [...byPubkey.values()];
  }

  async function connectOne(client: FiberRpcClient, peer: KnownChannel): Promise<void> {
    const params =
      peer.peerAddress === undefined ? { pubkey: peer.peerPubkey } : { address: peer.peerAddress };
    try {
      await client.connectPeer(params);
    } catch (error) {
      // Converted to "still connecting": list_peers decides, and the next round dials again.
      logger?.(`connect_peer ${peer.peerPubkey} ${errorCode(error)}`);
    }
  }

  async function readPeers(client: FiberRpcClient): Promise<ListPeersResult | undefined> {
    try {
      return await client.listPeers();
    } catch (error) {
      // Converted to "none listed yet": the peers are dialled and listed again.
      logger?.(`list_peers ${errorCode(error)}`);
      return undefined;
    }
  }

  // connect_peer returns before the handshake ends, so readiness is read from list_peers.
  async function connectPeers(
    client: FiberRpcClient,
    peers: readonly KnownChannel[],
    signal: AbortSignal,
  ): Promise<void> {
    let listed = listedPubkeys(await readPeers(client));
    for (;;) {
      signal.throwIfAborted();
      const missing = peers.filter((peer) => !listed.has(peer.peerPubkey));
      if (missing.length === 0) return;
      for (const peer of missing) await connectOne(client, peer);
      const outcome = await pollUntil({
        read: () => client.listPeers(),
        observe: (result) => {
          const now = listedPubkeys(result);
          return peers.every((peer) => now.has(peer.peerPubkey)) ? "reached" : "pending";
        },
        intervalMs: options.peerPollIntervalMs,
        timeoutMs: options.connectTimeoutMs,
        signal,
        isTransientError: () => true,
      });
      if (outcome.outcome === "reached") return;
      logger?.("peers not listed yet, connecting again");
      listed = listedPubkeys(outcome.lastObserved);
    }
  }

  function runConnect(): void {
    connectAbort?.abort();
    if (node === undefined || stopped !== undefined) return;
    const peers = peersToConnect();
    if (peers.length === 0) {
      underlying = "ready";
      update();
      return;
    }
    const controller = new AbortController();
    connectAbort = controller;
    underlying = "connecting";
    update();
    connectPeers(node.client, peers, controller.signal).then(
      () => {
        if (connectAbort !== controller || stopped !== undefined) return;
        underlying = "ready";
        update();
      },
      (error: unknown) => {
        // Aborted by a hidden tab or stop: the next show connects again.
        if (!controller.signal.aborted) logger?.(`connect ${errorCode(error)}`);
      },
    );
  }

  function settle(current: Tracking, outcome: PaymentOutcome): void {
    current.isPolling = false;
    if (outcome.outcome !== "timeout" && outcome.lastObserved !== undefined) {
      current.settled = { state: outcome.outcome, payment: outcome.lastObserved };
      void refreshChannels();
    }
    if (tracking === current) update();
  }

  function resumePayment(): void {
    const current = tracking;
    if (ops === undefined || stopped !== undefined) return;
    if (current === undefined || current.settled !== undefined || current.isPolling) return;
    current.isPolling = true;
    logger?.(`payment ${current.paymentHash} polling again`);
    ops.waitForPayment(current.paymentHash, { signal: paymentAbort.signal }).then(
      (outcome) => {
        settle(current, outcome);
      },
      (error: unknown) => {
        // Converted to "not confirmed": only a read of status Failed may show a payment failed.
        current.isPolling = false;
        logger?.(`payment ${current.paymentHash} poll ${errorCode(error)}`);
        if (tracking === current) update();
      },
    );
    update();
  }

  function onVisibilityChange(): void {
    if (stopped !== undefined) return;
    if (visibility.isHidden()) {
      connectAbort?.abort();
    } else if (node !== undefined) {
      runConnect();
      resumePayment();
      void refreshChannels();
    }
    update();
  }

  // An opening not yet ready may vanish (abandoned, or its funding tx rejected after submission):
  // remembered, it would read as lost data and stop the wallet.
  async function rememberListed(listed: readonly Channel[]): Promise<void> {
    if (stored === undefined) return;
    const known = new Set(stored.knownChannels.map((channel) => channel.channelId));
    const added = listed
      .filter((channel) => READY_STATES.has(channel.state.state_name))
      .filter((channel) => !known.has(channel.channel_id))
      .map((channel) => ({ channelId: channel.channel_id, peerPubkey: channel.pubkey }));
    if (added.length === 0) return;
    try {
      await saveStored({ ...stored, knownChannels: [...stored.knownChannels, ...added] });
    } catch (error) {
      // Recovered: the node runs on; only the check for a wiped node misses these channels.
      logger?.(`saving channels failed ${errorCode(error)}`);
    }
  }

  // A function, not the variable: stop() may set it while run() awaits.
  const isStopping = (): boolean => isStopRequested;

  async function lockStore(): Promise<boolean> {
    if (options.lockStore === undefined) return true;
    let lock: NodeLockResult;
    try {
      lock = await options.lockStore();
    } catch (error) {
      logger?.(`lock ${errorCode(error)}`);
      stopWith({ stopped: "NODE_START_FAILED" });
      return false;
    }
    if ("refuse" in lock) {
      stopWith({ stopped: lock.refuse });
      return false;
    }
    releaseLock = lock.ok.release;
    return true;
  }

  async function run(): Promise<void> {
    update();
    if (!(await lockStore())) return;
    try {
      stored = await loadOrCreate();
    } catch (error) {
      logger?.(`store ${errorCode(error)}`);
      release();
      stopWith({ stopped: "NODE_STORE_FAILED" });
      return;
    }
    if (isStopping()) return;

    const fiber = options.createFiber();
    let result: Awaited<ReturnType<typeof startInPageNode>>;
    try {
      result = await startInPageNode({
        fiber,
        config: options.config,
        keys: stored.keys,
        databasePrefix: stored.databasePrefix,
        startTimeoutMs: options.startTimeoutMs,
        knownChannelIds: stored.knownChannels.map((channel) => channel.channelId),
        ...(options.rpcLogger === undefined ? {} : { logger: options.rpcLogger }),
      });
    } catch (error) {
      logger?.(`start ${errorCode(error)}`);
      release();
      stopWith({ stopped: "NODE_START_FAILED" });
      return;
    }
    if ("refuse" in result) {
      release();
      stopWith({ stopped: result.refuse, missingChannelIds: result.missingChannelIds });
      return;
    }
    if ("timeout" in result) {
      stopWith({ stopped: result.timeout });
      const stopResult = await result.stopped;
      if ("error" in stopResult) logger?.(`stop ${stopResult.error.code}`);
      release();
      return;
    }

    node = result.started;
    channels = node.channels;
    closedChannelIds = new Set(
      channels
        .filter((channel) => channel.state.state_name === "Closed")
        .map((channel) => channel.channel_id),
    );
    ops = createUserChannelOps({
      client: node.client,
      intervals: options.intervals,
      ...(logger === undefined ? {} : { logger }),
      ...(options.nowMs === undefined ? {} : { nowMs: options.nowMs }),
    });
    if (isStopping()) return;
    try {
      nodeId = (await node.client.nodeInfo()).pubkey;
    } catch (error) {
      // Recovered: the id is only shown; the node itself started.
      logger?.(`node_info ${errorCode(error)}`);
    }
    await rememberListed(channels);
    if (isStopping()) return;
    logger?.(`node started ${nodeId ?? "unknown"}`);
    refreshTimer = setInterval(() => {
      if (!visibility.isHidden()) void refreshChannels();
    }, options.channelRefreshMs ?? DEFAULT_CHANNEL_REFRESH_MS);
    if (visibility.isHidden()) {
      underlying = peersToConnect().length === 0 ? "ready" : "connecting";
      update();
    } else {
      runConnect();
    }
  }

  // The balance shown everywhere comes from this list, so it is read again after every change.
  async function refreshChannels(): Promise<void> {
    const running = node;
    if (running === undefined || stopped !== undefined) return;
    try {
      const listed = await running.client.listChannels({ include_closed: true });
      if (node !== running || isStopping()) return;
      channels = listed;
      update();
    } catch (error) {
      // Recovered: the last list stays shown until the next refresh.
      logger?.(`list_channels ${errorCode(error)}`);
    }
  }

  async function pay(input: PayInput): Promise<LifecyclePayResult> {
    const running = node;
    const currentOps = ops;
    const isReady = underlying === "ready" && stopped === undefined && !visibility.isHidden();
    if (running === undefined || currentOps === undefined || !isReady) {
      return { wait: "NODE_NOT_READY" };
    }
    const previous = tracking?.settled === undefined ? tracking : undefined;
    const isRetry = previous?.canRetry === true && previous.invoice === input.invoice;
    if (isPaying || (previous !== undefined && (previous.isPolling || !isRetry))) {
      resumePayment();
      return { wait: "PAYMENT_IN_FLIGHT" };
    }
    isPaying = true;
    let current = previous;
    try {
      if (current === undefined) {
        // Parsed first so a hidden tab can mark this payment while pay is still running.
        const parsed = await running.client.parseInvoice(input.invoice);
        const paymentHash = parsed.invoice.data.payment_hash;
        current = { paymentHash, invoice: input.invoice, isPolling: true, canRetry: false };
        tracking = current;
      }
      current.isPolling = true;
      current.canRetry = false;
      update();
      const result = await currentOps.pay(input, { signal: paymentAbort.signal });
      if ("outcome" in result) {
        settle(current, result);
      } else if (previous === undefined) {
        tracking = undefined;
      } else {
        current.isPolling = false;
        current.canRetry = true;
      }
      update();
      return result;
    } catch (error) {
      // Kept as not confirmed: the send may have gone out. Only this invoice may be tried again.
      if (current !== undefined) {
        current.isPolling = false;
        current.canRetry = true;
      }
      update();
      throw error;
    } finally {
      isPaying = false;
    }
  }

  return {
    start() {
      if (startPromise === undefined) {
        unsubscribeVisibility = visibility.subscribe(onVisibilityChange);
        startPromise = run();
      }
      return startPromise;
    },

    async stop() {
      isStopRequested = true;
      clearInterval(refreshTimer);
      paymentAbort.abort(new Error("the node was stopped"));
      unsubscribeVisibility?.();
      unsubscribeVisibility = undefined;
      connectAbort?.abort();
      await startPromise;
      const running = node;
      node = undefined;
      ops = undefined;
      try {
        await running?.stop();
      } finally {
        release();
        if (stopped === undefined) stopWith({ stopped: "NODE_STOPPED" });
      }
    },

    pay,

    async rememberChannel(channel) {
      if (stored === undefined) throw new RangeError("the node has no stored keys yet");
      const others = stored.knownChannels.filter((known) => known.channelId !== channel.channelId);
      await saveStored({ ...stored, knownChannels: [...others, channel] });
      void refreshChannels();
    },

    channelOps: () => (stopped === undefined ? ops : undefined),

    getSnapshot: () => snapshot,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
