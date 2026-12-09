// Two real devnet hold payments over a channel already ready: one delivered, one not charged.
// Opens, changes and closes no channel. Prints statuses and payment hashes only, never a secret.
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import process from "node:process";
import type { FiberCurrency } from "@payasyouask/core";
import {
  createFiberRpcClient,
  FiberRpcError,
  paymentSettledState,
  pollUntil,
  PAYMENT_STATUSES,
  type Channel,
  type FiberRpcClient,
  type PaymentStatus,
} from "@payasyouask/fiber";
import { createImageJobs } from "#src/image-jobs.ts";
import { createSimulatedImageGenerator } from "#src/image-generator.ts";
import { createFiberInvoiceNode } from "#src/invoice-node.ts";
import { createL402Gate } from "#src/l402-gate.ts";
import { createLogger } from "#src/logger.ts";
import { createQuoteBook, type QuoteBook } from "#src/quote-book.ts";
import {
  PLACEHOLDER_IMAGE_QUOTE_TABLE,
  PLACEHOLDER_QUOTE_TABLE,
  type QuoteTable,
} from "#src/quote.ts";
import { createServiceServer } from "#src/server.ts";
import { createMemoryUsedTokenStore } from "#src/used-tokens.ts";

const CURRENCIES: readonly FiberCurrency[] = ["Fibb", "Fibt", "Fibd"];
const MODEL = "test-image-model";
const FAILING_PROMPT = "devnet image that fails";
const PAYMENT_POLL_INTERVAL_MS = 500;
const PAYMENT_POLL_TIMEOUT_MS = 60_000;
const HOLD_LIMIT_MS = 600_000;

type Payment = { readonly status: PaymentStatus; readonly preimage: string | undefined };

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

// The RPC client has no payment methods yet: send_payment and get_payment go raw, payer side only.
async function payerCall(url: string, method: string, params: object): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [params] }),
  });
  const reply = (await response.json()) as { result?: unknown; error?: { message?: string } };
  if (reply.error !== undefined) {
    throw new FiberRpcError("RPC_ERROR", `${method}: ${reply.error.message ?? "error"}`);
  }
  return reply.result;
}

