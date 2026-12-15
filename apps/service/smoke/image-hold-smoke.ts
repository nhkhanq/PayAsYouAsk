// Three real hold payments pinned to the hold channel of GET /v1/routes: delivered, failed, stuck.
// Opens no channel; prints statuses and balances, never a secret.
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import process from "node:process";
import type { FiberCurrency } from "@payasyouask/core";
import {
  createFiberRpcClient,
  FiberRpcError,
  isOutcomeUnknown,
  paymentSettledState,
  pollUntil,
  type Channel,
  type CkbInvoiceStatus,
  type FiberRpcClient,
  type PaymentResult,
  type RouterHop,
} from "@payasyouask/fiber";
import {
  createChannelRoutes,
  DEFAULT_HOP_TLC_EXPIRY_DELTA_MS,
  pinnedFinalTlcExpiryDeltaMs,
  type ChannelRoute,
} from "#src/payments/channel-routes.ts";
import { createSimulatedImageGenerator } from "#src/media/image-generator.ts";
import { createImageJobs, type ImageJobs } from "#src/media/image-jobs.ts";
import { createFiberInvoiceNode } from "#src/payments/invoice-node.ts";
import { createF402Gate } from "#src/payments/f402-gate.ts";
import { createLogger } from "#src/logging/logger.ts";
import { createQuoteBook, type QuoteBook } from "#src/pricing/quote-book.ts";
import {
  PLACEHOLDER_IMAGE_QUOTE_TABLE,
  PLACEHOLDER_QUOTE_TABLE,
  type QuoteTable,
} from "#src/pricing/quote.ts";
import { createServiceServer } from "#src/http/server.ts";
import { createMemoryUsedTokenStore } from "#src/payments/used-tokens.ts";

const CURRENCIES: readonly FiberCurrency[] = ["Fibb", "Fibt", "Fibd"];
const PUBKEY_PATTERN = /^0[23][0-9a-f]{64}$/;
const MODEL = "test-image-model";
const FAILING_PROMPT = "smoke image that fails";
const STUCK_PROMPT = "smoke image that never finishes";
const PAYMENT_POLL_INTERVAL_MS = 500;
const PAYMENT_POLL_TIMEOUT_MS = 60_000;
const HOLD_LIMIT_MS = 600_000;
const SMOKE_STUCK_HOLD_LIMIT_MS = 20_000;
const STUCK_MARGIN_MS = 15_000;
// Long enough to read which service channel carries the hold before it is settled or cancelled.
const GENERATION_DELAY_MS = 3000;
const OBSERVE_TIMEOUT_MS = 15_000;
const QUIET_TRIES = 20;
// About 15 s at the payment poll interval.
const INVOICE_POLL_TRIES = 30;
const GRAPH_PAGE_LIMIT = 500n;
const GRAPH_MAX_PAGES = 50;
const EXPIRY_TOO_SMALL = "incoming_tlc_expiry is too small";

type Paid = {
  readonly payment: PaymentResult;
  readonly elapsedMs: number;
  readonly router: readonly RouterHop[];
};
type Pinned = {
  readonly router: readonly RouterHop[];
  readonly amountShannons: bigint;
  /** The same route with fnn's default final expiry, for a send refused as too short. */
  readonly withDefaultExpiry: () => Promise<readonly RouterHop[] | undefined>;
};
type Snapshot = {
  readonly payer: Channel | undefined;
  readonly hold: Channel | undefined;
  readonly chat: Channel | undefined;
};

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  return value;
}

function check(isPassed: boolean, label: string): void {
  console.log(`${isPassed ? "PASS" : "FAIL"} ${label}`);
  if (!isPassed) process.exitCode = 1;
}

function clientFor(url: string): FiberRpcClient {
  const authToken = process.env.FIBER_RPC_TOKEN;
  return createFiberRpcClient(
    authToken === undefined || authToken === "" ? { url } : { url, authToken },
  );
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason as Error);
      },
      { once: true },
    );
  });
}

