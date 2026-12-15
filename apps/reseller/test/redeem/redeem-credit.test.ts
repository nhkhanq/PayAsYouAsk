import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  formatVoucherCode,
  parseVoucherCode,
  VOUCHER_BYTES,
  voucherRecordId,
} from "@payasyouask/core";
import {
  FiberRpcError,
  type PaymentOutcome,
  type PayInput,
  type PayResult,
} from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import { createLogger } from "#src/logging/logger.ts";
import {
  createCreditPayer,
  createRedeemCredit,
  type CreditPayer,
} from "#src/redeem/redeem-credit.ts";
import type { ConfirmReply, ServiceClient, TopUpReply } from "#src/redeem/service-client.ts";
import { createVoucherStore, type VoucherFileWriter } from "#src/vouchers/voucher-store.ts";

const ACCOUNT = "a".repeat(64);
const OTHER_ACCOUNT = "b".repeat(64);
const SERVICE_PUBKEY = `02${"5e".repeat(32)}`;
const HASH = `0x${"2".repeat(64)}`;
const TOPUP: TopUpReply = {
  ok: { paymentHashHex: HASH, invoice: "fibt1example", amountShannons: 5n, valueUsdCents: 500n },
};

const outcome = (state: PaymentOutcome["outcome"]): PaymentOutcome => ({
  outcome: state,
  lastObserved: undefined,
  paymentHash: HASH,
});

// Fake service and payer: each call takes the next scripted reply. The payer's outcomes are the
// three of user-channel.ts `pay` and `waitForPayment`; `isNeverSent` stands for get_payment.
function setup(options: { readonly write?: VoucherFileWriter } = {}) {
  const path = join(mkdtempSync(join(tmpdir(), "reseller-credit-")), "v.json");
  const store = createVoucherStore({
    path,
    ...(options.write === undefined ? {} : { write: options.write }),
  });
  const script = {
    topUps: [] as TopUpReply[],
    confirms: [] as ConfirmReply[],
    pays: [] as PayResult[],
    waits: [] as PaymentOutcome[],
    neverSent: false,
  };
  const calls = { topUps: 0, confirms: 0, pays: [] as PayInput[], waits: 0 };
  const service: ServiceClient = {
    requestTopUp: () => {
      calls.topUps += 1;
      return Promise.resolve(script.topUps.shift() ?? TOPUP);
    },
    confirmTopUp: () => {
      calls.confirms += 1;
      return Promise.resolve(script.confirms.shift() ?? { ok: { balanceUsdMicros: 5_000_000n } });
    },
  };
  const payer: CreditPayer = {
    pay: (input) => {
      calls.pays.push(input);
      return Promise.resolve(script.pays.shift() ?? outcome("reached"));
    },
    waitForPayment: () => {
      calls.waits += 1;
      return Promise.resolve(script.waits.shift() ?? outcome("reached"));
    },
    isNeverSent: () => Promise.resolve(script.neverSent),
  };
  const redeem = createRedeemCredit({
    store,
    service,
    payer,
    servicePubkey: SERVICE_PUBKEY,
    logger: createLogger({ secrets: [], write: () => undefined }),
    now: () => 5000,
  });
  const issue = async (valueUsdCents = 500n): Promise<{ code: string; id: string }> => {
    const code = formatVoucherCode(new Uint8Array(randomBytes(VOUCHER_BYTES)));
    const parsed = parseVoucherCode(code);
    if (!("ok" in parsed)) throw new Error("test code does not parse");
    const id = voucherRecordId(parsed.ok);
    await store.add([{ id, valueUsdCents, issuedAtMs: 1000 }]);
    return { code, id };
  };
  return { store, script, calls, redeem, issue };
}

