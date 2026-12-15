import { createHash } from "node:crypto";
import { FiberRpcError, type CkbInvoiceStatus } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import { createCreditLedger } from "#src/credit/credit-ledger.ts";
import {
  createCreditTopUps,
  TOPUP_HOLD_MS,
  TOPUP_INVOICE_EXPIRY_SEC,
} from "#src/credit/credit-topups.ts";
import type { InvoiceNode } from "#src/payments/invoice-node.ts";
import { createQuoteBook } from "#src/pricing/quote-book.ts";

// Fake InvoiceNode: statuses as fnn 0.10.1 reports them (Open on creation, Paid once paid), payment
// hash = sha256(preimage) as for a sha256 invoice (fixture NEW_INVOICE_SHA256).
const START_MS = 1_800_000_000_000;
const ACCOUNT = "a".repeat(64);
const CAP = 1000n;
const REDEMPTION = "1".repeat(64);

const sha256Hex = (bytes: Uint8Array): string =>
  `0x${createHash("sha256").update(bytes).digest("hex")}`;

type CreateCall = Parameters<InvoiceNode["createInvoice"]>[0];

function setup() {
  const created: CreateCall[] = [];
  const statuses = new Map<string, CkbInvoiceStatus>();
  const createErrors: Error[] = [];
  const statusErrors: Error[] = [];
  const clock = { nowMs: START_MS };
  const rate = { isMissing: false, ageMs: 0, isInflated: false };
  const disk = { isWritable: true, saves: 0 };
  const node: InvoiceNode = {
    createInvoice(input) {
      created.push(input);
      const error = createErrors.shift();
      if (error !== undefined) return Promise.reject(error);
      const paymentHashHex = sha256Hex(input.preimage);
      if (!statuses.has(paymentHashHex)) statuses.set(paymentHashHex, "Open");
      return Promise.resolve({
        invoiceAddress: `fibt1${paymentHashHex.slice(2, 30)}`,
        paymentHashHex,
        amountShannons: rate.isInflated ? input.priceShannons + 1n : input.priceShannons,
      });
    },
    readInvoiceStatus(paymentHash) {
      const error = statusErrors.shift();
      if (error !== undefined) return Promise.reject(error);
      const status = statuses.get(`0x${Buffer.from(paymentHash).toString("hex")}`);
      return status === undefined
        ? Promise.reject(new FiberRpcError("RPC_ERROR", "invoice not found"))
        : Promise.resolve(status);
    },
  };
  const ledger = createCreditLedger({});
  // 1 US cent per CKB, so a value in cents reads as the same number of CKB.
  const quotes = createQuoteBook({
    prices: new Map(),
    rate: () =>
      rate.isMissing
        ? undefined
        : { ckbRateMicroUsdCentsPerCkb: 1_000_000n, observedAtMs: clock.nowMs - rate.ageMs },
    feeRatePpm: 100_000n,
    now: () => clock.nowMs,
    maxRateAgeMs: 120_000,
    validitySec: 60,
    isSimulated: true,
  });
  let counter = 0;
  const topUps = createCreditTopUps({
    ledger,
    node,
    quotes,
    capUsdCents: CAP,
    now: () => clock.nowMs,
    randomBytes: (size) => new Uint8Array(size).fill((counter += 1)),
    save: () => {
      disk.saves += 1;
      return Promise.resolve(disk.isWritable);
    },
  });
  const issue = (valueUsdCents: bigint, redemptionId = REDEMPTION) =>
    topUps.issue({ accountId: ACCOUNT, valueUsdCents, redemptionId });
  return {
    topUps,
    ledger,
    created,
    statuses,
    createErrors,
    statusErrors,
    clock,
    rate,
    disk,
    issue,
  };
}

async function issued(context: ReturnType<typeof setup>, valueUsdCents: bigint) {
  const result = await context.issue(valueUsdCents);
  if (!("ok" in result)) throw new Error(`top-up not issued: ${JSON.stringify(result)}`);
  return result.ok;
}

