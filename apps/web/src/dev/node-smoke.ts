// Development page: start, open, pay, list, close on testnet. Prints hashes and statuses only.
import {
  createNodeLifecycle,
  type Channel,
  type KnownChannel,
  type NodeLifecycle,
  type NodeSnapshot,
  type NodeStore,
  type Script,
  type StoredNode,
  type UserChannelOps,
} from "@payasyouask/fiber";
import { toBrowserConfig } from "#src/node/browser-config.ts";
import { createFiberJsInstance } from "#src/node/fiber-js-instance.ts";
import { CONNECT_TIMEOUT_MS, LOCK_WAIT_MS, PEER_POLL_INTERVAL_MS } from "#src/node/node-runtime.ts";
import { createPageVisibility } from "#src/node/page-visibility.ts";
import { acquireSingleTabLock, nodeLockName } from "#src/node/single-tab-lock.ts";
import { bytesToHex } from "#src/node/stored-node.ts";

const KEYS_ITEM = "payasyouask-dev-node-keys";
const CHANNELS_ITEM = "payasyouask-dev-channel-ids";
const KNOWN_CHANNELS_ITEM = "payasyouask-dev-known-channels";
const DATABASE_PREFIX = "/payasyouask/testnet";
const MAX_FEE_RATE_PER_THOUSAND = 150n;
const INTERVALS = {
  pollIntervalMs: 1000,
  openTimeoutMs: 300_000,
  payTimeoutMs: 60_000,
  closeTimeoutMs: 300_000,
};

const form = document.querySelector<HTMLFormElement>("#node-smoke");
const transcript = document.querySelector<HTMLPreElement>("#transcript");
const statusLine = document.querySelector<HTMLParagraphElement>("#status");
let lifecycle: NodeLifecycle | undefined;
let openedChannelId: string | undefined;

function log(line: string): void {
  if (transcript !== null) transcript.textContent += `${new Date().toISOString()} ${line}\n`;
}

function field(name: string): string {
  const value = form === null ? null : new FormData(form).get(name);
  return typeof value === "string" ? value.trim() : "";
}

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}

function readKnownChannels(): KnownChannel[] {
  const parsed: unknown = JSON.parse(localStorage.getItem(KNOWN_CHANNELS_ITEM) ?? "[]");
  return Array.isArray(parsed) ? (parsed as KnownChannel[]) : [];
}

// Channel ids saved before peers were stored get the reseller typed in the form.
function knownChannels(): KnownChannel[] {
  const known = readKnownChannels();
  const ids = new Set(known.map((channel) => channel.channelId));
  const address = field("resellerAddress");
  const legacy = (localStorage.getItem(CHANNELS_ITEM) ?? "")
    .split(",")
    .filter((id) => id !== "" && !ids.has(id))
    .map((channelId) => ({
      channelId,
      peerPubkey: field("resellerPubkey"),
      ...(address === "" ? {} : { peerAddress: address }),
    }));
  return [...known, ...legacy];
}

// Development only: keys stay in localStorage so the funded testnet node keeps working.
const localStore: NodeStore = {
  load() {
    const stored = localStorage.getItem(KEYS_ITEM);
    if (stored === null) return Promise.resolve(undefined);
    const [nodeHex = "", ckbHex = ""] = stored.split(":");
    return Promise.resolve({
      keys: { nodeKey: fromHex(nodeHex), ckbKey: fromHex(ckbHex) },
      databasePrefix: DATABASE_PREFIX,
      knownChannels: knownChannels(),
    });
  },
  save(node: StoredNode) {
    localStorage.setItem(
      KEYS_ITEM,
      `${bytesToHex(node.keys.nodeKey)}:${bytesToHex(node.keys.ckbKey)}`,
    );
    localStorage.setItem(CHANNELS_ITEM, node.knownChannels.map((c) => c.channelId).join(","));
    localStorage.setItem(KNOWN_CHANNELS_ITEM, JSON.stringify(node.knownChannels));
    return Promise.resolve();
  },
};

function describeChannel(channel: Channel): string {
  const balance = `local=${String(channel.local_balance)} remote=${String(channel.remote_balance)}`;
  const oneWay = `one_way=${String(channel.is_one_way)}`;
  return `${channel.channel_id} ${channel.state.state_name} ${oneWay} ${balance}`;
}

function describeSnapshot(snapshot: NodeSnapshot): string {
  if ("stopped" in snapshot) {
    const missing =
      "missingChannelIds" in snapshot ? ` ${snapshot.missingChannelIds.join(",")}` : "";
    return `stopped ${snapshot.stopped}${missing}`;
  }
  return `phase ${snapshot.phase}`;
}

