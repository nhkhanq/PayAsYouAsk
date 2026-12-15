import { createHash } from "node:crypto";
import { mintF402Token, type F402Grant } from "@payasyouask/core";
import { FiberRpcError, type CkbInvoiceStatus } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import type { InvoiceNode } from "#src/payments/invoice-node.ts";
import {
  createF402Gate,
  INVOICE_EXPIRY_SEC,
  TOKEN_LIFETIME_MS,
  type Challenge,
  type ChallengeResult,
} from "#src/payments/f402-gate.ts";
import { createQuoteBook } from "#src/pricing/quote-book.ts";
import { PLACEHOLDER_QUOTE_TABLE } from "#src/pricing/quote.ts";
import { createUsageLedger, type LedgerLimits } from "#src/usage/usage-ledger.ts";
import { createMemoryUsedTokenStore } from "#src/payments/used-tokens.ts";

// Fake InvoiceNode: statuses as fnn 0.10.1 reports them (Open on creation, Paid once paid), payment
// hash = sha256(preimage) as for a sha256 invoice (fixture NEW_INVOICE_SHA256).
const F402_ROOT_KEY = new Uint8Array(32).fill(0x11);
const START_MS = 1_800_000_000_000;
const MODEL = "test-model";
const PRICE_SHANNONS = 100_000_000n;

const toHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
const sha256Hex = (bytes: Uint8Array): string =>
  `0x${createHash("sha256").update(bytes).digest("hex")}`;

type CreateCall = Parameters<InvoiceNode["createInvoice"]>[0];