describe("createCreditTopUps issue", () => {
  it("issues an invoice for the quoted shannons and saves it before answering", async () => {
    const context = setup();
    const savesBefore = context.disk.saves;
    const topUp = await issued(context, 500n);
    expect(topUp).toMatchObject({ valueUsdCents: 500n, amountShannons: 50_000_000_000n });
    expect(context.created).toHaveLength(1);
    expect(context.created[0]).toMatchObject({
      priceShannons: 50_000_000_000n,
      invoiceExpirySec: TOPUP_INVOICE_EXPIRY_SEC,
    });
    expect(context.disk.saves).toBe(savesBefore + 1);
    expect(context.ledger.exportState().topUps).toHaveLength(1);
    expect(context.ledger.view(ACCOUNT, START_MS)).toBeUndefined();
  });

  it("returns the same invoice for the same redemption without creating a second", async () => {
    const context = setup();
    const first = await issued(context, 500n);
    expect(await context.issue(500n)).toEqual({ ok: first });
    expect(context.created).toHaveLength(1);
  });

  it("refuses CREDIT_CAP_REACHED with no invoice when the credit would pass the cap", async () => {
    const context = setup();
    const first = await issued(context, 600n);
    context.statuses.set(first.paymentHashHex, "Paid");
    await context.topUps.confirm(first.paymentHashHex);
    expect(await context.issue(500n, "2".repeat(64))).toEqual({ refuse: "CREDIT_CAP_REACHED" });
    expect(context.created).toHaveLength(1);
  });

  it("issues one of two concurrent top-ups of 600 and refuses the other", async () => {
    const context = setup();
    const results = await Promise.all([
      context.issue(600n, "1".repeat(64)),
      context.issue(600n, "2".repeat(64)),
    ]);
    expect(results.filter((result) => "ok" in result)).toHaveLength(1);
    expect(results).toContainEqual({ refuse: "CREDIT_CAP_REACHED" });
    expect(context.created).toHaveLength(1);
  });

  it("refuses RATE_STALE or RATE_MISSING with no invoice and frees the cap", async () => {
    const context = setup();
    context.rate.ageMs = 120_000;
    expect(await context.issue(1000n)).toEqual({ refuse: "RATE_STALE" });
    context.rate.isMissing = true;
    expect(await context.issue(1000n)).toEqual({ refuse: "RATE_MISSING" });
    expect(context.created).toHaveLength(0);
    context.rate.isMissing = false;
    context.rate.ageMs = 0;
    expect(await context.issue(1000n, "2".repeat(64))).toHaveProperty("ok");
  });

  it("waits INVOICE_UNCONFIRMED on an unknown creation, retrying the same preimage", async () => {
    const context = setup();
    context.createErrors.push(new FiberRpcError("RPC_TIMEOUT", "timed out"));
    expect(await context.issue(500n)).toEqual({ wait: "INVOICE_UNCONFIRMED" });
    const retried = await issued(context, 500n);
    expect(context.created).toHaveLength(2);
    expect(context.created[1]?.preimage).toEqual(context.created[0]?.preimage);
    expect(retried.paymentHashHex).toBe(
      sha256Hex(context.created[0]?.preimage ?? new Uint8Array()),
    );
  });

  it("refuses INVOICE_ABOVE_QUOTE when the node asks more, and frees the cap", async () => {
    const context = setup();
    context.rate.isInflated = true;
    expect(await context.issue(1000n)).toEqual({ refuse: "INVOICE_ABOVE_QUOTE" });
    context.rate.isInflated = false;
    expect(await context.issue(1000n, "2".repeat(64))).toHaveProperty("ok");
  });

  it("refuses a malformed account, redemption id or value before reserving anything", async () => {
    const context = setup();
    const request = { accountId: ACCOUNT, valueUsdCents: 500n, redemptionId: REDEMPTION };
    expect(await context.topUps.issue({ ...request, accountId: "A".repeat(64) })).toEqual({
      refuse: "ACCOUNT_INVALID",
    });
    expect(await context.topUps.issue({ ...request, redemptionId: "x" })).toEqual({
      refuse: "REDEMPTION_ID_INVALID",
    });
    expect(await context.topUps.issue({ ...request, valueUsdCents: 0n })).toEqual({
      refuse: "CREDIT_VALUE_INVALID",
    });
    expect(context.created).toHaveLength(0);
  });

  it("waits CREDIT_UNSAVED while the invoice is not saved, then hands it out", async () => {
    const context = setup();
    context.disk.isWritable = false;
    expect(await context.issue(500n)).toEqual({ wait: "CREDIT_UNSAVED" });
    context.disk.isWritable = true;
    expect(await context.issue(500n)).toHaveProperty("ok");
    expect(context.created).toHaveLength(1);
  });

  it("refuses TOPUP_ALREADY_CREDITED for a redemption already credited", async () => {
    const context = setup();
    const topUp = await issued(context, 500n);
    context.statuses.set(topUp.paymentHashHex, "Paid");
    await context.topUps.confirm(topUp.paymentHashHex);
    expect(await context.issue(500n)).toEqual({ refuse: "TOPUP_ALREADY_CREDITED" });
  });
});

