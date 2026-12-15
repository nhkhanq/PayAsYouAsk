import { createHash } from "node:crypto";
import { createFiberRpcClient, FiberRpcError, isOutcomeUnknown } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import { createFiberInvoiceNode } from "#src/payments/invoice-node.ts";

// Reply shapes follow the recorded fnn 0.10.1 fixtures NEW_INVOICE_SHA256 and GET_INVOICE_OPEN
// (packages/fiber/test/fixtures/fnn-0-10-1.ts), with the payment hash of the preimage given here.
const PREIMAGE = new Uint8Array(32).fill(7);
const PAYMENT_HASH_HEX = `0x${createHash("sha256").update(PREIMAGE).digest("hex")}`;
const INVOICE_ADDRESS = "fibd1000000001testinvoice";

type RpcCall = { readonly method: string; readonly params: Record<string, unknown> };
type RpcAnswer = { readonly result: unknown } | { readonly error: unknown } | "network-failure";

function invoiceReply(status?: string): Record<string, unknown> {
  return {
    invoice_address: INVOICE_ADDRESS,
    invoice: {
      currency: "Fibd",
      amount: "0x5f5e100",
      data: {
        timestamp: "0x1a242cbe930",
        payment_hash: PAYMENT_HASH_HEX,
        attrs: [{ expiry_time: "0x258" }, { hash_algorithm: "sha256" }],
      },
    },
    ...(status === undefined ? {} : { status }),
  };
}

function fakeNode(answers: readonly RpcAnswer[]): {
  readonly calls: RpcCall[];
  readonly node: ReturnType<typeof createFiberInvoiceNode>;
} {
  const calls: RpcCall[] = [];
  const queue = [...answers];
  const fetchFake: typeof fetch = (_input, init) => {
    const body = JSON.parse(init?.body as string) as {
      id: number;
      method: string;
      params: [Record<string, unknown>];
    };
    calls.push({ method: body.method, params: body.params[0] });
    const answer = queue.shift();
    if (answer === undefined || answer === "network-failure") {
      return Promise.reject(new TypeError("fetch failed"));
    }
    return Promise.resolve(
      new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, ...answer })),
    );
  };
  const client = createFiberRpcClient({ url: "http://127.0.0.1:1", fetch: fetchFake });
  return { calls, node: createFiberInvoiceNode({ client, currency: "Fibd" }) };
}

const PAYMENT_HASH = new Uint8Array(Buffer.from(PAYMENT_HASH_HEX.slice(2), "hex"));
const HOLD_INPUT = {
  priceShannons: 100_000_000n,
  invoiceExpirySec: 120n,
  finalExpiryDeltaMs: 9_600_000n,
  paymentHash: PAYMENT_HASH,
};
const CREATE_INPUT = { priceShannons: 100_000_000n, invoiceExpirySec: 600n, preimage: PREIMAGE };

