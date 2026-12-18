import { creditAccountId, formatCreditKey } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import { createCreditLedger, type CreditLedger } from "#src/credit/credit-ledger.ts";
import { createCreditSpender } from "#src/credit/credit-spender.ts";
import { PLACEHOLDER_IMAGE_QUOTE_TABLE, PLACEHOLDER_QUOTE_TABLE } from "#src/pricing/quote.ts";
import { createUsageLedger, type LedgerLimits } from "#src/usage/usage-ledger.ts";

const NOON_MS = Date.UTC(2026, 11, 7, 12);
const KEY_BYTES = new Uint8Array(32).fill(7);
const CREDIT_KEY = formatCreditKey(KEY_BYTES);
const ACCOUNT = creditAccountId(KEY_BYTES);
const c = (cents: bigint): bigint => cents * 10_000n;

const limits = (override: Partial<LedgerLimits> = {}): LedgerLimits => ({
  freeTriesPerDevicePerDay: 5,
  freeTriesPerClientPerDay: 1000,
  freeTryDailyCap: 100,
  freeTryModel: "test-model",
  modelDailyCaps: new Map(),
  defaultModelDailyCap: 100,
  globalDailyCap: 100,
  maxDevicesPerDay: 100,
  unpaidChallengesPerClient: 100,
  ...override,
});

function credit(ledger: CreditLedger, valueUsdCents: bigint): void {
  if (valueUsdCents === 0n) return;
  const redemptionId = "1".repeat(64);
  ledger.reserveTopUp(
    { redemptionId, accountId: ACCOUNT, valueUsdCents, capUsdCents: 1000n },
    NOON_MS + 60_000,
    NOON_MS,
  );
  const paymentHashHex = `0x${redemptionId}`;
  ledger.attachInvoice(redemptionId, {
    paymentHashHex,
    invoiceAddress: "fibt1x",
    amountShannons: 1n,
  });
  ledger.creditTopUp(paymentHashHex, NOON_MS);
}

function setup(balanceUsdCents: bigint, override: Partial<LedgerLimits> = {}) {
  const ledger = createCreditLedger({});
  credit(ledger, balanceUsdCents);
  const budget = createUsageLedger({ limits: limits(override) });
  let counter = 0;
  const spenderFor = (prices = PLACEHOLDER_QUOTE_TABLE) =>
    createCreditSpender({
      ledger,
      prices,
      budget,
      holdMs: 600_000,
      now: () => NOON_MS,
      randomBytes: (size) => new Uint8Array(size).fill((counter += 1)),
    });
  return {
    ledger,
    budget,
    spender: spenderFor(),
    images: spenderFor(PLACEHOLDER_IMAGE_QUOTE_TABLE),
  };
}

const request = { creditKey: CREDIT_KEY, model: "test-model" };
const delivered = () => Promise.resolve({ charge: "answer" });

describe("createCreditSpender", () => {
  it("deducts exactly the quoted price of a served chat use and counts it once", async () => {
    const { spender, ledger, budget } = setup(500n);
    expect(await spender.spend(request, delivered)).toMatchObject({
      ok: "answer",
      chargedUsdMicros: c(1n),
    });
    expect(ledger.balanceOf(ACCOUNT)).toBe(c(499n));
    expect(ledger.view(ACCOUNT, NOON_MS)?.history.at(-1)).toMatchObject({
      kind: "use",
      amountUsdMicros: c(1n),
      model: "test-model",
    });
    expect(budget.snapshot(NOON_MS, 1).days[0]?.paidUses).toBe(1);
  });

  it("deducts 4 cents for a delivered image and nothing for a refused one", async () => {
    const { images, ledger } = setup(500n);
    const imageRequest = { creditKey: CREDIT_KEY, model: "test-image-model" };
    await images.spend(imageRequest, delivered);
    expect(ledger.balanceOf(ACCOUNT)).toBe(c(496n));
    expect(
      await images.spend(imageRequest, () => Promise.resolve({ release: "CONTENT_REFUSED" })),
    ).toMatchObject({ ok: "CONTENT_REFUSED", chargedUsdMicros: c(0n) });
    expect(ledger.balanceOf(ACCOUNT)).toBe(c(496n));
  });

  it("charges nothing and frees the cap unit when serving throws", async () => {
    const { spender, ledger, budget } = setup(500n);
    await expect(
      spender.spend(request, () => Promise.reject(new Error("provider down"))),
    ).rejects.toThrow("provider down");
    expect(ledger.balanceOf(ACCOUNT)).toBe(c(500n));
    expect(ledger.view(ACCOUNT, NOON_MS)?.reservedUsdMicros).toBe(c(0n));
    expect(budget.snapshot(NOON_MS, 1).caps.global.reserved).toBe(0);
  });

  it("refuses CREDIT_INSUFFICIENT before serving, holding no cap unit", async () => {
    const { spender, ledger, budget } = setup(1n);
    ledger.reserveUse(ACCOUNT, "held-elsewhere", 1n);
    let calls = 0;
    const serve = () => {
      calls += 1;
      return delivered();
    };
    expect(await spender.spend(request, serve)).toEqual({ refuse: "CREDIT_INSUFFICIENT" });
    expect(calls).toBe(0);
    expect(budget.snapshot(NOON_MS, 1).caps.global.reserved).toBe(0);
  });

  it("refuses CREDIT_ACCOUNT_UNKNOWN for a key never credited", async () => {
    const { spender, budget } = setup(0n);
    expect(await spender.spend(request, delivered)).toEqual({ refuse: "CREDIT_ACCOUNT_UNKNOWN" });
    expect(budget.snapshot(NOON_MS, 1).caps.global.reserved).toBe(0);
  });

  it("refuses a malformed key and an unknown model before anything is held", async () => {
    const { spender, ledger } = setup(500n);
    expect(await spender.spend({ ...request, creditKey: "x" }, delivered)).toEqual({
      refuse: "CREDIT_KEY_INVALID",
    });
    expect(await spender.spend({ ...request, model: "nope" }, delivered)).toEqual({
      refuse: "MODEL_UNKNOWN",
    });
    expect(ledger.view(ACCOUNT, NOON_MS)?.reservedUsdMicros).toBe(c(0n));
  });

  it("refuses MODEL_CAP_REACHED without holding any credit", async () => {
    const { spender, ledger } = setup(500n, { defaultModelDailyCap: 0 });
    expect(await spender.spend(request, delivered)).toMatchObject({ refuse: "MODEL_CAP_REACHED" });
    expect(ledger.balanceOf(ACCOUNT)).toBe(c(500n));
    expect(ledger.view(ACCOUNT, NOON_MS)?.reservedUsdMicros).toBe(c(0n));
  });

  it("serves one of two concurrent uses on a balance of 1 cent", async () => {
    const { spender, ledger } = setup(1n);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = () => gate.then(delivered);
    const first = spender.spend(request, slow);
    const second = await spender.spend(request, slow);
    release();
    expect(second).toEqual({ refuse: "CREDIT_INSUFFICIENT" });
    expect(await first).toMatchObject({ chargedUsdMicros: c(1n) });
    expect(ledger.balanceOf(ACCOUNT)).toBe(c(0n));
  });
});
