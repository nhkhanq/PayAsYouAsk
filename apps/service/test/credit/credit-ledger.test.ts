import { describe, expect, it } from "vitest";
import {
  CREDIT_HISTORY_MAX_ENTRIES,
  createCreditLedger,
  type CreditLedger,
} from "#src/credit/credit-ledger.ts";

const ACCOUNT = "a".repeat(64);
const OTHER_ACCOUNT = "b".repeat(64);
const CAP = 1000n;
const c = (cents: bigint): bigint => cents * 10_000n;
const NOW = 1_000_000;
const HOLD_UNTIL = NOW + 60_000;

const hashOf = (label: string): string => `0x${label.repeat(64).slice(0, 64)}`;

function creditedLedger(valueUsdCents: bigint, ledger = createCreditLedger({})): CreditLedger {
  const redemptionId = String(valueUsdCents).padStart(64, "0");
  const reserved = ledger.reserveTopUp(
    { redemptionId, accountId: ACCOUNT, valueUsdCents, capUsdCents: CAP },
    HOLD_UNTIL,
    NOW,
  );
  if (!("ok" in reserved)) throw new Error("top-up not reserved");
  const paymentHashHex = `0x${redemptionId}`;
  ledger.attachInvoice(redemptionId, {
    paymentHashHex,
    invoiceAddress: "fibt1example",
    amountShannons: 1n,
  });
  ledger.creditTopUp(paymentHashHex, NOW);
  return ledger;
}

