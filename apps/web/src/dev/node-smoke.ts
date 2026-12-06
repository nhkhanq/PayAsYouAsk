// Development page: start, open, pay, list, close on testnet. Prints hashes and statuses only.
import {
  createUserChannelOps,
  startInPageNode,
  type Channel,
  type InPageNode,
  type Script,
  type UserChannelOps,
} from "@payasyouask/fiber";
import { toBrowserConfig } from "#src/node/browser-config.ts";
import { createFiberJsInstance } from "#src/node/fiber-js-instance.ts";

const KEYS_ITEM = "payasyouask-dev-node-keys";
const CHANNELS_ITEM = "payasyouask-dev-channel-ids";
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
let node: InPageNode | undefined;
let ops: UserChannelOps | undefined;
let openedChannelId: string | undefined;

function log(line: string): void {
  if (transcript !== null) transcript.textContent += `${new Date().toISOString()} ${line}\n`;
}

function field(name: string): string {
  const value = form === null ? null : new FormData(form).get(name);
  return typeof value === "string" ? value.trim() : "";
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}

// Development only: real key storage and backup are a separate feature.
function loadKeys(): { nodeKey: Uint8Array; ckbKey: Uint8Array } {
  const stored = localStorage.getItem(KEYS_ITEM);
  if (stored !== null) {
    const [nodeHex = "", ckbHex = ""] = stored.split(":");
    return { nodeKey: fromHex(nodeHex), ckbKey: fromHex(ckbHex) };
  }
  const keys = {
    nodeKey: crypto.getRandomValues(new Uint8Array(32)),
    ckbKey: crypto.getRandomValues(new Uint8Array(32)),
  };
  localStorage.setItem(KEYS_ITEM, `${toHex(keys.nodeKey)}:${toHex(keys.ckbKey)}`);
  return keys;
}

function knownChannelIds(): string[] {
  return (localStorage.getItem(CHANNELS_ITEM) ?? "").split(",").filter((id) => id !== "");
}

function describe(channel: Channel): string {
  const balance = `local=${String(channel.local_balance)} remote=${String(channel.remote_balance)}`;
  const oneWay = `one_way=${String(channel.is_one_way)}`;
  return `${channel.channel_id} ${channel.state.state_name} ${oneWay} ${balance}`;
}

function requireOps(): UserChannelOps {
  if (ops === undefined) throw new Error("start the node first");
  return ops;
}

let isStarting = false;

async function startNode(): Promise<void> {
  const fiber = createFiberJsInstance();
  const config = toBrowserConfig(fiber.getDefaultConfig("testnet", `${location.origin}/ckb`));
  const result = await startInPageNode({
    fiber,
    config,
    keys: loadKeys(),
    databasePrefix: DATABASE_PREFIX,
    startTimeoutMs: 120_000,
    knownChannelIds: knownChannelIds(),
    logger: (entry) => {
      log(`rpc ${entry.method} ${entry.outcome}${entry.errorCode ? ` ${entry.errorCode}` : ""}`);
    },
  });
  if ("refuse" in result) {
    log(`start: ${result.refuse}`);
    return;
  }
  if ("timeout" in result) {
    log(`start: ${result.timeout}, stopping`);
    log(`stop: ${"ok" in (await result.stopped) ? "done" : "failed"}`);
    return;
  }
  node = result.started;
  ops = createUserChannelOps({ client: node.client, intervals: INTERVALS, logger: log });
  log(`started; node ${(await node.client.nodeInfo()).pubkey}`);
  for (const channel of node.channels) log(`restored ${describe(channel)}`);
}

const steps: Readonly<Record<string, () => Promise<void>>> = {
  async start() {
    // One node per IndexedDB prefix: a second instance on the same store is not supported.
    if (isStarting || node !== undefined) {
      log("start refused: a node is already running; stop it first");
      return;
    }
    isStarting = true;
    try {
      await startNode();
    } finally {
      isStarting = false;
    }
  },
  async open() {
    const result = await requireOps().openOneWayChannel({
      resellerPubkey: field("resellerPubkey"),
      resellerAddress: field("resellerAddress"),
      fundingShannons: BigInt(field("fundingShannons")),
      minFundingShannons: 0n,
    });
    if ("refuse" in result) {
      log(`open refused ${result.refuse}`);
      return;
    }
    const channel = result.lastObserved;
    log(`open ${result.outcome} ${channel === undefined ? "" : describe(channel)}`);
    if (channel !== undefined) {
      openedChannelId = channel.channel_id;
      localStorage.setItem(CHANNELS_ITEM, [...knownChannelIds(), channel.channel_id].join(","));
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
      const result = await requireOps().pay(input);
      const shown =
        "refuse" in result
          ? `refuse ${result.refuse}`
          : "wait" in result
            ? `wait ${result.wait} ${result.paymentHash}`
            : `${result.outcome} ${result.paymentHash} fee=${String(result.lastObserved?.fee)}`;
      log(`pay ${String(index + 1)}: ${shown}`);
    }
  },
  async list() {
    for (const channel of await requireOps().listChannels({ include_closed: true })) {
      log(`list ${describe(channel)}`);
    }
  },
  async close() {
    const channelId = openedChannelId ?? knownChannelIds().at(-1);
    if (channelId === undefined) throw new Error("no channel to close");
    const closeScript = JSON.parse(field("closeScript")) as Script;
    const result = await requireOps().closeChannel({ channelId, closeScript, feeRate: 1000n });
    log(`close ${result.outcome} ${channelId}`);
  },
  async stop() {
    await node?.stop();
    node = undefined;
    ops = undefined;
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
