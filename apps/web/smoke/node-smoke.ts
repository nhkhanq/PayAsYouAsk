// Development page on testnet: start, open, pay, list, close, back up, wipe, restore, withdraw,
// sweep. Prints hashes, codes and statuses only: never keys, passwords or backup bytes.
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
import { toBrowserConfig } from "#src/shared/node/browser-config.ts";
import { createFiberJsInstance } from "#src/shared/node/fiber-js-instance.ts";
import {
  CONNECT_TIMEOUT_MS,
  LOCK_WAIT_MS,
  PEER_POLL_INTERVAL_MS,
} from "#src/shared/node/node-runtime.ts";
import { createPageVisibility } from "#src/shared/node/page-visibility.ts";
import { acquireSingleTabLock, nodeLockName } from "#src/shared/node/single-tab-lock.ts";
import { bytesToHex } from "#src/shared/node/stored-node.ts";
import { openPageCkbClient } from "#src/shared/api/ckb-client.ts";
import { deleteFiberDatabases } from "#src/features/wallet/clear-data.ts";
import { backupFileName, createBackupFile } from "#src/features/wallet/key-backup-file.ts";
import { restoreFromBackupFile, type RestoreStore } from "#src/features/wallet/restore-keys.ts";
import { createCccSweepPort, onChainAddress, sweepOnChain } from "#src/features/wallet/sweep.ts";
import { parseWithdrawAddress } from "#src/features/wallet/withdraw-address.ts";
import { withdrawChannel } from "#src/features/wallet/withdraw.ts";
import {
  createCccFundingChain,
  prepareFunding,
  type FundFromJoyIdDeps,
  type FundingSession,
  type FundOutcome,
} from "#src/features/wallet/fund-from-joyid.ts";
import {
  connectJoyId,
  isInstalledApp,
  JOYID_TESTNET_APP_URL,
  openSigningPopup,
  signUrl,
} from "#src/features/wallet/joyid-popup.ts";

const KEYS_ITEM = "payasyouask-dev-node-keys";
const CHANNELS_ITEM = "payasyouask-dev-channel-ids";
const KNOWN_CHANNELS_ITEM = "payasyouask-dev-known-channels";
const DATABASE_PREFIX = "/payasyouask/testnet";
const MAX_FEE_RATE_PER_THOUSAND = 150n;
const SWEEP_INTERVALS = { pollIntervalMs: 3000, timeoutMs: 180_000 };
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
let fundingSession: FundingSession | undefined;
const ckbClient = openPageCkbClient(location.origin).value;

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

// The dev store keeps one fixed prefix, no backup mark and no redemption in progress; the restored keys go to localStorage.
const restoreStore: RestoreStore = {
  load: () => localStore.load(),
  loadSetup: () => Promise.resolve(undefined),
  replaceNode: (node) => localStore.save(node),
  saveBackupMark: () => Promise.resolve(),
};

async function requireStored(): Promise<StoredNode> {
  const stored = await localStore.load();
  if (stored === undefined) throw new Error("no keys yet: start the node first");
  return stored;
}

async function listDatabases(when: string): Promise<void> {
  const names = (await indexedDB.databases()).map((database) => database.name ?? "");
  log(`databases ${when}: ${names.join(", ")}`);
}