const bare = (hash: string): string => (hash.startsWith("0x") ? hash.slice(2) : hash);
const show = (value: bigint | undefined): string => (value === undefined ? "?" : String(value));
const minutes = (ms: bigint): string => `${String(ms)} ms (${String(ms / 60_000n)} min)`;
const refusal = (error: FiberRpcError): string => `${error.code} ${error.message}`;

function printRouter(router: readonly RouterHop[]): void {
  for (const hop of router) {
    console.log(
      `hop target=${hop.target} channel=${hop.channel_outpoint} ` +
        `amount_received=${String(hop.amount_received)} ` +
        `incoming_tlc_expiry=${minutes(hop.incoming_tlc_expiry)}`,
    );
  }
  const first = router[0];
  if (first !== undefined) {
    console.log(`payer's worst-case hold: ${minutes(first.incoming_tlc_expiry)}`);
  }
}

// The delta the hop announced for its side of the channel, from the payer's graph (README:1352).
async function hopTlcExpiryDeltaMs(
  client: FiberRpcClient,
  outpoint: string,
  hopPubkey: string,
): Promise<bigint | undefined> {
  let after: string | undefined;
  for (let page = 0; page < GRAPH_MAX_PAGES; page += 1) {
    const result = await client.graphChannels({
      limit: GRAPH_PAGE_LIMIT,
      ...(after === undefined ? {} : { after }),
    });
    const info = result.channels.find((channel) => channel.channel_outpoint === outpoint);
    if (info !== undefined) {
      const update =
        info.node1 === hopPubkey ? info.update_info_of_node1 : info.update_info_of_node2;
      return update?.tlc_expiry_delta;
    }
    if (result.channels.length === 0) return undefined;
    after = result.last_cursor;
  }
  return undefined;
}

function hopFallbackMs(): bigint {
  const raw = process.env.PAYER_HOP_TLC_EXPIRY_DELTA_MS;
  if (raw === undefined || raw === "") return DEFAULT_HOP_TLC_EXPIRY_DELTA_MS;
  if (!/^[0-9]+$/.test(raw)) throw new Error("PAYER_HOP_TLC_EXPIRY_DELTA_MS must be milliseconds");
  return BigInt(raw);
}

// Simulated: a fixed rate of 1 US cent per CKB, so the smoke needs no rate source.
const bookFor = (prices: QuoteTable): QuoteBook =>
  createQuoteBook({
    prices,
    rate: () => ({ ckbRateMicroUsdCentsPerCkb: 1_000_000n, observedAtMs: Date.now() }),
    feeRatePpm: 100_000n,
    now: () => Date.now(),
    maxRateAgeMs: 120_000,
    validitySec: 60,
    isSimulated: true,
  });

