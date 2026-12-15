// Testnet: pays real chat questions through user node -> reseller -> service with the page's own
// chat session, then checks every node's balance moved by exactly the price and the fee.
// Opens a one-way channel from the user node if it has none ready. Prints no secret.
import process from "node:process";
import { formatCkb, SHANNONS_PER_CKB } from "@payasyouask/core";
import {
  createFiberRpcClient,
  createUserChannelOps,
  type Channel,
  type FiberRpcClient,
  type LifecyclePayResult,
} from "@payasyouask/fiber";
import { createChatSession, type ChatSessionPorts } from "#src/features/chat/chat-session.ts";
import { channelBalanceShannons } from "#src/shared/payments/payment.ts";
import type { PendingChat } from "#src/shared/node/pending-chat.ts";
import { fetchQuotes, requestChat } from "#src/shared/api/service-client.ts";
import { createSpendingStore } from "#src/shared/payments/spending-store.ts";

const FUNDING_SHANNONS = 300n * SHANNONS_PER_CKB;
const MIN_FUNDING_SHANNONS = 200n * SHANNONS_PER_CKB;
const SETTLE_MS = 3000;

function env(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === "") throw new Error(`${name} is required`);
  return value;
}

const ckb = (shannons: bigint): string => formatCkb(shannons);
const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => {
      items.clear();
    },
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

type Snapshot = {
  readonly user: bigint;
  readonly resellerIn: bigint;
  readonly resellerOut: bigint;
  readonly service: bigint;
};

const ready = (channels: readonly Channel[], peer: string): Channel[] =>
  channels.filter(
    (channel) => channel.pubkey === peer && channel.state.state_name === "ChannelReady",
  );

async function snapshot(
  nodes: { user: FiberRpcClient; reseller: FiberRpcClient; service: FiberRpcClient },
  ids: { user: string; reseller: string; service: string },
): Promise<Snapshot> {
  const [user, reseller, service] = await Promise.all([
    nodes.user.listChannels({}),
    nodes.reseller.listChannels({}),
    nodes.service.listChannels({}),
  ]);
  const sum = (channels: Channel[], read: (channel: Channel) => bigint): bigint =>
    channels.reduce((total, channel) => total + read(channel), 0n);
  return {
    user: sum(ready(user, ids.reseller), (channel) => channel.local_balance),
    resellerIn: sum(ready(reseller, ids.user), (channel) => channel.local_balance),
    resellerOut: sum(ready(reseller, ids.service), (channel) => channel.local_balance),
    service: sum(ready(service, ids.reseller), (channel) => channel.local_balance),
  };
}

