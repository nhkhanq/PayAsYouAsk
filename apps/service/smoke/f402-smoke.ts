// One real devnet payment over a channel already ready; opens, changes and settles nothing else.
// Prints statuses and payment hashes only, never a token, a preimage or an invoice.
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
  type FiberRpcClient,
  type PaymentStatus,
} from "@payasyouask/fiber";
import { createChatGateway } from "#src/chat/chat-gateway.ts";
import { createSimulatedChatProvider } from "#src/chat/chat-provider.ts";
import { createFiberInvoiceNode } from "#src/payments/invoice-node.ts";
import { createF402Gate } from "#src/payments/f402-gate.ts";
import { createLogger } from "#src/logging/logger.ts";
import { createQuoteBook, type QuoteBook } from "#src/pricing/quote-book.ts";
import { PLACEHOLDER_QUOTE_TABLE, type QuoteTable } from "#src/pricing/quote.ts";
import { createServiceServer } from "#src/http/server.ts";
import { serveFromGateway } from "#src/http/routes/chat-routes.ts";
import { createMemoryUsedTokenStore } from "#src/payments/used-tokens.ts";

const CURRENCIES: readonly FiberCurrency[] = ["Fibb", "Fibt", "Fibd"];
const MODEL = "test-model";
const PAYMENT_POLL_INTERVAL_MS = 500;
const PAYMENT_POLL_TIMEOUT_MS = 60_000;
// Token layout (packages/core f402-token.ts): version (1 byte), token id (16), payment hash (32).
const TOKEN_PAYMENT_HASH_HEX = { start: 34, end: 98 };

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
  const priced = bookFor(PLACEHOLDER_QUOTE_TABLE).quote(MODEL);
  if ("refuse" in priced) throw new Error(`no quote for ${MODEL}: ${priced.refuse}`);
  const quote = priced.ok;

  const serviceClient = clientFor(serviceUrl);
  const payerClient = clientFor(payerUrl);
  const serviceNode = await serviceClient.nodeInfo();
  const payerNode = await payerClient.nodeInfo();
  console.log(`service node ${serviceNode.pubkey} payer node ${payerNode.pubkey}`);

  const server = createServiceServer({
    logger: createLogger({ secrets: [], write: () => undefined }),
    probeNode: () => Promise.resolve("reachable"),
    gate: createF402Gate({
      f402RootKey: new Uint8Array(randomBytes(32)),
      node: createFiberInvoiceNode({ client: serviceClient, currency }),
      usedTokens: createMemoryUsedTokenStore(),
      quotes: bookFor(PLACEHOLDER_QUOTE_TABLE),
      now: () => Date.now(),
      randomBytes: (size) => new Uint8Array(randomBytes(size)),
    }),
    serveUse: serveFromGateway(
      createChatGateway({
        routes: new Map([
          [
            MODEL,
            { provider: createSimulatedChatProvider(), providerModelId: MODEL, simulated: true },
          ],
        ]),
      }),
    ),
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const body = JSON.stringify({ model: MODEL, prompt: "devnet test" });
  const post = (headers: Record<string, string>): Promise<Response> =>
    fetch(`${base}/v1/chat`, { method: "POST", headers, body });
  const challenge = async (idempotencyKey: string) => {
    const response = await post({ "idempotency-key": idempotencyKey });
    const header = response.headers.get("www-authenticate") ?? "";
    const match = /^F402 token="([0-9a-f]+)", invoice="([^"]+)"$/.exec(header);
    const token = match?.[1] ?? "";
    const { start, end } = TOKEN_PAYMENT_HASH_HEX;
    const paymentHash = `0x${token.slice(start, end)}`;
    return { status: response.status, header, token, invoice: match?.[2] ?? "", paymentHash };
  };
  const refusalOf = async (authorization: string): Promise<string> => {
    const response = await post({ authorization });
    return `${String(response.status)} ${JSON.stringify(await response.json())}`;
  };

  try {
    const first = await challenge(`devnet-${randomBytes(8).toString("hex")}`);
    check(first.status === 402 && first.token !== "", `unpaid request -> ${String(first.status)}`);
    const created = await serviceClient.getInvoice(first.paymentHash);
    console.log(`invoice payment_hash=${first.paymentHash} status=${created.status}`);
    check(
      created.invoice.amount === quote.priceShannons,
      `invoice amount = quote ${String(quote.priceShannons)}`,
    );
    const wrong = await refusalOf(`F402 ${first.token}:${randomBytes(32).toString("hex")}`);
    check(wrong === '401 {"error":"PREIMAGE_MISMATCH"}', `wrong preimage -> ${wrong}`);

    const channels = await payerClient.listChannels({ pubkey: serviceNode.pubkey });
    const ready = channels.find(
      (channel) =>
        channel.state.state_name === "ChannelReady" &&
        channel.enabled &&
        channel.local_balance >= quote.priceShannons,
    );
    if (ready === undefined) {
      console.log("NOT VERIFIED real payment: no ready channel from the payer to the service node");
    } else {
      console.log(`ready channel ${ready.channel_id} local_balance=${String(ready.local_balance)}`);
      // Sent once and never resent: a lost reply is followed by reads of get_payment only.
      await payerCall(payerUrl, "send_payment", { invoice: first.invoice }).catch(
        (error: unknown) => {
          console.log(`send_payment reply not read (${String(error)}), polling get_payment`);
        },
      );
      const outcome = await pollUntil({
        read: async () =>
          readPayment(
            await payerCall(payerUrl, "get_payment", { payment_hash: first.paymentHash }),
          ),
        observe: (payment) => paymentSettledState(payment.status),
        intervalMs: PAYMENT_POLL_INTERVAL_MS,
        timeoutMs: PAYMENT_POLL_TIMEOUT_MS,
      });
      const preimage = outcome.lastObserved?.preimage;
      console.log(
        `payment outcome=${outcome.outcome} status=${String(outcome.lastObserved?.status)}`,
      );
      if (outcome.outcome !== "reached" || preimage === undefined) {
        check(false, "payment reached Success: can't confirm, nothing more is asserted");
      } else {
        const preimageHex = preimage.slice(2);
        const hashOfPreimage = createHash("sha256").update(Buffer.from(preimageHex, "hex"));
        check(
          `0x${hashOfPreimage.digest("hex")}` === first.paymentHash,
          "sha256(preimage from Success) = invoice payment hash",
        );
        const authorization = `F402 ${first.token}:${preimageHex}`;
        const served = await post({ authorization });
        const lastLine = (await served.text()).trimEnd().split("\n").at(-1) ?? "";
        const isDone = (JSON.parse(lastLine === "" ? "{}" : lastLine) as { done?: unknown }).done;
        check(
          served.status === 200 && isDone === true,
          `paid request -> ${String(served.status)}, stream ends with a done line`,
        );
        const again = await refusalOf(authorization);
        check(again === '401 {"error":"TOKEN_REUSED"}', `same token again -> ${again}`);
        const paid = await serviceClient.getInvoice(first.paymentHash);
        check(paid.status === "Paid", `service invoice status=${paid.status}`);
      }
    }

    const unpaid = await challenge(`devnet-${randomBytes(8).toString("hex")}`);
    const cancelled = await serviceClient.cancelInvoice(unpaid.paymentHash);
    console.log(`cancel_invoice payment_hash=${unpaid.paymentHash} status=${cancelled.status}`);
    const guess = await refusalOf(`F402 ${unpaid.token}:${randomBytes(32).toString("hex")}`);
    check(guess === '401 {"error":"PREIMAGE_MISMATCH"}', `cancelled unpaid invoice -> ${guess}`);
  } finally {
    server.close();
  }
}

main().catch((error: unknown) => {
  const code = error instanceof FiberRpcError ? error.code : "SMOKE_FAILED";
  const message = error instanceof Error ? error.message : "unknown error";
  console.error(`smoke:f402 ${code}: ${message}`);
  process.exitCode = 1;
});