async function main(): Promise<void> {
  const serviceUrl = requireEnv("FIBER_RPC_URL");
  const payerUrl = requireEnv("PAYER_RPC_URL");
  const currency = CURRENCIES.find((candidate) => candidate === process.env.FIBER_CURRENCY);
  if (currency === undefined) throw new Error("FIBER_CURRENCY must be Fibb, Fibt or Fibd");
  const via = process.env.PAYER_VIA_PUBKEY?.toLowerCase().replace(/^0x/, "");
  if (via !== undefined && via !== "" && !PUBKEY_PATTERN.test(via)) {
    throw new Error("PAYER_VIA_PUBKEY must be a compressed public key in hex");
  }
  const viaPubkey = via === "" ? undefined : via;

  const serviceClient = clientFor(serviceUrl);
  const payerClient = clientFor(payerUrl);
  const serviceNode = await serviceClient.nodeInfo();
  const payerNode = await payerClient.nodeInfo();
  const resellerPubkey = viaPubkey ?? payerNode.pubkey;
  console.log(`mode=${viaPubkey === undefined ? "direct" : "via-reseller"}`);
  console.log(`service node ${serviceNode.pubkey} payer node ${payerNode.pubkey}`);
  console.log(`reseller ${resellerPubkey}`);

  const logger = createLogger({ secrets: [], write: () => undefined });
  const invoiceNode = createFiberInvoiceNode({ client: serviceClient, currency });
  const f402RootKey = new Uint8Array(randomBytes(32));
  const simulated = createSimulatedImageGenerator();
  const imageQuote = bookFor(PLACEHOLDER_IMAGE_QUOTE_TABLE).quote(MODEL);
  const imagePriceShannons = "ok" in imageQuote ? imageQuote.ok.priceShannons : 0n;
  const images = createImageJobs({
    node: invoiceNode,
    // Simulated generator; the failing prompt stands for a provider failure.
    generator: async (request, signal) => {
      await delay(GENERATION_DELAY_MS, signal);
      if (request.prompt === FAILING_PROMPT) throw new Error("simulated provider failure");
      return simulated(request, signal);
    },
    f402RootKey,
    quotes: bookFor(PLACEHOLDER_IMAGE_QUOTE_TABLE),
    holdLimitMs: HOLD_LIMIT_MS,
    now: () => Date.now(),
    randomBytes: (size) => new Uint8Array(randomBytes(size)),
    onError: () => undefined,
  });
  // A generation that never ends unless the hold limit aborts it.
  const stuckJobs = createImageJobs({
    node: invoiceNode,
    generator: (_request, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener(
          "abort",
          () => {
            reject(signal.reason as Error);
          },
          { once: true },
        );
      }),
    f402RootKey,
    quotes: bookFor(PLACEHOLDER_IMAGE_QUOTE_TABLE),
    holdLimitMs: SMOKE_STUCK_HOLD_LIMIT_MS,
    pollIntervalMs: PAYMENT_POLL_INTERVAL_MS,
    now: () => Date.now(),
    randomBytes: (size) => new Uint8Array(randomBytes(size)),
    onError: () => undefined,
  });
  const server = createServiceServer({
    logger,
    probeNode: () => Promise.resolve("reachable"),
    gate: createF402Gate({
      f402RootKey,
      node: invoiceNode,
      usedTokens: createMemoryUsedTokenStore(),
      quotes: bookFor(PLACEHOLDER_QUOTE_TABLE),
      now: () => Date.now(),
      randomBytes: (size) => new Uint8Array(randomBytes(size)),
    }),
    serveUse: () => Promise.reject(new Error("this run serves no chat")),
    images,
    channelRoutes: createChannelRoutes({
      listChannels: () => serviceClient.listChannels(),
      now: () => Date.now(),
      maxAgeMs: 10_000,
      minHoldBalanceShannons: () => imagePriceShannons,
    }),
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;

  const readRoute = async (): Promise<ChannelRoute | undefined> => {
    const response = await fetch(`${base}/v1/routes`);
    const body = (await response.json()) as { routes?: readonly ChannelRoute[] };
    console.log(`GET /v1/routes -> ${String(response.status)}`);
    return body.routes?.find((route) => route.resellerPubkey === resellerPubkey);
  };

  const challenge = async (prompt: string) => {
    const response = await fetch(`${base}/v1/images`, {
      method: "POST",
      headers: { "idempotency-key": `smoke-${randomBytes(8).toString("hex")}` },
      body: JSON.stringify({ model: MODEL, prompt }),
    });
    const header = response.headers.get("www-authenticate") ?? "";
    const match = /^F402 token="([0-9a-f]+)", invoice="([^"]+)"$/.exec(header);
    const body = (await response.json()) as { paymentHash?: string };
    check(response.status === 402 && match !== null, `image request -> ${String(response.status)}`);
    return { token: match?.[1] ?? "", invoice: match?.[2] ?? "", hash: body.paymentHash ?? "" };
  };

  try {
    const route = await readRoute();
    check(route !== undefined, "GET /v1/routes names a hold channel for the reseller");
    if (route === undefined) return;
    console.log(`chat channel ${route.chatChannelOutpoint}`);
    console.log(`hold channel ${route.holdChannelOutpoint} isShared=${String(route.isShared)}`);
    if (route.isShared) {
      console.log("NOT VERIFIED criterion 4: one channel from the reseller to the service");
    }

    const serviceChannels = async (): Promise<readonly Channel[]> =>
      serviceClient.listChannels({ pubkey: resellerPubkey });
    const byOutpoint = (channels: readonly Channel[], outpoint: string): Channel | undefined =>
      channels.find((channel) => channel.channel_outpoint === outpoint);

    const hopDeltasMs =
      viaPubkey === undefined
        ? []
        : [await hopTlcExpiryDeltaMs(payerClient, route.holdChannelOutpoint, viaPubkey)];
    if (viaPubkey !== undefined) {
      const read = hopDeltasMs[0];
      console.log(
        read === undefined
          ? `reseller tlc_expiry_delta not in the payer's graph: using ${minutes(hopFallbackMs())}`
          : `reseller tlc_expiry_delta on the hold channel: ${minutes(read)}`,
      );
    }
    const finalDeltaMs = pinnedFinalTlcExpiryDeltaMs(hopDeltasMs, hopFallbackMs());

    const pin = async (invoice: string): Promise<Pinned | undefined> => {
      const amountShannons = (await payerClient.parseInvoice(invoice)).invoice.amount ?? 0n;
      const last = { pubkey: serviceNode.pubkey, channel_outpoint: route.holdChannelOutpoint };
      const hopsInfo = viaPubkey === undefined ? [last] : [{ pubkey: viaPubkey }, last];
      const build = async (deltaMs?: bigint): Promise<readonly RouterHop[] | undefined> => {
        try {
          const { router_hops: router } = await payerClient.buildRouter({
            amount: amountShannons,
            hops_info: hopsInfo,
            ...(deltaMs === undefined ? {} : { final_tlc_expiry_delta: deltaMs }),
          });
          return router;
        } catch (error) {
          if (!(error instanceof FiberRpcError) || error.code !== "RPC_ERROR") throw error;
          console.log(`build_router refused: ${refusal(error)}`);
          return undefined;
        }
      };
      const withDefaultExpiry = async (): Promise<readonly RouterHop[] | undefined> => {
        console.log("FALLBACK: route built with fnn's default final expiry");
        const router = await build();
        if (router === undefined) check(false, "build_router with fnn's default final expiry");
        else printRouter(router);
        return router;
      };
      const router = await build(finalDeltaMs);
      if (router !== undefined) {
        console.log(`build_router accepted final_tlc_expiry_delta=${minutes(finalDeltaMs)}`);
        printRouter(router);
      }
      const chosen = router ?? (await withDefaultExpiry());
      if (chosen === undefined) return undefined;
      const final = chosen.at(-1);
      check(
        final?.target === serviceNode.pubkey &&
          final.channel_outpoint === route.holdChannelOutpoint,
        "route ends at the service over the hold channel",
      );
      return { router: chosen, amountShannons, withDefaultExpiry };
    };

    const snapshot = async (pinned: Pinned): Promise<Snapshot> => {
      const [first] = pinned.router;
      const payerChannels =
        first === undefined ? [] : await payerClient.listChannels({ pubkey: first.target });
      const service = await serviceChannels();
      return {
        payer: first === undefined ? undefined : byOutpoint(payerChannels, first.channel_outpoint),
        hold: byOutpoint(service, route.holdChannelOutpoint),
        chat: byOutpoint(service, route.chatChannelOutpoint),
      };
    };

    const isQuiet = (channel: Channel | undefined): boolean =>
      channel?.offered_tlc_balance === 0n && channel.received_tlc_balance === 0n;

    const quietSnapshot = async (pinned: Pinned): Promise<Snapshot> => {
      let seen = await snapshot(pinned);
      for (let tries = 0; tries < QUIET_TRIES; tries += 1) {
        if (isQuiet(seen.payer) && isQuiet(seen.hold) && isQuiet(seen.chat)) return seen;
        await sleep(PAYMENT_POLL_INTERVAL_MS);
        seen = await snapshot(pinned);
      }
      return seen;
    };

    const printBalances = (before: Snapshot, after: Snapshot): void => {
      console.log(
        `payer channel ${String(before.payer?.channel_outpoint)} local_balance ` +
          `before=${show(before.payer?.local_balance)} after=${show(after.payer?.local_balance)} ` +
          `offered_tlc_balance=${show(after.payer?.offered_tlc_balance)}`,
      );
      console.log(
        `service hold channel local_balance before=${show(before.hold?.local_balance)} ` +
          `after=${show(after.hold?.local_balance)}`,
      );
      console.log(
        `service chat channel local_balance before=${show(before.chat?.local_balance)} ` +
          `after=${show(after.chat?.local_balance)}`,
      );
    };

    const hasNotMoved = (before: Snapshot, after: Snapshot): void => {
      check(
        before.payer !== undefined &&
          after.payer?.local_balance === before.payer.local_balance &&
          after.payer.offered_tlc_balance === 0n,
        "payer channel balance unchanged, nothing offered",
      );
      check(
        before.hold !== undefined && after.hold?.local_balance === before.hold.local_balance,
        "service hold channel unchanged",
      );
      check(
        before.chat !== undefined && after.chat?.local_balance === before.chat.local_balance,
        "service chat channel unchanged",
      );
    };

    // Reads which service channel holds a TLC for this hash while the job is generating.
    const observeHold = async (jobs: ImageJobs, hash: string): Promise<void> => {
      const startedAtMs = Date.now();
      while (jobs.status(hash)?.status !== "generating") {
        if (Date.now() - startedAtMs > OBSERVE_TIMEOUT_MS) {
          check(false, "hold reached the service while generating");
          return;
        }
        await sleep(250);
      }
      const carrying = (await serviceChannels()).find((channel) =>
        channel.pending_tlcs.some((tlc) => tlc.payment_hash === `0x${hash}`),
      );
      console.log(`hold received on service channel ${String(carrying?.channel_outpoint)}`);
      check(
        carrying?.channel_outpoint === route.holdChannelOutpoint,
        "hold arrived on the hold channel",
      );
      if (!route.isShared) {
        check(
          carrying?.channel_outpoint !== route.chatChannelOutpoint,
          "hold did not use the chat channel",
        );
      }
    };

    // A refusal means nothing was sent, so the same invoice may go again on a new route; a lost
    // reply is followed by reads of get_payment only, never a second send.
    const send = async (invoice: string, router: readonly RouterHop[]): Promise<string> => {
      try {
        await payerClient.sendPaymentWithRouter({ invoice, router });
        return "sent";
      } catch (error) {
        if (!(error instanceof FiberRpcError)) throw error;
        if (isOutcomeUnknown(error)) {
          console.log(`send_payment_with_router reply not read (${error.code}), polling`);
          return "sent";
        }
        console.log(`send_payment_with_router refused: ${refusal(error)}`);
        return error.message.includes(EXPIRY_TOO_SMALL) ? "expiry-too-small" : "refused";
      }
    };

    const pay = async (
      invoice: string,
      hash: string,
      pinned: Pinned,
    ): Promise<Paid | undefined> => {
      const sentAtMs = Date.now();
      let router = pinned.router;
      let sent = await send(invoice, router);
      if (sent === "expiry-too-small") {
        const fallback = await pinned.withDefaultExpiry();
        if (fallback !== undefined) {
          router = fallback;
          sent = await send(invoice, router);
        }
      }
      const used = router.at(-1)?.incoming_tlc_expiry;
      console.log(`final expiry used: ${used === undefined ? "?" : minutes(used)}`);
      if (sent !== "sent") {
        check(false, "send_payment_with_router accepted the pinned route");
        return undefined;
      }
      const outcome = await pollUntil({
        read: () => payerClient.getPayment(`0x${hash}`),
        observe: (payment) => paymentSettledState(payment.status),
        intervalMs: PAYMENT_POLL_INTERVAL_MS,
        timeoutMs: PAYMENT_POLL_TIMEOUT_MS,
        // A payment whose send reply was lost may not be known yet: keep reading.
        isTransientError: (error) =>
          error instanceof FiberRpcError && (isOutcomeUnknown(error) || error.code === "RPC_ERROR"),
      });
      const last = outcome.lastObserved;
      console.log(
        `payer get_payment ${hash} outcome=${outcome.outcome} status=${String(last?.status)} ` +
          `fee=${show(last?.fee)} failed_error=${String(last?.failed_error)}`,
      );
      if (outcome.outcome !== "timeout" && last !== undefined) {
        return { payment: last, elapsedMs: Date.now() - sentAtMs, router };
      }
      check(false, "payment reached a final status: can't confirm, nothing more is asserted");
      return undefined;
    };

    const finalJob = async (jobs: ImageJobs, hash: string): Promise<string> => {
      for (let tries = 0; tries < 40; tries += 1) {
        const view = jobs.status(hash);
        if (view?.status === "delivered" || view?.status === "not_charged") {
          return JSON.stringify(view);
        }
        await sleep(PAYMENT_POLL_INTERVAL_MS);
      }
      return JSON.stringify(jobs.status(hash) ?? { status: "unknown" });
    };

    // The payee's invoice can still read Received just after the payer sees Success.
    const hasInvoiceStatus = async (hash: string, expected: CkbInvoiceStatus): Promise<boolean> => {
      let status: CkbInvoiceStatus | undefined;
      for (let tries = 0; tries < INVOICE_POLL_TRIES && status !== expected; tries += 1) {
        if (tries > 0) await sleep(PAYMENT_POLL_INTERVAL_MS);
        status = (await serviceClient.getInvoice(`0x${hash}`)).status;
      }
      console.log(`service get_invoice ${hash} status=${String(status)}`);
      return status === expected;
    };

    console.log("case delivered");
    const delivered = await challenge("smoke image");
    const deliveredPin = await pin(delivered.invoice);
    if (deliveredPin !== undefined) {
      const before = await quietSnapshot(deliveredPin);
      // Both awaited together, so neither rejection is left unhandled.
      const [paid] = await Promise.all([
        pay(delivered.invoice, delivered.hash, deliveredPin),
        observeHold(images, delivered.hash),
      ]);
      if (paid !== undefined) {
        check(paid.payment.status === "Success", `payer status=${paid.payment.status}`);
        const preimageHex = paid.payment.payment_preimage?.slice(2) ?? "";
        const hashOfPreimage = createHash("sha256").update(Buffer.from(preimageHex, "hex"));
        check(hashOfPreimage.digest("hex") === delivered.hash, "sha256(preimage) = payment hash");
        check(await hasInvoiceStatus(delivered.hash, "Paid"), "service invoice Paid");
        const view = await finalJob(images, delivered.hash);
        check(view === '{"status":"delivered","simulated":true}', `job ${view}`);
        const content = await fetch(`${base}/v1/images/${delivered.hash}/content`, {
          headers: { authorization: `F402 ${delivered.token}:${preimageHex}` },
        });
        const type = content.headers.get("content-type") ?? "";
        const status = String(content.status);
        check(content.status === 200 && type === "image/png", `content -> ${status}`);
        const after = await quietSnapshot(deliveredPin);
        printBalances(before, after);
        const sentShannons = paid.router[0]?.amount_received;
        check(
          before.payer !== undefined &&
            after.payer !== undefined &&
            before.payer.local_balance - after.payer.local_balance === sentShannons,
          `payer channel paid ${show(sentShannons)} shannons`,
        );
        check(
          before.hold !== undefined &&
            after.hold !== undefined &&
            after.hold.local_balance - before.hold.local_balance === deliveredPin.amountShannons,
          `service hold channel gained ${String(deliveredPin.amountShannons)} shannons`,
        );
        if (!route.isShared) {
          check(
            before.chat !== undefined && after.chat?.local_balance === before.chat.local_balance,
            "service chat channel unchanged",
          );
        }
      }
    }

    console.log("case failed");
    const failed = await challenge(FAILING_PROMPT);
    const failedPin = await pin(failed.invoice);
    if (failedPin !== undefined) {
      const before = await quietSnapshot(failedPin);
      const [refunded] = await Promise.all([
        pay(failed.invoice, failed.hash, failedPin),
        observeHold(images, failed.hash),
      ]);
      if (refunded !== undefined) {
        check(refunded.payment.status === "Failed", `payer status=${refunded.payment.status}`);
        check(await hasInvoiceStatus(failed.hash, "Cancelled"), "service invoice Cancelled");
        const view = await finalJob(images, failed.hash);
        check(view === '{"status":"not_charged","reason":"GENERATION_FAILED"}', `job ${view}`);
        const after = await quietSnapshot(failedPin);
        printBalances(before, after);
        hasNotMoved(before, after);
      }
    }

    console.log(`case stuck (hold limit ${String(SMOKE_STUCK_HOLD_LIMIT_MS)} ms)`);
    const stuckPrompt = JSON.stringify({ model: MODEL, prompt: STUCK_PROMPT });
    const stuck = await stuckJobs.challenge({
      model: MODEL,
      prompt: STUCK_PROMPT,
      bodyHash: createHash("sha256").update(stuckPrompt).digest("hex"),
      idempotencyKey: `smoke-${randomBytes(8).toString("hex")}`,
    });
    check(
      "ok" in stuck,
      `stuck image challenge ${"ok" in stuck ? "issued" : JSON.stringify(stuck)}`,
    );
    const stuckPin = "ok" in stuck ? await pin(stuck.ok.invoiceAddress) : undefined;
    if ("ok" in stuck && stuckPin !== undefined) {
      const hash = bare(stuck.ok.paymentHashHex);
      const before = await quietSnapshot(stuckPin);
      const [released] = await Promise.all([
        pay(stuck.ok.invoiceAddress, hash, stuckPin),
        observeHold(stuckJobs, hash),
      ]);
      if (released !== undefined) {
        check(released.payment.status === "Failed", `payer status=${released.payment.status}`);
        const limitMs = SMOKE_STUCK_HOLD_LIMIT_MS + STUCK_MARGIN_MS;
        check(
          released.elapsedMs <= limitMs,
          `released after ${String(released.elapsedMs)} ms (limit ${String(limitMs)} ms)`,
        );
        check(await hasInvoiceStatus(hash, "Cancelled"), "service invoice Cancelled");
        const view = await finalJob(stuckJobs, hash);
        check(view === '{"status":"not_charged","reason":"HOLD_LIMIT_REACHED"}', `job ${view}`);
        const after = await quietSnapshot(stuckPin);
        printBalances(before, after);
        hasNotMoved(before, after);
      }
    }
  } finally {
    images.stop();
    stuckJobs.stop();
    server.close();
  }
}

main().catch((error: unknown) => {
  const code = error instanceof FiberRpcError ? error.code : "SMOKE_FAILED";
  const message = error instanceof Error ? error.message : "unknown error";
  console.error(`smoke:image-hold ${code}: ${message}`);
  process.exitCode = 1;
});
