import { createHash } from "node:crypto";
import { mintL402Token, type L402Grant } from "@payasyouask/core";
import { FiberRpcError, type CkbInvoiceStatus } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import type { InvoiceNode } from "#src/invoice-node.ts";
import {
  createL402Gate,
  INVOICE_EXPIRY_SEC,
  TOKEN_LIFETIME_MS,
  type Challenge,
  type ChallengeResult,
} from "#src/l402-gate.ts";
import { createQuoteBook } from "#src/quote-book.ts";
import { PLACEHOLDER_QUOTE_TABLE } from "#src/quote.ts";
import { createMemoryUsedTokenStore } from "#src/used-tokens.ts";

// Fake InvoiceNode: statuses as fnn 0.10.1 reports them (Open on creation, Paid once paid), payment
// hash = sha256(preimage) as for a sha256 invoice (fixture NEW_INVOICE_SHA256).
const L402_ROOT_KEY = new Uint8Array(32).fill(0x11);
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
  const gate = createL402Gate({
    l402RootKey: L402_ROOT_KEY,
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
    return `L402 ${challenge.token}:${toHex(preimageOf(challenge))}`;
  };
  return {
    gate,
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
  const grants: L402Grant[] = [];
  const serve = (grant: L402Grant): Promise<string> => {
    grants.push(grant);
    return Promise.resolve("served");
  };
  return { grants, serve };
}

describe("createL402Gate challenge", () => {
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

  it("refuses with INVOICE_ABOVE_QUOTE when the node reports a larger amount than quoted", async () => {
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

describe("createL402Gate authorize", () => {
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
    const authorization = `L402 ${challenge.token}:${"ab".repeat(32)}`;
    expect(await gate.authorize({ authorization, model: MODEL }, serve)).toEqual({
      refuse: "PREIMAGE_MISMATCH",
    });
    expect(grants).toHaveLength(0);
    expect(statusReads()).toBe(0);
  });

  it("refuses malformed, forged, expired and other-model tokens by their codes", async () => {
    const { gate, pay, clock } = setup();
    const challenge = okChallenge(await gate.challenge(request));
    const authorization = pay(challenge);
    const preimageHex = authorization.split(":")[1] ?? "";
    const forged = mintL402Token({
      tokenId: new Uint8Array(16).fill(9),
      l402RootKey: new Uint8Array(32).fill(0x22),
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
      [`L402 ${challenge.token}:zz`, "TOKEN_MALFORMED"],
      [`L402 ${"a".repeat(600)}:${preimageHex}`, "TOKEN_MALFORMED"],
      [`L402 ${forged}:${preimageHex}`, "TOKEN_SIGNATURE_INVALID"],
      [`L402 ${flipped}:${preimageHex}`, "TOKEN_SIGNATURE_INVALID"],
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
      const authorization = `L402 ${challenge.token}:${guess}`;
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