function setup() {
  const created: CreateCall[] = [];
  const statuses = new Map<string, CkbInvoiceStatus>();
  const createErrors: Error[] = [];
  const statusErrors: Error[] = [];
  let statusReads = 0;
  const statusHold: { release?: Promise<void> } = {};
  let counter = 0;
  const clock = { nowMs: START_MS };
  const node: InvoiceNode = {
    createInvoice(input) {
      created.push(input);
      const error = createErrors.shift();
      if (error !== undefined) return Promise.reject(error);
      const paymentHashHex = sha256Hex(input.preimage);
      if (!statuses.has(paymentHashHex)) statuses.set(paymentHashHex, "Open");
      return Promise.resolve({
        invoiceAddress: `fibd1${paymentHashHex.slice(2, 30)}`,
        paymentHashHex,
        amountShannons: rate.isInflated ? input.priceShannons + 1n : input.priceShannons,
      });
    },
    async readInvoiceStatus(paymentHash) {
      statusReads++;
      await statusHold.release;
      const error = statusErrors.shift();
      if (error !== undefined) return Promise.reject(error);
      const status = statuses.get(`0x${toHex(paymentHash)}`);
      return status === undefined
        ? Promise.reject(new FiberRpcError("RPC_ERROR", "invoice not found"))
        : Promise.resolve(status);
    },
  };
  // 1 US cent per CKB, so a price in cents reads as the same number of CKB.
  const rate = { isMissing: false, isInflated: false, ageMs: 0 };
  const quotes = createQuoteBook({
    prices: PLACEHOLDER_QUOTE_TABLE,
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
  const gate = createF402Gate({
    f402RootKey: F402_ROOT_KEY,
    node,
    usedTokens: createMemoryUsedTokenStore(),
    quotes,
    now: () => clock.nowMs,
    randomBytes: (size) => new Uint8Array(size).fill(++counter),
  });
  const preimageOf = (challenge: Challenge): Uint8Array => {
    const call = created.find((entry) => sha256Hex(entry.preimage) === challenge.paymentHashHex);
    if (call === undefined) throw new Error("no invoice for this challenge");
    return call.preimage;
  };
  const pay = (challenge: Challenge): string => {
    statuses.set(challenge.paymentHashHex, "Paid");
    return `F402 ${challenge.token}:${toHex(preimageOf(challenge))}`;
  };
  return {
    gate,
    quotes,
    rate,
    created,
    statuses,
    createErrors,
    statusErrors,
    clock,
    pay,
    preimageOf,
    statusHold,
    statusReads: () => statusReads,
  };
}

function okChallenge(result: ChallengeResult): Challenge {
  if (!("ok" in result)) throw new Error(`expected a challenge, got ${JSON.stringify(result)}`);
  return result.ok;
}

const request = { model: MODEL, bodyHash: "body-1" };

function serveCounter() {
  const grants: F402Grant[] = [];
  const serve = (grant: F402Grant): Promise<string> => {
    grants.push(grant);
    return Promise.resolve("served");
  };
  return { grants, serve };
}

describe("createF402Gate challenge", () => {
  it("prices a document use at its own cap and binds that cap, so a short use never buys a long one", async () => {
    const { gate, created, pay } = setup();
    const long = okChallenge(await gate.challenge({ model: "test-model:doc", bodyHash: "doc" }));
    expect(created[0]?.priceShannons).toBe(4n * PRICE_SHANNONS);
    const short = okChallenge(await gate.challenge(request));
    const { grants, serve } = serveCounter();
    expect(
      await gate.authorize({ authorization: pay(short), model: "test-model:doc" }, serve),
    ).toEqual({ refuse: "TOKEN_MODEL_MISMATCH" });
    expect(
      await gate.authorize({ authorization: pay(long), model: "test-model:doc" }, serve),
    ).toMatchObject({ ok: "served" });
    expect(grants.map((grant) => [grant.model, grant.outputCapTokens])).toEqual([
      ["test-model:doc", 4096],
    ]);
  });

  it("asks for a sha256 invoice of exactly the quote and binds the token to it", async () => {
    const { gate, created, pay } = setup();
    const challenge = okChallenge(await gate.challenge(request));
    expect(created).toHaveLength(1);
    expect(created[0]?.priceShannons).toBe(PRICE_SHANNONS);
    expect(created[0]?.invoiceExpirySec).toBe(INVOICE_EXPIRY_SEC);
    expect(created[0]?.preimage).toHaveLength(32);
    expect(challenge.priceShannons).toBe(PRICE_SHANNONS);
    const { grants, serve } = serveCounter();
    await gate.authorize({ authorization: pay(challenge), model: MODEL }, serve);
    expect(grants[0]).toMatchObject({
      model: MODEL,
      outputCapTokens: 1024,
      priceShannons: PRICE_SHANNONS,
      expiresAtMs: START_MS + TOKEN_LIFETIME_MS,
    });
    expect(`0x${toHex(grants[0]?.paymentHash ?? new Uint8Array())}`).toBe(challenge.paymentHashHex);
  });

  it("quotes the price, the fee estimate and the validity of the challenge", async () => {
    const { gate, created } = setup();
    okChallenge(await gate.challenge(request));
    expect(created[0]?.priceShannons).toBe(PRICE_SHANNONS);
    expect(okChallenge(await gate.challenge(request)).validUntilMs).toBe(START_MS + 60_000);
    expect(okChallenge(await gate.challenge(request))).toMatchObject({
      priceShannons: PRICE_SHANNONS,
      feeShannons: 10_000_000n,
      totalShannons: 110_000_000n,
    });
  });

  it("refuses with RATE_STALE and creates no invoice when the rate is too old", async () => {
    const { gate, created, rate } = setup();
    rate.ageMs = 120_000;
    expect(await gate.challenge(request)).toEqual({ refuse: "RATE_STALE" });
    expect(created).toHaveLength(0);
  });

  it("refuses with RATE_MISSING and creates no invoice when there is no rate", async () => {
    const { gate, created, rate } = setup();
    rate.isMissing = true;
    expect(await gate.challenge(request)).toEqual({ refuse: "RATE_MISSING" });
    expect(created).toHaveLength(0);
  });

  it("refuses with INVOICE_ABOVE_QUOTE when the node reports more than the quote", async () => {
    const { gate, rate } = setup();
    rate.isInflated = true;
    expect(await gate.challenge(request)).toEqual({ refuse: "INVOICE_ABOVE_QUOTE" });
  });

  it("refuses an unknown model with MODEL_UNKNOWN and creates no invoice", async () => {
    const { gate, created } = setup();
    expect(await gate.challenge({ ...request, model: "no-such-model" })).toEqual({
      refuse: "MODEL_UNKNOWN",
    });
    expect(created).toHaveLength(0);
  });

  it("returns the same challenge for the same key and body, with one invoice", async () => {
    const { gate, created } = setup();
    const keyed = { ...request, idempotencyKey: "key-1" };
    const [first, second] = await Promise.all([gate.challenge(keyed), gate.challenge(keyed)]);
    const third = await gate.challenge(keyed);
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(created).toHaveLength(1);
  });

  it("refuses a known key with another body with IDEMPOTENCY_KEY_REUSED", async () => {
    const { gate, created } = setup();
    await gate.challenge({ ...request, idempotencyKey: "key-1" });
    expect(
      await gate.challenge({ ...request, bodyHash: "body-2", idempotencyKey: "key-1" }),
    ).toEqual({ refuse: "IDEMPOTENCY_KEY_REUSED" });
    expect(created).toHaveLength(1);
  });

  it("issues a new challenge for a key once its token has expired", async () => {
    const { gate, created, clock } = setup();
    const keyed = { ...request, idempotencyKey: "key-1" };
    const first = okChallenge(await gate.challenge(keyed));
    clock.nowMs += TOKEN_LIFETIME_MS;
    const second = okChallenge(await gate.challenge(keyed));
    expect(second.paymentHashHex).not.toBe(first.paymentHashHex);
    expect(created).toHaveLength(2);
  });

  it("answers INVOICE_UNCONFIRMED on a lost reply, then retries the same preimage", async () => {
    const { gate, created, createErrors } = setup();
    createErrors.push(new FiberRpcError("RPC_TIMEOUT", "no reply"));
    const keyed = { ...request, idempotencyKey: "key-1" };
    expect(await gate.challenge(keyed)).toEqual({ wait: "INVOICE_UNCONFIRMED" });
    const challenge = okChallenge(await gate.challenge(keyed));
    expect(created).toHaveLength(2);
    expect(created[1]?.preimage).toEqual(created[0]?.preimage);
    expect(challenge.paymentHashHex).toBe(sha256Hex(created[0]?.preimage ?? new Uint8Array()));
  });

  it("retries a lost reply with the same invoice and quote after the rate went stale", async () => {
    const { gate, created, createErrors, rate } = setup();
    createErrors.push(new FiberRpcError("RPC_TIMEOUT", "no reply"));
    const keyed = { ...request, idempotencyKey: "key-1" };
    expect(await gate.challenge(keyed)).toEqual({ wait: "INVOICE_UNCONFIRMED" });
    rate.ageMs = 120_000;
    const challenge = okChallenge(await gate.challenge(keyed));
    expect(created).toHaveLength(2);
    expect(created[1]?.preimage).toEqual(created[0]?.preimage);
    expect(created[1]?.priceShannons).toBe(PRICE_SHANNONS);
    expect(challenge).toMatchObject({
      priceShannons: PRICE_SHANNONS,
      feeShannons: 10_000_000n,
      totalShannons: 110_000_000n,
      // The window of the quote the invoice was issued from, not a new one.
      validUntilMs: START_MS + 60_000,
    });
    expect(await gate.challenge({ ...request, idempotencyKey: "key-2" })).toEqual({
      refuse: "RATE_STALE",
    });
    expect(created).toHaveLength(2);
  });

  it("rethrows a definite node error and forgets the key", async () => {
    const { gate, created, createErrors } = setup();
    createErrors.push(new FiberRpcError("RPC_ERROR", "refused"));
    const keyed = { ...request, idempotencyKey: "key-1" };
    await expect(gate.challenge(keyed)).rejects.toMatchObject({ code: "RPC_ERROR" });
    okChallenge(await gate.challenge(keyed));
    expect(created[1]?.preimage).not.toEqual(created[0]?.preimage);
  });
});

describe("createF402Gate authorize", () => {
  it("serves a paid token once and refuses it again with TOKEN_REUSED", async () => {
    const { gate, pay } = setup();
    const authorization = pay(okChallenge(await gate.challenge(request)));
    const { grants, serve } = serveCounter();
    expect(await gate.authorize({ authorization, model: MODEL }, serve)).toMatchObject({
      ok: "served",
    });
    expect(await gate.authorize({ authorization, model: MODEL }, serve)).toEqual({
      refuse: "TOKEN_REUSED",
    });
    expect(grants).toHaveLength(1);
  });

  it("serves exactly one of two concurrent retries with the same token", async () => {
    const { gate, pay } = setup();
    const authorization = pay(okChallenge(await gate.challenge(request)));
    const { grants, serve } = serveCounter();
    const results = await Promise.all([
      gate.authorize({ authorization, model: MODEL }, serve),
      gate.authorize({ authorization, model: MODEL }, serve),
    ]);
    expect(results.filter((result) => "ok" in result)).toHaveLength(1);
    expect(results).toContainEqual({ refuse: "TOKEN_REUSED" });
    expect(grants).toHaveLength(1);
  });

  it("keeps the token retryable when serving throws, then serves it once", async () => {
    const { gate, pay } = setup();
    const authorization = pay(okChallenge(await gate.challenge(request)));
    const failing = (): Promise<string> => Promise.reject(new Error("provider down"));
    await expect(gate.authorize({ authorization, model: MODEL }, failing)).rejects.toThrow(
      "provider down",
    );
    const { grants, serve } = serveCounter();
    expect(await gate.authorize({ authorization, model: MODEL }, serve)).toMatchObject({
      ok: "served",
    });
    expect(await gate.authorize({ authorization, model: MODEL }, serve)).toEqual({
      refuse: "TOKEN_REUSED",
    });
    expect(grants).toHaveLength(1);
  });

  it("refuses a preimage not hashing to the payment hash: PREIMAGE_MISMATCH", async () => {
    const { gate, pay, statusReads } = setup();
    const challenge = okChallenge(await gate.challenge(request));
    pay(challenge);
    const { grants, serve } = serveCounter();
    const authorization = `F402 ${challenge.token}:${"ab".repeat(32)}`;
    expect(await gate.authorize({ authorization, model: MODEL }, serve)).toEqual({
      refuse: "PREIMAGE_MISMATCH",
    });
    expect(grants).toHaveLength(0);
    expect(statusReads()).toBe(0);
  });

  it("refuses a token with the preimage of another paid invoice: PREIMAGE_MISMATCH", async () => {
    const { gate, pay } = setup();
    const first = okChallenge(await gate.challenge(request));
    const second = okChallenge(await gate.challenge({ ...request, bodyHash: "body-2" }));
    const firstAuthorization = pay(first);
    const secondAuthorization = pay(second);
    const secondPreimageHex = secondAuthorization.split(":")[1] ?? "";
    const { grants, serve } = serveCounter();
    const swapped = `F402 ${first.token}:${secondPreimageHex}`;
    expect(await gate.authorize({ authorization: swapped, model: MODEL }, serve)).toEqual({
      refuse: "PREIMAGE_MISMATCH",
    });
    expect(grants).toHaveLength(0);
    for (const authorization of [firstAuthorization, secondAuthorization]) {
      expect(await gate.authorize({ authorization, model: MODEL }, serve)).toMatchObject({
        ok: "served",
      });
    }
    expect(grants).toHaveLength(2);
  });

  it("refuses malformed, forged, expired and other-model tokens by their codes", async () => {
    const { gate, pay, clock } = setup();
    const challenge = okChallenge(await gate.challenge(request));
    const authorization = pay(challenge);
    const preimageHex = authorization.split(":")[1] ?? "";
    const forged = mintF402Token({
      tokenId: new Uint8Array(16).fill(9),
      f402RootKey: new Uint8Array(32).fill(0x22),
      paymentHash: new Uint8Array(Buffer.from(challenge.paymentHashHex.slice(2), "hex")),
      model: MODEL,
      outputCapTokens: 1024,
      priceShannons: PRICE_SHANNONS,
      expiresAtMs: START_MS + TOKEN_LIFETIME_MS,
    });
    const lastByte = challenge.token.endsWith("00") ? "01" : "00";
    const flipped = `${challenge.token.slice(0, -2)}${lastByte}`;
    const cases: [string, string][] = [
      ["Bearer abc", "TOKEN_MALFORMED"],
      [`F402 ${challenge.token}:zz`, "TOKEN_MALFORMED"],
      [`F402 ${"a".repeat(600)}:${preimageHex}`, "TOKEN_MALFORMED"],
      [`F402 ${forged}:${preimageHex}`, "TOKEN_SIGNATURE_INVALID"],
      [`F402 ${flipped}:${preimageHex}`, "TOKEN_SIGNATURE_INVALID"],
    ];
    const { grants, serve } = serveCounter();
    for (const [header, code] of cases) {
      expect(await gate.authorize({ authorization: header, model: MODEL }, serve)).toEqual({
        refuse: code,
      });
    }
    expect(await gate.authorize({ authorization, model: "other-model" }, serve)).toEqual({
      refuse: "TOKEN_MODEL_MISMATCH",
    });
    clock.nowMs = START_MS + TOKEN_LIFETIME_MS;
    expect(await gate.authorize({ authorization, model: MODEL }, serve)).toEqual({
      refuse: "TOKEN_EXPIRED",
    });
    expect(grants).toHaveLength(0);
  });

  it("never unlocks an invoice the node reports Expired or Cancelled", async () => {
    for (const status of ["Expired", "Cancelled"] as const) {
      const { gate, pay, statuses } = setup();
      const challenge = okChallenge(await gate.challenge(request));
      const authorization = pay(challenge);
      statuses.set(challenge.paymentHashHex, status);
      const { grants, serve } = serveCounter();
      expect(await gate.authorize({ authorization, model: MODEL }, serve)).toEqual({
        refuse: "INVOICE_NOT_PAID",
      });
      statuses.set(challenge.paymentHashHex, "Paid");
      expect(await gate.authorize({ authorization, model: MODEL }, serve)).toMatchObject({
        ok: "served",
      });
      expect(grants).toHaveLength(1);
    }
  });

  it("never unlocks an unpaid invoice: every guessed preimage is PREIMAGE_MISMATCH", async () => {
    const { gate, statuses } = setup();
    const challenge = okChallenge(await gate.challenge(request));
    statuses.set(challenge.paymentHashHex, "Expired");
    const { grants, serve } = serveCounter();
    for (const guess of ["00".repeat(32), "ff".repeat(32), "0123".repeat(16)]) {
      const authorization = `F402 ${challenge.token}:${guess}`;
      expect(await gate.authorize({ authorization, model: MODEL }, serve)).toEqual({
        refuse: "PREIMAGE_MISMATCH",
      });
    }
    expect(grants).toHaveLength(0);
  });

  it("answers PAYMENT_UNCONFIRMED until the node confirms, then serves the token", async () => {
    const { gate, pay, statuses, statusErrors } = setup();
    const challenge = okChallenge(await gate.challenge(request));
    const authorization = pay(challenge);
    const { grants, serve } = serveCounter();
    statusErrors.push(new FiberRpcError("RPC_TIMEOUT", "no reply"));
    expect(await gate.authorize({ authorization, model: MODEL }, serve)).toEqual({
      wait: "PAYMENT_UNCONFIRMED",
    });
    for (const status of ["Open", "Received"] as const) {
      statuses.set(challenge.paymentHashHex, status);
      expect(await gate.authorize({ authorization, model: MODEL }, serve)).toEqual({
        wait: "PAYMENT_UNCONFIRMED",
      });
    }
    statuses.set(challenge.paymentHashHex, "Paid");
    expect(await gate.authorize({ authorization, model: MODEL }, serve)).toMatchObject({
      ok: "served",
    });
    expect(grants).toHaveLength(1);
  });

  it("serves a paid token at most once when its expiry passes during the status read", async () => {
    const { gate, pay, clock, statusHold } = setup();
    const challenge = okChallenge(await gate.challenge(request));
    const authorization = pay(challenge);
    let release = (): void => undefined;
    statusHold.release = new Promise<void>((resolve) => {
      release = resolve;
    });
    clock.nowMs = START_MS + TOKEN_LIFETIME_MS - 1;
    const { grants, serve } = serveCounter();
    const retries = [1, 2].map(() => gate.authorize({ authorization, model: MODEL }, serve));
    clock.nowMs = START_MS + TOKEN_LIFETIME_MS;
    release();
    expect(await Promise.all(retries)).toEqual([
      { refuse: "TOKEN_EXPIRED" },
      { refuse: "TOKEN_EXPIRED" },
    ]);
    expect(grants).toHaveLength(0);
  });
});

describe("daily caps", () => {
  const capLimits = (cap: number): LedgerLimits => ({
    freeTriesPerDevicePerDay: 5,
    freeTryDailyCap: 100,
    freeTryModel: MODEL,
    modelDailyCaps: new Map(),
    defaultModelDailyCap: cap,
    globalDailyCap: 100,
    maxDevicesPerDay: 100,
    unpaidChallengesPerClient: 100,
  });

  function capped(cap: number, ledger = createUsageLedger({ limits: capLimits(cap) })) {
    const base = setup();
    const gate = createF402Gate({
      f402RootKey: F402_ROOT_KEY,
      node: {
        createInvoice: (input) => {
          base.created.push(input);
          const error = base.createErrors.shift();
          if (error !== undefined) return Promise.reject(error);
          return Promise.resolve({
            invoiceAddress: "fibd1x",
            paymentHashHex: sha256Hex(input.preimage),
            amountShannons: base.rate.isInflated ? input.priceShannons + 1n : input.priceShannons,
          });
        },
        readInvoiceStatus: () => Promise.resolve("Paid" as const),
      },
      usedTokens: createMemoryUsedTokenStore(),
      quotes: base.quotes,
      now: () => base.clock.nowMs,
      randomBytes: (() => {
        let counter = 100;
        return (size: number) => new Uint8Array(size).fill(++counter);
      })(),
      budget: ledger,
    });
    return { ...base, gate, ledger };
  }
  const request = { model: MODEL, bodyHash: "h" };

  it("refuses a reached cap before any invoice is created", async () => {
    const { gate, created } = capped(1);
    expect(await gate.challenge(request)).toHaveProperty("ok");
    const second = await gate.challenge(request);
    expect(second).toMatchObject({ refuse: "MODEL_CAP_REACHED" });
    expect(second).toHaveProperty("resumesAtMs");
    expect(created).toHaveLength(1);
  });

  it("lets two concurrent challenges at the last unit through once", async () => {
    const { gate, created } = capped(1);
    const results = await Promise.all([gate.challenge(request), gate.challenge(request)]);
    expect(results.filter((result) => "ok" in result)).toHaveLength(1);
    expect(created).toHaveLength(1);
  });

  it("serves a paid token even when the cap was reached after the invoice", async () => {
    const { gate, ledger, clock, preimageOf } = capped(1);
    const issued = await gate.challenge(request);
    if (!("ok" in issued)) throw new Error("expected a challenge");
    // A fresh ledger already at the cap models a restart that forgot the reservation.
    for (let i = 0; i < 3; i += 1) ledger.commit(`other${String(i)}`, MODEL, clock.nowMs);
    const authorization = `F402 ${issued.ok.token}:${toHex(preimageOf(issued.ok))}`;
    const result = await gate.authorize({ authorization, model: MODEL }, () =>
      Promise.resolve("ok"),
    );
    expect(result).toMatchObject({ ok: "ok" });
    expect(ledger.snapshot(clock.nowMs, 1).days[0]?.paidUses).toBe(4);
  });

  it("does not commit a failed serve, keeps the unit, and commits once on the retry", async () => {
    const { gate, ledger, clock, preimageOf } = capped(2);
    const issued = await gate.challenge(request);
    if (!("ok" in issued)) throw new Error("expected a challenge");
    const authorization = `F402 ${issued.ok.token}:${toHex(preimageOf(issued.ok))}`;
    const before = ledger.snapshot(clock.nowMs, 1);
    await expect(
      gate.authorize({ authorization, model: MODEL }, () =>
        Promise.reject(new Error("provider down")),
      ),
    ).rejects.toThrow("provider down");
    const afterFailure = ledger.snapshot(clock.nowMs, 1);
    expect(afterFailure.days[0]?.paidUses).toBe(0);
    expect(afterFailure.caps).toEqual(before.caps);
    // The unit is still reserved: only one more challenge fits under the cap of two.
    expect(await gate.challenge(request)).toHaveProperty("ok");
    expect(await gate.challenge(request)).toMatchObject({ refuse: "MODEL_CAP_REACHED" });
    const served = await gate.authorize({ authorization, model: MODEL }, () =>
      Promise.resolve("ok"),
    );
    expect(served).toMatchObject({ ok: "ok" });
    expect(ledger.snapshot(clock.nowMs, 1).days[0]?.paidUses).toBe(1);
    expect(
      await gate.authorize({ authorization, model: MODEL }, () => Promise.resolve("again")),
    ).toMatchObject({ refuse: "TOKEN_REUSED" });
    expect(ledger.snapshot(clock.nowMs, 1).days[0]?.paidUses).toBe(1);
  });

  it("gives the unit back when an idempotent invoice above the quote is refused", async () => {
    const { gate, ledger, clock, rate } = capped(1);
    rate.isInflated = true;
    expect(await gate.challenge({ ...request, idempotencyKey: "k1" })).toEqual({
      refuse: "INVOICE_ABOVE_QUOTE",
    });
    expect(ledger.snapshot(clock.nowMs, 1).caps.models[MODEL]?.remaining).toBe(1);
    rate.isInflated = false;
    expect(await gate.challenge({ ...request, idempotencyKey: "k2" })).toHaveProperty("ok");
  });

  it("holds an unpaid unit only while its invoice can be paid", async () => {
    const { gate, clock } = capped(1);
    expect(await gate.challenge(request)).toHaveProperty("ok");
    clock.nowMs += Number(INVOICE_EXPIRY_SEC) * 1000 - 1;
    expect(await gate.challenge(request)).toMatchObject({ refuse: "MODEL_CAP_REACHED" });
    clock.nowMs += 1;
    expect(await gate.challenge(request)).toHaveProperty("ok");
  });

  it("serves and counts a use paid after its unit lapsed", async () => {
    const { gate, ledger, clock, preimageOf } = capped(1);
    const issued = await gate.challenge(request);
    if (!("ok" in issued)) throw new Error("expected a challenge");
    clock.nowMs += Number(INVOICE_EXPIRY_SEC) * 1000;
    const authorization = `F402 ${issued.ok.token}:${toHex(preimageOf(issued.ok))}`;
    const served = await gate.authorize({ authorization, model: MODEL }, () =>
      Promise.resolve("ok"),
    );
    expect(served).toMatchObject({ ok: "ok" });
    expect(ledger.snapshot(clock.nowMs, 1).days[0]?.paidUses).toBe(1);
  });

  it("takes no second unit for an idempotent retry", async () => {
    const { gate, ledger, created, clock } = capped(1);
    const first = await gate.challenge({ ...request, idempotencyKey: "k1" });
    const retry = await gate.challenge({ ...request, idempotencyKey: "k1" });
    expect(first).toHaveProperty("ok");
    expect(retry).toEqual(first);
    expect(created).toHaveLength(1);
    // One unit, held once for both: nothing is used yet, and nothing is left for a new request.
    expect(ledger.snapshot(clock.nowMs, 1).caps.models[MODEL]).toEqual({
      cap: 1,
      used: 0,
      reserved: 1,
      remaining: 0,
    });
    expect(await gate.challenge(request)).toMatchObject({ refuse: "MODEL_CAP_REACHED" });
  });

  it("holds the unit as long as an invoice issued late by a retry can be paid", async () => {
    const { gate, createErrors, clock } = capped(1);
    const keyed = { ...request, idempotencyKey: "late" };
    createErrors.push(new FiberRpcError("RPC_TIMEOUT", "no reply"));
    expect(await gate.challenge(keyed)).toEqual({ wait: "INVOICE_UNCONFIRMED" });
    // The retry issues the invoice 500 s after the unit was first reserved.
    clock.nowMs += 500_000;
    expect(await gate.challenge(keyed)).toHaveProperty("ok");
    // 700 s after the first reservation the invoice can still be paid, so the unit is still held.
    clock.nowMs += 200_000;
    expect(await gate.challenge(request)).toMatchObject({ refuse: "MODEL_CAP_REACHED" });
    clock.nowMs += Number(INVOICE_EXPIRY_SEC) * 1000;
    expect(await gate.challenge(request)).toHaveProperty("ok");
  });

  it("stops counting a paid chat challenge against its client even if serving fails", async () => {
    const { gate, preimageOf } = capped(
      5,
      createUsageLedger({ limits: { ...capLimits(5), unpaidChallengesPerClient: 1 } }),
    );
    const mine = { ...request, client: "c" };
    const issued = await gate.challenge(mine);
    if (!("ok" in issued)) throw new Error("expected a challenge");
    expect(await gate.challenge(mine)).toMatchObject({ refuse: "TOO_MANY_UNPAID" });
    const authorization = `F402 ${issued.ok.token}:${toHex(preimageOf(issued.ok))}`;
    await expect(
      gate.authorize({ authorization, model: MODEL }, () =>
        Promise.reject(new Error("provider down")),
      ),
    ).rejects.toThrow("provider down");
    expect(await gate.challenge(mine)).toHaveProperty("ok");
  });

  it("never hands out a late invoice whose lapsed unit the cap no longer allows", async () => {
    const { gate, createErrors, clock, created } = capped(1);
    const keyed = { ...request, idempotencyKey: "too-late" };
    createErrors.push(new FiberRpcError("RPC_TIMEOUT", "no reply"));
    expect(await gate.challenge(keyed)).toEqual({ wait: "INVOICE_UNCONFIRMED" });
    // The first unit lapses and another request takes the cap.
    clock.nowMs += Number(INVOICE_EXPIRY_SEC) * 1000;
    expect(await gate.challenge(request)).toHaveProperty("ok");
    const late = await gate.challenge(keyed);
    expect(late).toMatchObject({ refuse: "MODEL_CAP_REACHED" });
    expect(created).toHaveLength(3);
  });

  it("frees the unit when the invoice cannot be confirmed", async () => {
    const { gate, createErrors } = capped(1);
    createErrors.push(new FiberRpcError("RPC_TIMEOUT", "no reply"));
    expect(await gate.challenge(request)).toEqual({ wait: "INVOICE_UNCONFIRMED" });
    expect(await gate.challenge(request)).toHaveProperty("ok");
  });
});