describe("createRedeemCredit", () => {
  it("redeems a $5 voucher to credit: top-up paid, confirmed, voucher credited", async () => {
    const { redeem, issue, store, calls } = setup();
    const { code, id } = await issue(500n);
    expect(await redeem({ code, accountId: ACCOUNT })).toEqual({
      credited: { valueUsdCents: 500n, balanceUsdMicros: 5_000_000n },
    });
    expect(store.get(id)).toMatchObject({
      state: "credited",
      accountId: ACCOUNT,
      paymentHashHex: HASH,
    });
    expect(calls.pays).toHaveLength(1);
    expect(calls.pays[0]).toEqual({
      invoice: "fibt1example",
      quote: {
        amountShannons: 5n,
        payeePublicKey: SERVICE_PUBKEY,
        currency: "Fibt",
        routingFeeShannons: 0n,
      },
      maxFeeRatePerThousand: 1n,
    });
  });

  it("refuses CREDIT_CAP_REACHED, pays nothing and keeps the voucher redeemable", async () => {
    const { redeem, issue, store, script, calls } = setup();
    const { code, id } = await issue();
    script.topUps.push({ refuse: "CREDIT_CAP_REACHED" });
    expect(await redeem({ code, accountId: ACCOUNT })).toEqual({ refuse: "CREDIT_CAP_REACHED" });
    expect(store.get(id)?.state).toBe("issued");
    expect(calls.pays).toHaveLength(0);
  });

  it("refuses CREDIT_PAYMENT_FAILED on a failed payment; the voucher is redeemable", async () => {
    const { redeem, issue, store, script } = setup();
    const { code, id } = await issue();
    script.pays.push(outcome("failed"));
    expect(await redeem({ code, accountId: ACCOUNT })).toEqual({
      refuse: "CREDIT_PAYMENT_FAILED",
    });
    expect(store.get(id)?.state).toBe("issued");
  });

  it("answers unconfirmed on a payment timeout, keeping it crediting after one send", async () => {
    const { redeem, issue, store, script, calls } = setup();
    const { code, id } = await issue();
    script.pays.push(outcome("timeout"));
    expect(await redeem({ code, accountId: ACCOUNT })).toEqual({
      unconfirmed: { valueUsdCents: 500n },
    });
    expect(store.get(id)?.state).toBe("crediting");
    expect(calls.pays).toHaveLength(1);
  });

  it("resumes a timed-out payment by polling its hash and never sends it again", async () => {
    const { redeem, issue, script, calls } = setup();
    const { code } = await issue();
    script.pays.push(outcome("timeout"));
    await redeem({ code, accountId: ACCOUNT });
    expect(await redeem({ code, accountId: ACCOUNT })).toMatchObject({ credited: {} });
    expect(calls.pays).toHaveLength(1);
    expect(calls.waits).toBe(1);
    expect(calls.topUps).toBe(1);
  });

  it("sends once on resume when the node never saw the payment", async () => {
    const { redeem, issue, script, calls } = setup();
    const { code } = await issue();
    script.pays.push({ wait: "PAY_NO_ROUTE_YET", paymentHash: HASH });
    expect(await redeem({ code, accountId: ACCOUNT })).toMatchObject({ unconfirmed: {} });
    script.neverSent = true;
    expect(await redeem({ code, accountId: ACCOUNT })).toMatchObject({ credited: {} });
    expect(calls.pays).toHaveLength(2);
    expect(calls.waits).toBe(0);
  });

  it("refuses VOUCHER_USED for another account while crediting, or a layer 1 code", async () => {
    const { redeem, issue, store, script } = setup();
    const { code } = await issue();
    script.pays.push(outcome("timeout"));
    await redeem({ code, accountId: ACCOUNT });
    expect(await redeem({ code, accountId: OTHER_ACCOUNT })).toEqual({ refuse: "VOUCHER_USED" });
    const sent = await issue();
    store.claim(sent.id, "ckt1qyqaddressa");
    expect(await redeem({ code: sent.code, accountId: ACCOUNT })).toEqual({
      refuse: "VOUCHER_USED",
    });
  });

  it("releases the voucher when the service cannot be reached for a top-up", async () => {
    const { redeem, issue, store, script, calls } = setup();
    const { code, id } = await issue();
    script.topUps.push({ unknown: "TypeError" });
    expect(await redeem({ code, accountId: ACCOUNT })).toEqual({
      unavailable: "SERVICE_UNAVAILABLE",
    });
    expect(store.get(id)?.state).toBe("issued");
    expect(calls.pays).toHaveLength(0);
  });

  it("answers unconfirmed when the service cannot confirm, and a retry confirms", async () => {
    const { redeem, issue, store, script, calls } = setup();
    const { code, id } = await issue();
    script.confirms.push({ unknown: "TimeoutError" });
    expect(await redeem({ code, accountId: ACCOUNT })).toMatchObject({ unconfirmed: {} });
    expect(store.get(id)?.state).toBe("crediting");
    expect(await redeem({ code, accountId: ACCOUNT })).toMatchObject({
      credited: { balanceUsdMicros: 5_000_000n },
    });
    expect(calls.pays).toHaveLength(1);
  });

  it("refuses a malformed account id with ACCOUNT_INVALID and claims nothing", async () => {
    const { redeem, issue, store, calls } = setup();
    const { code, id } = await issue();
    expect(await redeem({ code, accountId: "A".repeat(64) })).toEqual({
      refuse: "ACCOUNT_INVALID",
    });
    expect(store.get(id)?.state).toBe("issued");
    expect(calls.topUps).toBe(0);
  });

  it("pays nothing and releases the voucher when the crediting record is not saved", async () => {
    let shouldFail = false;
    const write: VoucherFileWriter = () =>
      shouldFail ? Promise.reject(new Error("disk full")) : Promise.resolve();
    const { redeem, issue, store, calls } = setup({ write });
    const { code, id } = await issue();
    shouldFail = true;
    expect(await redeem({ code, accountId: ACCOUNT })).toEqual({
      unavailable: "PAYMENT_UNAVAILABLE",
    });
    expect(store.get(id)?.state).toBe("issued");
    expect(calls.pays).toHaveLength(0);
  });
});

describe("createCreditPayer", () => {
  const ops = {
    pay: () => Promise.resolve(outcome("reached")),
    waitForPayment: () => Promise.resolve(outcome("reached")),
  };
  const payerWith = (getPayment: () => Promise<never>) => createCreditPayer({ getPayment }, ops);

  it("calls a payment never sent only on a definite not found", async () => {
    const notFound = payerWith(() =>
      Promise.reject(new FiberRpcError("RPC_ERROR", "Payment session not found")),
    );
    expect(await notFound.isNeverSent(HASH)).toBe(true);
    const timeout = payerWith(() => Promise.reject(new FiberRpcError("RPC_TIMEOUT", "no reply")));
    expect(await timeout.isNeverSent(HASH)).toBe(false);
  });

  it("calls a payment the node knows sent", async () => {
    const inflight = {
      payment_hash: HASH,
      payment_preimage: undefined,
      status: "Inflight",
      created_at: 0n,
      last_updated_at: 0n,
      failed_error: undefined,
      fee: 0n,
    } as const;
    const known = createCreditPayer({ getPayment: () => Promise.resolve(inflight) }, ops);
    expect(await known.isNeverSent(HASH)).toBe(false);
  });
});