function watch(node: NodeLifecycle): void {
  let lastLine = "";
  let lastPayment = "";
  let hasListedChannels = false;
  node.subscribe(() => {
    const snapshot = node.getSnapshot();
    const line = describeSnapshot(snapshot);
    if (line !== lastLine) {
      lastLine = line;
      log(line);
      if (statusLine !== null) statusLine.textContent = line;
    }
    if (!("phase" in snapshot)) return;
    if (!hasListedChannels && snapshot.nodeId !== undefined) {
      hasListedChannels = true;
      log(`node ${snapshot.nodeId}`);
      for (const channel of snapshot.channels) log(`restored ${describeChannel(channel)}`);
    }
    const { payment } = snapshot;
    const shown = payment === undefined ? "" : `payment ${payment.paymentHash} ${payment.state}`;
    if (shown !== lastPayment) {
      lastPayment = shown;
      if (shown !== "") log(shown);
    }
  });
}

function requireOps(): UserChannelOps {
  const ops = lifecycle?.channelOps();
  if (ops === undefined) throw new Error("start the node first");
  return ops;
}

function requireLifecycle(): NodeLifecycle {
  if (lifecycle === undefined) throw new Error("start the node first");
  return lifecycle;
}

function createLifecycle(): NodeLifecycle {
  const fiber = createFiberJsInstance();
  const config = toBrowserConfig(fiber.getDefaultConfig("testnet", `${location.origin}/ckb`));
  return createNodeLifecycle({
    createFiber: () => fiber,
    config,
    store: localStore,
    visibility: createPageVisibility(document),
    newDatabasePrefix: () => DATABASE_PREFIX,
    lockStore: () =>
      acquireSingleTabLock(navigator.locks, nodeLockName(DATABASE_PREFIX), LOCK_WAIT_MS),
    startTimeoutMs: 120_000,
    peerPollIntervalMs: PEER_POLL_INTERVAL_MS,
    connectTimeoutMs: CONNECT_TIMEOUT_MS,
    intervals: INTERVALS,
    logger: log,
    rpcLogger: (entry) => {
      log(`rpc ${entry.method} ${entry.outcome}${entry.errorCode ? ` ${entry.errorCode}` : ""}`);
    },
  });
}

const steps: Readonly<Record<string, () => Promise<void>>> = {
  async start() {
    // One node per IndexedDB prefix: a second instance on the same store is not supported.
    if (lifecycle !== undefined) {
      log("start refused: a node is already running; stop it first");
      return;
    }
    lifecycle = createLifecycle();
    watch(lifecycle);
    await lifecycle.start();
  },
  async open() {
    const resellerPubkey = field("resellerPubkey");
    const resellerAddress = field("resellerAddress");
    const result = await requireOps().openOneWayChannel({
      resellerPubkey,
      resellerAddress,
      fundingShannons: BigInt(field("fundingShannons")),
      minFundingShannons: 0n,
    });
    if ("refuse" in result) {
      log(`open refused ${result.refuse}`);
      return;
    }
    const channel = result.lastObserved;
    log(`open ${result.outcome} ${channel === undefined ? "" : describeChannel(channel)}`);
    if (channel !== undefined) {
      openedChannelId = channel.channel_id;
      await requireLifecycle().rememberChannel({
        channelId: channel.channel_id,
        peerPubkey: resellerPubkey,
        peerAddress: resellerAddress,
      });
    }
  },
  async pay() {
    const quote = {
      amountShannons: BigInt(field("amountShannons")),
      payeePublicKey: field("servicePubkey"),
      currency: "Fibt" as const,
      routingFeeShannons: BigInt(field("feeShannons")),
    };
    const invoices = field("invoices")
      .split(/\s+/)
      .filter((line) => line !== "");
    for (const [index, invoice] of invoices.entries()) {
      const input = { invoice, quote, maxFeeRatePerThousand: MAX_FEE_RATE_PER_THOUSAND };
      const result = await requireLifecycle().pay(input);
      const shown =
        "refuse" in result
          ? `refuse ${result.refuse}`
          : "wait" in result
            ? `wait ${result.wait}${"paymentHash" in result ? ` ${result.paymentHash}` : ""}`
            : `${result.outcome} ${result.paymentHash} fee=${String(result.lastObserved?.fee)}`;
      log(`pay ${String(index + 1)}: ${shown}`);
    }
  },
  async list() {
    for (const channel of await requireOps().listChannels({ include_closed: true })) {
      log(`list ${describeChannel(channel)}`);
    }
  },
  async close() {
    const channelId = openedChannelId ?? knownChannels().at(-1)?.channelId;
    if (channelId === undefined) throw new Error("no channel to close");
    const closeScript = JSON.parse(field("closeScript")) as Script;
    const result = await requireOps().closeChannel({ channelId, closeScript, feeRate: 1000n });
    log(`close ${result.outcome} ${channelId}`);
  },
  async stop() {
    const running = lifecycle;
    lifecycle = undefined;
    await running?.stop();
    log("stopped");
  },
};

form?.addEventListener("click", (event) => {
  const step = event.target instanceof HTMLButtonElement ? event.target.dataset.step : undefined;
  const run = step === undefined ? undefined : steps[step];
  if (run === undefined) return;
  run().catch((error: unknown) => {
    const code = error instanceof Error && "code" in error ? String(error.code) : "ERROR";
    log(`${step ?? ""} failed: ${code} ${error instanceof Error ? error.name : ""}`);
  });
});