describe("createCreditLedger", () => {
  it("shows a credited top-up of 500 as a balance of 500 with one history entry", () => {
    const ledger = creditedLedger(500n);
    expect(ledger.balanceOf(ACCOUNT)).toBe(c(500n));
    expect(ledger.view(ACCOUNT, NOW)?.history).toEqual([
      { kind: "topup", amountUsdMicros: c(500n), atMs: NOW, balanceAfterUsdMicros: c(500n) },
    ]);
  });

  it("credits the same payment hash once", () => {
    const ledger = creditedLedger(500n);
    expect(ledger.creditTopUp(`0x${"500".padStart(64, "0")}`, NOW + 1)).toEqual({ ok: c(500n) });
    expect(ledger.balanceOf(ACCOUNT)).toBe(c(500n));
    expect(ledger.view(ACCOUNT, NOW)?.history).toHaveLength(1);
  });

  it("refuses TOPUP_UNKNOWN for a payment hash it never issued", () => {
    expect(createCreditLedger({}).creditTopUp(hashOf("c"), NOW)).toEqual({
      refuse: "TOPUP_UNKNOWN",
    });
  });

  it("refuses a second use beyond the available credit until the first is released", () => {
    const ledger = creditedLedger(7n);
    expect(ledger.reserveUse(ACCOUNT, "use-1", c(5n))).toEqual({ ok: true });
    expect(ledger.reserveUse(ACCOUNT, "use-2", c(5n))).toEqual({ refuse: "CREDIT_INSUFFICIENT" });
    expect(ledger.view(ACCOUNT, NOW)?.reservedUsdMicros).toBe(c(5n));
    ledger.releaseUse("use-1");
    expect(ledger.reserveUse(ACCOUNT, "use-2", c(5n))).toEqual({ ok: true });
  });

  it("deducts exactly the price of a committed use and records it", () => {
    const ledger = creditedLedger(500n);
    ledger.reserveUse(ACCOUNT, "use-1", c(5n));
    ledger.commitUse("use-1", "premium-chat", NOW + 10);
    expect(ledger.balanceOf(ACCOUNT)).toBe(c(495n));
    expect(ledger.view(ACCOUNT, NOW)?.history.at(-1)).toEqual({
      kind: "use",
      amountUsdMicros: c(5n),
      model: "premium-chat",
      atMs: NOW + 10,
      balanceAfterUsdMicros: c(495n),
    });
  });

  it("deducts a price below one cent exactly and refuses a use the rest cannot cover", () => {
    const ledger = creditedLedger(1n);
    for (let index = 0; index < 8; index += 1) {
      expect(ledger.reserveUse(ACCOUNT, `use-${String(index)}`, 1_200n)).toEqual({ ok: true });
      ledger.commitUse(`use-${String(index)}`, "fast-chat", NOW);
    }
    expect(ledger.balanceOf(ACCOUNT)).toBe(400n);
    expect(ledger.reserveUse(ACCOUNT, "use-9", 1_200n)).toEqual({ refuse: "CREDIT_INSUFFICIENT" });
  });

  it("leaves the balance and history unchanged when a use is released", () => {
    const ledger = creditedLedger(500n);
    ledger.reserveUse(ACCOUNT, "use-1", c(5n));
    ledger.releaseUse("use-1");
    ledger.commitUse("use-1", "premium-chat", NOW);
    expect(ledger.balanceOf(ACCOUNT)).toBe(c(500n));
    expect(ledger.view(ACCOUNT, NOW)?.history).toHaveLength(1);
  });

  it("refuses CREDIT_ACCOUNT_UNKNOWN for an account never credited", () => {
    expect(createCreditLedger({}).reserveUse(OTHER_ACCOUNT, "use-1", c(1n))).toEqual({
      refuse: "CREDIT_ACCOUNT_UNKNOWN",
    });
    expect(createCreditLedger({}).view(OTHER_ACCOUNT, NOW)).toBeUndefined();
  });

  it("refuses CREDIT_CAP_REACHED when balance and pending top-ups would pass the cap", () => {
    const ledger = creditedLedger(400n);
    const request = (redemptionId: string, valueUsdCents: bigint) =>
      ledger.reserveTopUp(
        { redemptionId, accountId: ACCOUNT, valueUsdCents, capUsdCents: CAP },
        HOLD_UNTIL,
        NOW,
      );
    expect(request("1".repeat(64), 500n)).toHaveProperty("ok");
    expect(ledger.view(ACCOUNT, NOW)?.pendingTopUpUsdMicros).toBe(c(500n));
    expect(request("2".repeat(64), 200n)).toEqual({ refuse: "CREDIT_CAP_REACHED" });
  });

  it("stops counting a pending top-up past its hold, yet still credits it when paid", () => {
    const ledger = createCreditLedger({});
    const request = (redemptionId: string, nowMs: number) =>
      ledger.reserveTopUp(
        { redemptionId, accountId: ACCOUNT, valueUsdCents: 600n, capUsdCents: CAP },
        nowMs + 60_000,
        nowMs,
      );
    request("1".repeat(64), NOW);
    ledger.attachInvoice("1".repeat(64), {
      paymentHashHex: hashOf("1"),
      invoiceAddress: "fibt1example",
      amountShannons: 1n,
    });
    expect(request("2".repeat(64), NOW)).toEqual({ refuse: "CREDIT_CAP_REACHED" });
    expect(request("2".repeat(64), HOLD_UNTIL)).toHaveProperty("ok");
    expect(ledger.creditTopUp(hashOf("1"), HOLD_UNTIL + 1)).toEqual({ ok: c(600n) });
  });

  it("returns the same top-up for the same redemption, and refuses it for another account", () => {
    const ledger = createCreditLedger({});
    const request = { redemptionId: "1".repeat(64), valueUsdCents: 500n, capUsdCents: CAP };
    const first = ledger.reserveTopUp({ ...request, accountId: ACCOUNT }, HOLD_UNTIL, NOW);
    if (!("ok" in first)) throw new Error("not reserved");
    expect(ledger.reserveTopUp({ ...request, accountId: ACCOUNT }, HOLD_UNTIL, NOW)).toEqual({
      existing: first.ok,
    });
    expect(ledger.reserveTopUp({ ...request, accountId: OTHER_ACCOUNT }, HOLD_UNTIL, NOW)).toEqual({
      refuse: "REDEMPTION_ID_REUSED",
    });
  });

  it("frees the cap of a released top-up and of one the node reports not paid", () => {
    const ledger = createCreditLedger({});
    const request = (redemptionId: string) =>
      ledger.reserveTopUp(
        { redemptionId, accountId: ACCOUNT, valueUsdCents: 600n, capUsdCents: CAP },
        HOLD_UNTIL,
        NOW,
      );
    request("1".repeat(64));
    ledger.releaseTopUp("1".repeat(64));
    request("2".repeat(64));
    ledger.attachInvoice("2".repeat(64), {
      paymentHashHex: hashOf("2"),
      invoiceAddress: "fibt1example",
      amountShannons: 1n,
    });
    ledger.markNotPaid(hashOf("2"));
    expect(ledger.findTopUp(hashOf("2"))?.status).toBe("notPaid");
    expect(request("3".repeat(64))).toHaveProperty("ok");
  });

  it("keeps the current top-up of a redemption when an old replaced one is ended", () => {
    const ledger = createCreditLedger({});
    const request = { redemptionId: "1".repeat(64), accountId: ACCOUNT, capUsdCents: CAP };
    ledger.reserveTopUp({ ...request, valueUsdCents: 600n }, NOW + 60_000, NOW);
    ledger.attachInvoice(request.redemptionId, {
      paymentHashHex: hashOf("a"),
      invoiceAddress: "fibt1old",
      amountShannons: 1n,
    });
    const later = NOW + 60_000;
    const replaced = ledger.reserveTopUp(
      { ...request, valueUsdCents: 600n },
      later + 60_000,
      later,
    );
    if (!("ok" in replaced)) throw new Error("not replaced");
    ledger.attachInvoice(request.redemptionId, {
      paymentHashHex: hashOf("b"),
      invoiceAddress: "fibt1new",
      amountShannons: 1n,
    });
    ledger.markNotPaid(hashOf("a"));
    expect(ledger.view(ACCOUNT, later)).toBeUndefined();
    const again = ledger.reserveTopUp({ ...request, valueUsdCents: 600n }, later + 60_000, later);
    expect(again).toMatchObject({ existing: { invoice: { paymentHashHex: hashOf("b") } } });
    expect(
      ledger.reserveTopUp(
        { ...request, redemptionId: "2".repeat(64), valueUsdCents: 600n },
        later + 60_000,
        later,
      ),
    ).toEqual({ refuse: "CREDIT_CAP_REACHED" });
  });

  it("keeps the newest 100 history entries", () => {
    const ledger = creditedLedger(1000n);
    for (let index = 0; index < CREDIT_HISTORY_MAX_ENTRIES + 5; index += 1) {
      ledger.reserveUse(ACCOUNT, `use-${String(index)}`, c(1n));
      ledger.commitUse(`use-${String(index)}`, "test-model", NOW + index);
    }
    const history = ledger.view(ACCOUNT, NOW)?.history ?? [];
    expect(history).toHaveLength(CREDIT_HISTORY_MAX_ENTRIES);
    expect(history.at(-1)?.balanceAfterUsdMicros).toBe(c(1000n - 105n));
    expect(history[0]?.kind).toBe("use");
  });

  it("asks for a save after each change that must survive a restart", () => {
    let requests = 0;
    const ledger = creditedLedger(
      500n,
      createCreditLedger({ persistence: { request: () => (requests += 1) } }),
    );
    expect(requests).toBe(2);
    ledger.reserveUse(ACCOUNT, "use-1", c(1n));
    ledger.commitUse("use-1", "test-model", NOW);
    expect(requests).toBe(3);
  });

  it("keeps balances, issued top-ups and credited hashes through exportState and back", () => {
    const ledger = creditedLedger(500n);
    ledger.reserveTopUp(
      { redemptionId: "9".repeat(64), accountId: ACCOUNT, valueUsdCents: 100n, capUsdCents: CAP },
      HOLD_UNTIL,
      NOW,
    );
    ledger.attachInvoice("9".repeat(64), {
      paymentHashHex: hashOf("9"),
      invoiceAddress: "fibt1example",
      amountShannons: 2n,
    });
    ledger.reserveTopUp(
      { redemptionId: "8".repeat(64), accountId: ACCOUNT, valueUsdCents: 100n, capUsdCents: CAP },
      HOLD_UNTIL,
      NOW,
    );
    const state = ledger.exportState();
    expect(state.topUps).toHaveLength(2);
    const restored = createCreditLedger({ state });
    expect(restored.exportState()).toEqual(state);
    expect(restored.view(ACCOUNT, NOW)?.pendingTopUpUsdMicros).toBe(c(100n));
    expect(restored.creditTopUp(`0x${"500".padStart(64, "0")}`, NOW)).toEqual({ ok: c(500n) });
    expect(restored.creditTopUp(hashOf("9"), NOW)).toEqual({ ok: c(600n) });
  });

  describe("unpaid top-up limits", () => {
    const limited = () => createCreditLedger({ limits: { unpaidPerClient: 2, unpaidMax: 3 } });
    const reserve = (ledger: CreditLedger, id: string, client?: string, nowMs = NOW) =>
      ledger.reserveTopUp(
        {
          redemptionId: id.repeat(64),
          accountId: ACCOUNT,
          valueUsdCents: 1n,
          capUsdCents: CAP,
          ...(client === undefined ? {} : { client }),
        },
        nowMs + 60_000,
        nowMs,
      );

    it("refuses TOO_MANY_UNPAID to a client past its count until the oldest hold ends", () => {
      const ledger = limited();
      expect(reserve(ledger, "1", "client-a")).toHaveProperty("ok");
      expect(reserve(ledger, "2", "client-a", NOW + 10)).toHaveProperty("ok");
      expect(reserve(ledger, "3", "client-a", NOW + 20)).toEqual({
        refuse: "TOO_MANY_UNPAID",
        resumesAtMs: HOLD_UNTIL,
      });
      expect(reserve(ledger, "3", "client-b", NOW + 20)).toHaveProperty("ok");
      expect(reserve(ledger, "4", "client-a", HOLD_UNTIL)).toHaveProperty("ok");
    });

    it("waits SERVICE_BUSY once the maximum of unpaid top-ups is held", () => {
      const ledger = limited();
      for (const [id, client] of [
        ["1", "a"],
        ["2", "b"],
        ["3", "c"],
      ] as const) {
        expect(reserve(ledger, id, client)).toHaveProperty("ok");
      }
      expect(reserve(ledger, "4", "d")).toEqual({ wait: "SERVICE_BUSY" });
      ledger.releaseTopUp("1".repeat(64));
      expect(reserve(ledger, "4", "d")).toHaveProperty("ok");
    });

    it("stops counting a top-up once it is credited", () => {
      const ledger = limited();
      expect(reserve(ledger, "1", "client-a")).toHaveProperty("ok");
      expect(reserve(ledger, "2", "client-a")).toHaveProperty("ok");
      const paymentHashHex = hashOf("e");
      ledger.attachInvoice("1".repeat(64), {
        paymentHashHex,
        invoiceAddress: "fibt1example",
        amountShannons: 1n,
      });
      ledger.creditTopUp(paymentHashHex, NOW);
      expect(reserve(ledger, "3", "client-a")).toHaveProperty("ok");
    });
  });
});