describe("createFiberInvoiceNode", () => {
  it("asks for a sha256 invoice with preimage, amount and expiry as hex", async () => {
    const { calls, node } = fakeNode([{ result: invoiceReply() }]);
    const issued = await node.createInvoice(CREATE_INPUT);
    expect(calls).toEqual([
      {
        method: "new_invoice",
        params: {
          amount: "0x5f5e100",
          currency: "Fibd",
          expiry: "0x258",
          hash_algorithm: "sha256",
          payment_preimage: `0x${"07".repeat(32)}`,
        },
      },
    ]);
    expect(issued).toEqual({
      invoiceAddress: INVOICE_ADDRESS,
      paymentHashHex: PAYMENT_HASH_HEX,
      amountShannons: 100_000_000n,
    });
  });

  it("reads the invoice by its hash after a lost reply instead of creating another", async () => {
    const { calls, node } = fakeNode(["network-failure", { result: invoiceReply("Open") }]);
    const issued = await node.createInvoice(CREATE_INPUT);
    expect(calls.map((call) => call.method)).toEqual(["new_invoice", "get_invoice"]);
    expect(calls[1]?.params).toEqual({ payment_hash: PAYMENT_HASH_HEX });
    expect(issued.paymentHashHex).toBe(PAYMENT_HASH_HEX);
  });

  it("finds the invoice when the retry is told it already exists", async () => {
    const exists = { error: { code: -32000, message: "invoice already exists" } };
    const { calls, node } = fakeNode([exists, { result: invoiceReply("Open") }]);
    expect((await node.createInvoice(CREATE_INPUT)).invoiceAddress).toBe(INVOICE_ADDRESS);
    expect(calls.map((call) => call.method)).toEqual(["new_invoice", "get_invoice"]);
  });

  it("rethrows the new_invoice error when no invoice exists for the hash", async () => {
    const refused = { error: { code: -32602, message: "invalid amount" } };
    const notFound = { error: { code: -32000, message: "invoice not found" } };
    const { node } = fakeNode([refused, notFound]);
    await expect(node.createInvoice(CREATE_INPUT)).rejects.toMatchObject({ code: "RPC_ERROR" });
  });

  it("keeps the outcome unknown when the lookup after a definite error is lost", async () => {
    const exists = { error: { code: -32000, message: "invoice already exists" } };
    const { node } = fakeNode([exists, "network-failure"]);
    const error: unknown = await node
      .createInvoice(CREATE_INPUT)
      .catch((caught: unknown) => caught);
    expect(isOutcomeUnknown(error)).toBe(true);
  });

  it("keeps the outcome unknown when both the creation and the lookup are lost", async () => {
    const { calls, node } = fakeNode(["network-failure", "network-failure"]);
    const error: unknown = await node
      .createInvoice(CREATE_INPUT)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FiberRpcError);
    expect((error as FiberRpcError).code).toBe("RPC_NETWORK");
    expect(calls).toHaveLength(2);
  });

  it("reads the status of an invoice by its payment hash", async () => {
    const { calls, node } = fakeNode([{ result: invoiceReply("Paid") }]);
    const paymentHash = Buffer.from(PAYMENT_HASH_HEX.slice(2), "hex");
    expect(await node.readInvoiceStatus(new Uint8Array(paymentHash))).toBe("Paid");
    expect(calls).toEqual([{ method: "get_invoice", params: { payment_hash: PAYMENT_HASH_HEX } }]);
  });

  it("asks for a sha256 hold invoice by hash only, with the shortest final expiry", async () => {
    const { calls, node } = fakeNode([{ result: invoiceReply() }]);
    const issued = await node.createHoldInvoice(HOLD_INPUT);
    expect(calls).toEqual([
      {
        method: "new_invoice",
        params: {
          amount: "0x5f5e100",
          currency: "Fibd",
          expiry: "0x78",
          final_expiry_delta: "0x927c00",
          hash_algorithm: "sha256",
          payment_hash: PAYMENT_HASH_HEX,
        },
      },
    ]);
    expect(issued.paymentHashHex).toBe(PAYMENT_HASH_HEX);
  });

  it("reads the hold invoice by the same hash after a lost reply", async () => {
    const { calls, node } = fakeNode(["network-failure", { result: invoiceReply("Open") }]);
    expect((await node.createHoldInvoice(HOLD_INPUT)).invoiceAddress).toBe(INVOICE_ADDRESS);
    expect(calls.map((call) => call.method)).toEqual(["new_invoice", "get_invoice"]);
    expect(calls[1]?.params).toEqual({ payment_hash: PAYMENT_HASH_HEX });
  });

  it("settles a hold with its hash and preimage, and cancels one by its hash", async () => {
    const { calls, node } = fakeNode([{ result: null }, { result: invoiceReply("Cancelled") }]);
    await node.settleHold({ paymentHash: PAYMENT_HASH, preimage: PREIMAGE });
    expect(await node.cancelHold(PAYMENT_HASH)).toBe("Cancelled");
    expect(calls).toEqual([
      {
        method: "settle_invoice",
        params: { payment_hash: PAYMENT_HASH_HEX, payment_preimage: `0x${"07".repeat(32)}` },
      },
      { method: "cancel_invoice", params: { payment_hash: PAYMENT_HASH_HEX } },
    ]);
  });
});