async function main(): Promise<void> {
  const serviceUrl = env("SERVICE_URL", "http://127.0.0.1:8080");
  const nodes = {
    user: createFiberRpcClient({ url: env("USER_RPC_URL") }),
    reseller: createFiberRpcClient({ url: env("RESELLER_RPC_URL") }),
    service: createFiberRpcClient({ url: env("SERVICE_RPC_URL") }),
  };
  const [userInfo, resellerInfo, serviceInfo] = await Promise.all([
    nodes.user.nodeInfo(),
    nodes.reseller.nodeInfo(),
    nodes.service.nodeInfo(),
  ]);
  const ids = { user: userInfo.pubkey, reseller: resellerInfo.pubkey, service: serviceInfo.pubkey };
  const ops = createUserChannelOps({
    client: nodes.user,
    intervals: {
      pollIntervalMs: 1000,
      openTimeoutMs: 900_000,
      payTimeoutMs: 60_000,
      closeTimeoutMs: 900_000,
    },
  });

  const channels = await ops.listChannels({ pubkey: ids.reseller });
  if (channelBalanceShannons(channels) === 0n) {
    const startedAt = Date.now();
    const opened = await ops.openOneWayChannel({
      resellerPubkey: ids.reseller,
      resellerAddress: env("RESELLER_P2P_ADDRESS"),
      fundingShannons: FUNDING_SHANNONS,
      minFundingShannons: MIN_FUNDING_SHANNONS,
    });
    const isReached = "outcome" in opened && opened.outcome === "reached";
    console.log(
      `open channel ${isReached ? "ChannelReady" : JSON.stringify(opened, (_k, v: unknown) => (typeof v === "bigint" ? String(v) : v))} in ${String(Math.round((Date.now() - startedAt) / 1000))} s`,
    );
    if (!isReached) process.exit(1);
  }

  let pending: PendingChat | undefined;
  const storage = memoryStorage();
  const ports: ChatSessionPorts = {
    servicePubkey: ids.service,
    fetchQuotes: () => fetchQuotes(fetch, serviceUrl),
    requestChat: (request) => requestChat(fetch, serviceUrl, request),
    pay: async (input, onPaymentHash): Promise<LifecyclePayResult> => {
      const result = await ops.pay(input);
      if ("paymentHash" in result) onPaymentHash(result.paymentHash);
      return result;
    },
    waitForPayment: (paymentHash) => ops.waitForPayment(paymentHash),
    readBalanceShannons: async () =>
      channelBalanceShannons(await ops.listChannels({ pubkey: ids.reseller })),
    store: {
      load: () => Promise.resolve(pending),
      save: (record) => {
        pending = record;
        return Promise.resolve();
      },
      clear: () => {
        pending = undefined;
        return Promise.resolve();
      },
    },
    spending: createSpendingStore(() => storage, Date.now),
    nowMs: Date.now,
    newMessageId: () => crypto.randomUUID(),
    sleep,
    scheduleQuoteRefresh: (run, delayMs) => {
      const timer = setTimeout(run, delayMs);
      return () => {
        clearTimeout(timer);
      };
    },
    intervals: {
      balancePollMs: 1000,
      balanceTimeoutMs: 10_000,
      answerRetryMs: 3000,
      answerAttempts: 3,
      quoteRefreshMinMs: 5000,
    },
  };
  const session = createChatSession(ports);
  const quoteAt = Date.now();
  await session.start();
  const shown = session.getState().quote;
  if (shown.kind !== "ready") throw new Error(`quotes ${shown.kind}`);
  console.log(
    `quotes: ${String(shown.quotes.length)} models in ${String(Date.now() - quoteAt)} ms`,
  );

  const asks = env("ASKS", "auto|Say hello in five words.").split(";;");
  let failures = 0;
  for (const ask of asks) {
    const [model = "auto", prompt = "Hi"] = ask.split("|");
    session.selectModel(model);
    const quote = session.getState().quote;
    if (quote.kind !== "ready" || quote.model !== model) throw new Error(`no quote for ${model}`);
    const before = await snapshot(nodes, ids);
    const marks: string[] = [];
    let lastStatus = "";
    const startedAt = Date.now();
    const unsubscribe = session.subscribe(() => {
      const message = session.getState().messages.at(-1);
      if (message !== undefined && message.status !== lastStatus) {
        lastStatus = message.status;
        marks.push(`${message.status} +${String(Date.now() - startedAt)}ms`);
      }
      if (
        message?.status === "answering" &&
        message.answer !== "" &&
        !marks.some((m) => m.startsWith("first token"))
      ) {
        marks.push(`first token +${String(Date.now() - startedAt)}ms`);
      }
    });
    await session.send(prompt);
    unsubscribe();
    const message = session.getState().messages.at(-1);
    if (message === undefined) throw new Error("no message was shown");
    await sleep(SETTLE_MS);
    const after = await snapshot(nodes, ids);
    const receipt = message.receipt;
    console.log(
      `\n[${model}] "${prompt}" -> ${message.status} by ${message.model} in ${String(Date.now() - startedAt - SETTLE_MS)} ms`,
    );
    console.log(`  timeline: ${marks.join(", ")}`);
    console.log(`  answer: ${message.answer.replaceAll("\n", " ").slice(0, 160)}`);
    if (receipt === undefined) {
      failures += 1;
      console.log(`  NO RECEIPT refusal=${message.refusal ?? "-"}`);
      continue;
    }
    const paid = before.user - after.user;
    const expected = receipt.priceShannons + receipt.feeShannons;
    const resellerGain =
      after.resellerIn - before.resellerIn - (before.resellerOut - after.resellerOut);
    const serviceGain = after.service - before.service;
    const checks = [
      ["user paid price + fee", paid === expected, `${ckb(paid)} vs ${ckb(expected)}`],
      [
        "service got the price",
        serviceGain === receipt.priceShannons,
        `${ckb(serviceGain)} vs ${ckb(receipt.priceShannons)}`,
      ],
      [
        "reseller kept the fee",
        resellerGain === receipt.feeShannons,
        `${ckb(resellerGain)} vs ${ckb(receipt.feeShannons)}`,
      ],
      [
        "quoted fee not passed",
        receipt.feeShannons <= quote.quote.feeShannons,
        `${ckb(receipt.feeShannons)} <= ${ckb(quote.quote.feeShannons)}`,
      ],
    ] as const;
    for (const [name, isOk, detail] of checks) {
      if (!isOk) failures += 1;
      console.log(`  ${isOk ? "PASS" : "FAIL"} ${name}: ${detail}`);
    }
  }
  session.stop();
  console.log(`\n${failures === 0 ? "ALL PASS" : `${String(failures)} FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

await main();