function readPayment(value: unknown): Payment {
  const { status, payment_preimage: preimage } = value as Record<string, unknown>;
  const known = PAYMENT_STATUSES.find((candidate) => candidate === status);
  if (known === undefined) throw new FiberRpcError("RPC_INVALID_RESPONSE", "payment status");
  return { status: known, preimage: typeof preimage === "string" ? preimage : undefined };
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
  const priced = bookFor(PLACEHOLDER_IMAGE_QUOTE_TABLE).quote(MODEL);
  if ("refuse" in priced) throw new Error(`no quote for ${MODEL}: ${priced.refuse}`);
  const quote = priced.ok;

  const serviceClient = clientFor(serviceUrl);
  const payerClient = clientFor(payerUrl);
  const serviceNode = await serviceClient.nodeInfo();
  const payerNode = await payerClient.nodeInfo();
  console.log(`service node ${serviceNode.pubkey} payer node ${payerNode.pubkey}`);

  const readyChannel = async (): Promise<Channel | undefined> =>
    (await payerClient.listChannels({ pubkey: serviceNode.pubkey })).find(
      (channel) => channel.state.state_name === "ChannelReady" && channel.enabled,
    );
  const ready = await readyChannel();
  if (ready === undefined || ready.local_balance < quote.priceShannons * 2n) {
    console.log("NOT VERIFIED: no ready channel from the payer to the service node with balance");
    process.exitCode = 1;
    return;
  }
  console.log(`ready channel ${ready.channel_id} local_balance=${String(ready.local_balance)}`);

  const logger = createLogger({ secrets: [], write: () => undefined });
  const invoiceNode = createFiberInvoiceNode({ client: serviceClient, currency });
  const l402RootKey = new Uint8Array(randomBytes(32));
  const simulated = createSimulatedImageGenerator();
  const images = createImageJobs({
    node: invoiceNode,
    // Simulated generator; the failing prompt stands for a provider failure.
    generator: (request, signal) =>
      request.prompt === FAILING_PROMPT
        ? Promise.reject(new Error("simulated provider failure"))
        : simulated(request, signal),
    l402RootKey,
    quotes: bookFor(PLACEHOLDER_IMAGE_QUOTE_TABLE),
    holdLimitMs: HOLD_LIMIT_MS,
    now: () => Date.now(),
    randomBytes: (size) => new Uint8Array(randomBytes(size)),
    onError: () => undefined,
  });
  const server = createServiceServer({
    logger,
    probeNode: () => Promise.resolve("reachable"),
    gate: createL402Gate({
      l402RootKey,
      node: invoiceNode,
      usedTokens: createMemoryUsedTokenStore(),
      quotes: bookFor(PLACEHOLDER_QUOTE_TABLE),
      now: () => Date.now(),
      randomBytes: (size) => new Uint8Array(randomBytes(size)),
    }),
    serveUse: () => Promise.reject(new Error("this run serves no chat")),
    images,
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;

  const challenge = async (prompt: string) => {
    const response = await fetch(`${base}/v1/images`, {
      method: "POST",
      headers: { "idempotency-key": `devnet-${randomBytes(8).toString("hex")}` },
      body: JSON.stringify({ model: MODEL, prompt }),
    });
    const header = response.headers.get("www-authenticate") ?? "";
    const match = /^L402 token="([0-9a-f]+)", invoice="([^"]+)"$/.exec(header);
    const body = (await response.json()) as { paymentHash?: string };
    const hash = body.paymentHash ?? "";
    check(response.status === 402 && match !== null, `image request -> ${String(response.status)}`);
    return { token: match?.[1] ?? "", invoice: match?.[2] ?? "", hash };
  };

  // Sent once and never resent: a lost reply is followed by reads of get_payment only.
  const pay = async (invoice: string, hash: string): Promise<Payment | undefined> => {
    await payerCall(payerUrl, "send_payment", { invoice }).catch((error: unknown) => {
      console.log(`send_payment reply not read (${String(error)}), polling get_payment`);
    });
    const outcome = await pollUntil({
      read: async () =>
        readPayment(await payerCall(payerUrl, "get_payment", { payment_hash: `0x${hash}` })),
      observe: (payment) => paymentSettledState(payment.status),
      intervalMs: PAYMENT_POLL_INTERVAL_MS,
      timeoutMs: PAYMENT_POLL_TIMEOUT_MS,
    });
    console.log(
      `payment ${hash} outcome=${outcome.outcome} status=${String(outcome.lastObserved?.status)}`,
    );
    if (outcome.outcome !== "timeout") return outcome.lastObserved;
    check(false, "payment reached a final status: can't confirm, nothing more is asserted");
    return undefined;
  };

  const jobStatus = async (hash: string): Promise<unknown> => {
    for (let tries = 0; tries < 20; tries += 1) {
      const view = (await (await fetch(`${base}/v1/images/${hash}`)).json()) as {
        status?: string;
      };
      if (view.status === "delivered" || view.status === "not_charged") return view;
      await new Promise((resolve) => setTimeout(resolve, PAYMENT_POLL_INTERVAL_MS));
    }
    return { status: "unconfirmed" };
  };

  try {
    const delivered = await challenge("devnet image");
    const paid = await pay(delivered.invoice, delivered.hash);
    if (paid !== undefined) {
      check(paid.status === "Success", `payer status=${paid.status}`);
      const preimageHex = paid.preimage?.slice(2) ?? "";
      const hashOfPreimage = createHash("sha256").update(Buffer.from(preimageHex, "hex"));
      check(hashOfPreimage.digest("hex") === delivered.hash, "sha256(preimage) = payment hash");
      const invoice = await serviceClient.getInvoice(`0x${delivered.hash}`);
      check(invoice.status === "Paid", `service invoice status=${invoice.status}`);
      const view = await jobStatus(delivered.hash);
      check(JSON.stringify(view) === '{"status":"delivered"}', `job ${JSON.stringify(view)}`);
      const content = await fetch(`${base}/v1/images/${delivered.hash}/content`, {
        headers: { authorization: `L402 ${delivered.token}:${preimageHex}` },
      });
      const type = content.headers.get("content-type") ?? "";
      check(content.status === 200 && type === "image/png", `content -> ${String(content.status)}`);
    }

    const before = await readyChannel();
    const failed = await challenge(FAILING_PROMPT);
    const refunded = await pay(failed.invoice, failed.hash);
    if (refunded !== undefined) {
      check(refunded.status === "Failed", `payer status=${refunded.status}`);
      const invoice = await serviceClient.getInvoice(`0x${failed.hash}`);
      check(invoice.status === "Cancelled", `service invoice status=${invoice.status}`);
      const view = await jobStatus(failed.hash);
      const expected = '{"status":"not_charged","reason":"GENERATION_FAILED"}';
      check(JSON.stringify(view) === expected, `job ${JSON.stringify(view)}`);
      let after = await readyChannel();
      for (let tries = 0; tries < 10 && after?.offered_tlc_balance !== 0n; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, PAYMENT_POLL_INTERVAL_MS));
        after = await readyChannel();
      }
      check(
        before !== undefined && after?.local_balance === before.local_balance,
        `local_balance before=${String(before?.local_balance)} ` +
          `after=${String(after?.local_balance)}`,
      );
      check(
        after?.offered_tlc_balance === 0n,
        `offered_tlc_balance=${String(after?.offered_tlc_balance)}`,
      );
    }
  } finally {
    images.stop();
    server.close();
  }
}

main().catch((error: unknown) => {
  const code = error instanceof FiberRpcError ? error.code : "SMOKE_FAILED";
  const message = error instanceof Error ? error.message : "unknown error";
  console.error(`smoke:image-hold ${code}: ${message}`);
  process.exitCode = 1;
});