function download(bytes: Uint8Array, name: string): void {
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

async function stopNode(): Promise<void> {
  const running = lifecycle;
  lifecycle = undefined;
  await running?.stop();
}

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

function joyIdFundingDeps(): FundFromJoyIdDeps {
  return {
    joyId: {
      isInstalledApp,
      connect: () =>
        connectJoyId({
          joyidAppUrl: JOYID_TESTNET_APP_URL,
          redirectUrl: location.href,
          name: "PayAsYouAsk dev",
        }),
      openSigning: (request, deadlineMs) =>
        openSigningPopup({
          host: window,
          url: signUrl(request, JOYID_TESTNET_APP_URL),
          joyidOrigin: new URL(JOYID_TESTNET_APP_URL).origin,
          deadlineMs,
        }),
    },
    chain: createCccFundingChain(ckbClient),
    ops: () => lifecycle?.channelOps(),
    rememberChannel: (known) => requireLifecycle().rememberChannel(known),
    reseller: {
      pubkey: field("resellerPubkey"),
      address: field("resellerAddress"),
      minFundingShannons: 0n,
    },
    appName: "PayAsYouAsk dev",
    redirectUrl: location.href,
    nowMs: Date.now,
    logger: log,
  };
}

function describeFunding(funding: FundOutcome): string {
  switch (funding.kind) {
    case "funded":
      return `funded ${describeChannel(funding.channel)}`;
    case "refused":
      return `refused ${funding.code}`;
    case "unconfirmed":
      return `unconfirmed ${funding.stage} ${funding.channelId}`;
    default:
      return funding.kind;
  }
}

const steps: Readonly<Record<string, () => Promise<void>>> = {
  // The connect popup opens inside this tap; signing is a second tap, as JoyID needs.
  async joyidFund() {
    const prepared = await prepareFunding(joyIdFundingDeps(), BigInt(field("fundingShannons")));
    if (prepared.kind !== "awaiting-signature") {
      log(`joyid fund ${describeFunding(prepared)}`);
      return;
    }
    fundingSession = prepared.session;
    log(`joyid fund opened ${prepared.session.channelId}: tap Sign in JoyID within 4 minutes`);
  },
  async joyidSign() {
    if (fundingSession === undefined) throw new Error("fund from JoyID first");
    const funding = await fundingSession.sign();
    if (funding.kind === "funded") openedChannelId = funding.channel.channel_id;
    log(`joyid sign ${describeFunding(funding)}`);
  },
  async joyidCancel() {
    if (fundingSession === undefined) throw new Error("fund from JoyID first");
    log(`joyid cancel ${describeFunding(await fundingSession.cancel())}`);
  },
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
    await stopNode();
    log("stopped");
  },
  async address() {
    const { ckbKey } = (await requireStored()).keys;
    const port = createCccSweepPort(ckbClient, ckbKey);
    log(`address ${await onChainAddress(ckbClient, ckbKey)}`);
    log(`onChainShannons ${String(await port.onChainShannons())}`);
  },
  async backup() {
    const password = field("backupPassword");
    const made = await createBackupFile({
      keys: (await requireStored()).keys,
      password,
      passwordAgain: password,
    });
    if ("refuse" in made) {
      log(`backup refused ${made.refuse}`);
      return;
    }
    download(made.ok, backupFileName(Date.now()));
    log(`backup saved ${String(made.ok.length)} bytes`);
  },
  async wipe() {
    await stopNode();
    await listDatabases("before wipe");
    for (const item of [KEYS_ITEM, CHANNELS_ITEM, KNOWN_CHANNELS_ITEM]) {
      localStorage.removeItem(item);
    }
    const deleted = await deleteFiberDatabases(indexedDB, DATABASE_PREFIX);
    log(`wiped ${deleted.join(", ")}`);
    await listDatabases("after wipe");
  },
  async restore() {
    const file = form === null ? null : new FormData(form).get("backupFile");
    if (!(file instanceof File)) throw new Error("choose a backup file");
    const result = await restoreFromBackupFile({
      bytes: new Uint8Array(await file.arrayBuffer()),
      password: field("backupPassword"),
      store: restoreStore,
      stopNode,
      lockStore: () =>
        acquireSingleTabLock(navigator.locks, nodeLockName(DATABASE_PREFIX), LOCK_WAIT_MS),
      // Ignored by the dev store, which keeps its one prefix; its old node data is deleted below.
      newDatabasePrefix: () => `dev-restore:${crypto.randomUUID()}`,
      readOnChainShannons: (keys) => createCccSweepPort(ckbClient, keys.ckbKey).onChainShannons(),
    });
    log(`restore ${"ok" in result ? result.ok : result.refuse}`);
    if ("ok" in result && result.ok === "RESTORED") {
      const deleted = await deleteFiberDatabases(indexedDB, DATABASE_PREFIX);
      log(`deleted the replaced node's data ${deleted.join(", ")}; reload, then start`);
    }
  },
  async withdraw() {
    const address = field("withdrawAddress");
    const parsed = await parseWithdrawAddress(address, ckbClient);
    if ("refuse" in parsed) {
      log(`withdraw refused ${parsed.refuse}`);
      return;
    }
    const result = await withdrawChannel({
      ops: requireOps(),
      snapshot: requireLifecycle().getSnapshot(),
      closeScript: parsed.ok,
    });
    if ("refuse" in result) log(`withdraw refused ${result.refuse}`);
    else if (result.outcome === "reached") {
      log(`withdraw reached ${result.closingTxHash} to ${address}`);
    } else log(`withdraw ${result.outcome} ${result.channelId}`);
  },
  async sweep() {
    const address = field("withdrawAddress");
    const parsed = await parseWithdrawAddress(address, ckbClient);
    if ("refuse" in parsed) {
      log(`sweep refused ${parsed.refuse}`);
      return;
    }
    const ops = lifecycle?.channelOps();
    const result = await sweepOnChain({
      port: createCccSweepPort(ckbClient, (await requireStored()).keys.ckbKey),
      to: parsed.ok,
      channels: ops && (await ops.listChannels({ include_closed: true })),
      // The dev store saves no redemption progress.
      loadSetup: () => Promise.resolve(undefined),
      intervals: SWEEP_INTERVALS,
      logger: log,
    });
    log(
      "refuse" in result
        ? `sweep refused ${result.refuse}`
        : `sweep ${result.outcome} ${result.txHash} to ${address}`,
    );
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