describe("createCreditTopUps confirm", () => {
  it("credits a Paid top-up once and answers the balance", async () => {
    const context = setup();
    const topUp = await issued(context, 500n);
    context.statuses.set(topUp.paymentHashHex, "Paid");
    expect(await context.topUps.confirm(topUp.paymentHashHex)).toEqual({
      ok: { balanceUsdMicros: 5_000_000n },
    });
    expect(await context.topUps.confirm(topUp.paymentHashHex)).toEqual({
      ok: { balanceUsdMicros: 5_000_000n },
    });
    expect(context.ledger.view(ACCOUNT, START_MS)?.history).toHaveLength(1);
  });

  it("waits PAYMENT_UNCONFIRMED while Open or Received, crediting nothing", async () => {
    const context = setup();
    const topUp = await issued(context, 500n);
    for (const status of ["Open", "Received"] as const) {
      context.statuses.set(topUp.paymentHashHex, status);
      expect(await context.topUps.confirm(topUp.paymentHashHex)).toEqual({
        wait: "PAYMENT_UNCONFIRMED",
      });
    }
    expect(context.ledger.balanceOf(ACCOUNT)).toBeUndefined();
  });

  it("refuses TOPUP_NOT_PAID for a Cancelled or Expired invoice and frees the cap", async () => {
    for (const status of ["Cancelled", "Expired"] as const) {
      const context = setup();
      const topUp = await issued(context, 1000n);
      context.statuses.set(topUp.paymentHashHex, status);
      expect(await context.topUps.confirm(topUp.paymentHashHex)).toEqual({
        refuse: "TOPUP_NOT_PAID",
      });
      expect(await context.issue(1000n, "2".repeat(64))).toHaveProperty("ok");
    }
  });

  it("waits PAYMENT_UNCONFIRMED on a read timeout, never crediting or refusing", async () => {
    const context = setup();
    const topUp = await issued(context, 500n);
    context.statuses.set(topUp.paymentHashHex, "Paid");
    context.statusErrors.push(new FiberRpcError("RPC_TIMEOUT", "timed out"));
    expect(await context.topUps.confirm(topUp.paymentHashHex)).toEqual({
      wait: "PAYMENT_UNCONFIRMED",
    });
    expect(context.ledger.balanceOf(ACCOUNT)).toBeUndefined();
    expect(await context.topUps.confirm(topUp.paymentHashHex)).toEqual({
      ok: { balanceUsdMicros: 5_000_000n },
    });
  });

  it("refuses TOPUP_UNKNOWN for a hash it never issued", async () => {
    const context = setup();
    expect(await context.topUps.confirm(`0x${"f".repeat(64)}`)).toEqual({
      refuse: "TOPUP_UNKNOWN",
    });
    expect(await context.topUps.confirm("not-a-hash")).toEqual({ refuse: "TOPUP_UNKNOWN" });
  });

  it("waits CREDIT_UNSAVED when the credit cannot be saved, and confirms on a retry", async () => {
    const context = setup();
    const topUp = await issued(context, 500n);
    context.statuses.set(topUp.paymentHashHex, "Paid");
    context.disk.isWritable = false;
    expect(await context.topUps.confirm(topUp.paymentHashHex)).toEqual({
      wait: "CREDIT_UNSAVED",
    });
    context.disk.isWritable = true;
    expect(await context.topUps.confirm(topUp.paymentHashHex)).toEqual({
      ok: { balanceUsdMicros: 5_000_000n },
    });
    expect(context.ledger.view(ACCOUNT, START_MS)?.history).toHaveLength(1);
  });

  it("credits a top-up paid after its hold lapsed, even past the cap", async () => {
    const context = setup();
    const late = await issued(context, 600n);
    context.clock.nowMs += TOPUP_HOLD_MS;
    const other = await context.issue(600n, "2".repeat(64));
    if (!("ok" in other)) throw new Error("second top-up not issued");
    context.statuses.set(other.ok.paymentHashHex, "Paid");
    await context.topUps.confirm(other.ok.paymentHashHex);
    context.statuses.set(late.paymentHashHex, "Paid");
    expect(await context.topUps.confirm(late.paymentHashHex)).toEqual({
      ok: { balanceUsdMicros: 12_000_000n },
    });
  });
});
