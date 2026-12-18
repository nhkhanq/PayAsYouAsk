import { describe, expect, it } from "vitest";
import { formatCkb } from "#src/format-ckb.ts";
import { checkInvoice, type DecodedInvoice } from "#src/invoice-check.ts";
import {
  convertUsdCentsToShannons,
  convertUsdMicrosToShannons,
  FEE_RATE_PPM_DENOMINATOR,
  PRICE_CONVERSION_REFUSAL_CODES,
  quoteUse,
  USD_MICROS_PER_CENT,
  routingFeeShannons,
  SHANNONS_PER_CKB,
} from "#src/price-conversion.ts";

const ONE_CENT_PER_CKB = 1_000_000n;
const POINT_SEVEN_CENTS_PER_CKB = 700_000n;
const TEN_PERCENT_PPM = 100_000n;

describe("convertUsdCentsToShannons", () => {
  it("converts a whole result exactly", () => {
    expect(
      convertUsdCentsToShannons({
        priceUsdCents: 100n,
        ckbRateMicroUsdCentsPerCkb: ONE_CENT_PER_CKB,
      }),
    ).toEqual({ ok: 10_000_000_000n });
  });

  it("adds no extra shannon when the division is exact", () => {
    expect(
      convertUsdCentsToShannons({
        priceUsdCents: 1n,
        ckbRateMicroUsdCentsPerCkb: ONE_CENT_PER_CKB,
      }),
    ).toEqual({ ok: SHANNONS_PER_CKB });
  });

  it("rounds a fractional result up to the next shannon", () => {
    expect(
      convertUsdCentsToShannons({
        priceUsdCents: 1n,
        ckbRateMicroUsdCentsPerCkb: POINT_SEVEN_CENTS_PER_CKB,
      }),
    ).toEqual({ ok: 142_857_143n });
  });

  it("never undercharges and never exceeds the exact value by a shannon", () => {
    const cases: readonly [bigint, bigint][] = [
      [1n, 3n],
      [7n, 700_000n],
      [333n, 1_234_567n],
      [99_999n, 999_999n],
      [5n, 2_500_000_000n],
    ];
    for (const [priceUsdCents, rate] of cases) {
      const result = convertUsdCentsToShannons({
        priceUsdCents,
        ckbRateMicroUsdCentsPerCkb: rate,
      });
      if (!("ok" in result)) throw new Error("expected ok");
      const exactNumerator = priceUsdCents * 1_000_000n * SHANNONS_PER_CKB;
      expect(result.ok * rate).toBeGreaterThanOrEqual(exactNumerator);
      expect((result.ok - 1n) * rate).toBeLessThan(exactNumerator);
    }
  });

  it("converts a zero price to zero", () => {
    expect(
      convertUsdCentsToShannons({
        priceUsdCents: 0n,
        ckbRateMicroUsdCentsPerCkb: ONE_CENT_PER_CKB,
      }),
    ).toEqual({ ok: 0n });
  });

  it("refuses a negative price with PRICE_NEGATIVE", () => {
    expect(
      convertUsdCentsToShannons({
        priceUsdCents: -1n,
        ckbRateMicroUsdCentsPerCkb: ONE_CENT_PER_CKB,
      }),
    ).toEqual({ refuse: "PRICE_NEGATIVE" });
  });

  it("refuses a missing rate with RATE_MISSING", () => {
    expect(
      convertUsdCentsToShannons({ priceUsdCents: 1n, ckbRateMicroUsdCentsPerCkb: undefined }),
    ).toEqual({ refuse: "RATE_MISSING" });
  });

  it("refuses a zero or negative rate with RATE_NOT_POSITIVE", () => {
    for (const rate of [0n, -5n]) {
      expect(
        convertUsdCentsToShannons({ priceUsdCents: 1n, ckbRateMicroUsdCentsPerCkb: rate }),
      ).toEqual({ refuse: "RATE_NOT_POSITIVE" });
    }
  });

  it("stays exact beyond the largest safe floating-point integer", () => {
    const priceUsdCents = 10n ** 30n;
    const result = convertUsdCentsToShannons({
      priceUsdCents,
      ckbRateMicroUsdCentsPerCkb: ONE_CENT_PER_CKB,
    });
    expect(result).toEqual({ ok: 10n ** 30n * SHANNONS_PER_CKB });
  });

  it("refuses a price that is not a bigint with PRICE_NOT_INTEGER", () => {
    for (const price of [1.5, 1, Number.NaN]) {
      expect(
        convertUsdCentsToShannons({
          priceUsdCents: price as unknown as bigint,
          ckbRateMicroUsdCentsPerCkb: ONE_CENT_PER_CKB,
        }),
      ).toEqual({ refuse: "PRICE_NOT_INTEGER" });
    }
  });

  it("refuses a rate that is not a bigint with RATE_NOT_POSITIVE", () => {
    expect(
      convertUsdCentsToShannons({
        priceUsdCents: 1n,
        ckbRateMicroUsdCentsPerCkb: 0.7 as unknown as bigint,
      }),
    ).toEqual({ refuse: "RATE_NOT_POSITIVE" });
  });

  it("is displayed with the existing formatter", () => {
    const whole = convertUsdCentsToShannons({
      priceUsdCents: 100n,
      ckbRateMicroUsdCentsPerCkb: ONE_CENT_PER_CKB,
    });
    const fractional = convertUsdCentsToShannons({
      priceUsdCents: 1n,
      ckbRateMicroUsdCentsPerCkb: POINT_SEVEN_CENTS_PER_CKB,
    });
    if (!("ok" in whole) || !("ok" in fractional)) throw new Error("expected ok");
    expect(formatCkb(whole.ok)).toBe("100 CKB");
    expect(formatCkb(fractional.ok)).toBe("1.42857143 CKB");
  });
});

describe("convertUsdMicrosToShannons", () => {
  it("prices a hundredth of a cent exactly", () => {
    expect(
      convertUsdMicrosToShannons({
        priceUsdMicros: 100n,
        ckbRateMicroUsdCentsPerCkb: ONE_CENT_PER_CKB,
      }),
    ).toEqual({ ok: SHANNONS_PER_CKB / 100n });
  });

  it("agrees with the cent conversion for a whole number of cents", () => {
    for (const cents of [1n, 7n, 250n]) {
      expect(
        convertUsdMicrosToShannons({
          priceUsdMicros: cents * USD_MICROS_PER_CENT,
          ckbRateMicroUsdCentsPerCkb: POINT_SEVEN_CENTS_PER_CKB,
        }),
      ).toEqual(
        convertUsdCentsToShannons({
          priceUsdCents: cents,
          ckbRateMicroUsdCentsPerCkb: POINT_SEVEN_CENTS_PER_CKB,
        }),
      );
    }
  });

  it("rounds a fraction of a shannon up", () => {
    expect(
      convertUsdMicrosToShannons({ priceUsdMicros: 1n, ckbRateMicroUsdCentsPerCkb: 3n }),
    ).toEqual({ ok: ceil(100n * SHANNONS_PER_CKB, 3n) });
  });

  it("refuses a negative price", () => {
    expect(
      convertUsdMicrosToShannons({ priceUsdMicros: -1n, ckbRateMicroUsdCentsPerCkb: 1n }),
    ).toEqual({ refuse: "PRICE_NEGATIVE" });
  });
});

const ceil = (numerator: bigint, denominator: bigint): bigint =>
  (numerator + denominator - 1n) / denominator;

describe("routingFeeShannons", () => {
  const hundredCkb = 100n * SHANNONS_PER_CKB;

  it("charges nothing at 0%", () => {
    expect(routingFeeShannons({ amountShannons: hundredCkb, feeRatePpm: 0n })).toEqual({ ok: 0n });
  });

  it("charges 10 CKB on 100 CKB at 10%", () => {
    expect(routingFeeShannons({ amountShannons: hundredCkb, feeRatePpm: TEN_PERCENT_PPM })).toEqual(
      { ok: 10n * SHANNONS_PER_CKB },
    );
  });

  it("charges the whole amount at 100%", () => {
    expect(
      routingFeeShannons({ amountShannons: hundredCkb, feeRatePpm: FEE_RATE_PPM_DENOMINATOR }),
    ).toEqual({ ok: hundredCkb });
  });

  it("rounds the fee up to the next shannon", () => {
    expect(routingFeeShannons({ amountShannons: 1n, feeRatePpm: TEN_PERCENT_PPM })).toEqual({
      ok: 1n,
    });
    expect(routingFeeShannons({ amountShannons: 15n, feeRatePpm: TEN_PERCENT_PPM })).toEqual({
      ok: 2n,
    });
  });

  it("charges nothing on a zero amount", () => {
    expect(routingFeeShannons({ amountShannons: 0n, feeRatePpm: TEN_PERCENT_PPM })).toEqual({
      ok: 0n,
    });
  });

  it("refuses a negative amount with AMOUNT_NEGATIVE", () => {
    expect(routingFeeShannons({ amountShannons: -1n, feeRatePpm: TEN_PERCENT_PPM })).toEqual({
      refuse: "AMOUNT_NEGATIVE",
    });
  });

  it("refuses a fee rate below 0 or above 100% with FEE_RATE_INVALID", () => {
    for (const feeRatePpm of [-1n, 1_000_001n, 0.1 as unknown as bigint]) {
      expect(routingFeeShannons({ amountShannons: hundredCkb, feeRatePpm })).toEqual({
        refuse: "FEE_RATE_INVALID",
      });
    }
  });

  it("stays exact beyond the largest safe floating-point integer", () => {
    expect(routingFeeShannons({ amountShannons: 10n ** 30n, feeRatePpm: TEN_PERCENT_PPM })).toEqual(
      { ok: 10n ** 29n },
    );
  });
});

describe("quoteUse", () => {
  it("adds the fee on top of the price", () => {
    const quote = quoteUse({
      priceUsdMicros: 100n * USD_MICROS_PER_CENT,
      ckbRateMicroUsdCentsPerCkb: ONE_CENT_PER_CKB,
      feeRatePpm: TEN_PERCENT_PPM,
    });
    expect(quote).toEqual({
      ok: {
        priceShannons: 100n * SHANNONS_PER_CKB,
        feeShannons: 10n * SHANNONS_PER_CKB,
        totalShannons: 110n * SHANNONS_PER_CKB,
      },
    });
  });

  it("uses the standalone conversion for the price and the fee on that price", () => {
    const quote = quoteUse({
      priceUsdMicros: 1n * USD_MICROS_PER_CENT,
      ckbRateMicroUsdCentsPerCkb: POINT_SEVEN_CENTS_PER_CKB,
      feeRatePpm: TEN_PERCENT_PPM,
    });
    if (!("ok" in quote)) throw new Error("expected ok");
    expect(quote.ok.priceShannons).toBe(142_857_143n);
    expect(quote.ok.feeShannons).toBe(14_285_715n);
    expect(quote.ok.totalShannons).toBe(quote.ok.priceShannons + quote.ok.feeShannons);
  });

  it("returns only bigint amounts", () => {
    const quote = quoteUse({
      priceUsdMicros: 3n * USD_MICROS_PER_CENT,
      ckbRateMicroUsdCentsPerCkb: POINT_SEVEN_CENTS_PER_CKB,
      feeRatePpm: TEN_PERCENT_PPM,
    });
    if (!("ok" in quote)) throw new Error("expected ok");
    expect(typeof quote.ok.priceShannons).toBe("bigint");
    expect(typeof quote.ok.feeShannons).toBe("bigint");
    expect(typeof quote.ok.totalShannons).toBe("bigint");
  });

  it("quotes zero for a zero price", () => {
    expect(
      quoteUse({
        priceUsdMicros: 0n,
        ckbRateMicroUsdCentsPerCkb: ONE_CENT_PER_CKB,
        feeRatePpm: TEN_PERCENT_PPM,
      }),
    ).toEqual({ ok: { priceShannons: 0n, feeShannons: 0n, totalShannons: 0n } });
  });

  it("checks the price, then the rate, then the fee rate", () => {
    expect(
      quoteUse({
        priceUsdMicros: -1n * USD_MICROS_PER_CENT,
        ckbRateMicroUsdCentsPerCkb: undefined,
        feeRatePpm: -1n,
      }),
    ).toEqual({ refuse: "PRICE_NEGATIVE" });
    expect(
      quoteUse({
        priceUsdMicros: 1n * USD_MICROS_PER_CENT,
        ckbRateMicroUsdCentsPerCkb: undefined,
        feeRatePpm: -1n,
      }),
    ).toEqual({ refuse: "RATE_MISSING" });
    expect(
      quoteUse({
        priceUsdMicros: 1n * USD_MICROS_PER_CENT,
        ckbRateMicroUsdCentsPerCkb: 0n,
        feeRatePpm: -1n,
      }),
    ).toEqual({ refuse: "RATE_NOT_POSITIVE" });
    expect(
      quoteUse({
        priceUsdMicros: 1n * USD_MICROS_PER_CENT,
        ckbRateMicroUsdCentsPerCkb: ONE_CENT_PER_CKB,
        feeRatePpm: -1n,
      }),
    ).toEqual({ refuse: "FEE_RATE_INVALID" });
  });

  it("refuses a non-integer price with PRICE_NOT_INTEGER", () => {
    expect(
      quoteUse({
        priceUsdMicros: 2.5 as unknown as bigint,
        ckbRateMicroUsdCentsPerCkb: ONE_CENT_PER_CKB,
        feeRatePpm: TEN_PERCENT_PPM,
      }),
    ).toEqual({ refuse: "PRICE_NOT_INTEGER" });
  });

  it("lists every refusal code it can return", () => {
    expect(PRICE_CONVERSION_REFUSAL_CODES).toEqual([
      "PRICE_NOT_INTEGER",
      "PRICE_NEGATIVE",
      "RATE_MISSING",
      "RATE_NOT_POSITIVE",
      "FEE_RATE_INVALID",
      "AMOUNT_NEGATIVE",
    ]);
  });

  describe("with the invoice check", () => {
    const payeePublicKey = `02${"ab".repeat(32)}`;
    const nowMs = 1_000_000;
    const invoiceFor = (amountShannons: bigint): DecodedInvoice => ({
      currency: "Fibt",
      amountShannons,
      payeePublicKey,
      udtScript: undefined,
      createdAtMs: nowMs,
      expirySec: 600,
    });

    it("accepts an invoice for the price and refuses one for the total", () => {
      const quote = quoteUse({
        priceUsdMicros: 100n * USD_MICROS_PER_CENT,
        ckbRateMicroUsdCentsPerCkb: ONE_CENT_PER_CKB,
        feeRatePpm: TEN_PERCENT_PPM,
      });
      if (!("ok" in quote)) throw new Error("expected ok");
      const invoiceQuote = {
        amountShannons: quote.ok.priceShannons,
        payeePublicKey,
        currency: "Fibt",
      } as const;

      const atPrice = checkInvoice({
        invoice: invoiceFor(quote.ok.priceShannons),
        quote: invoiceQuote,
        nowMs,
      });
      expect("ok" in atPrice).toBe(true);
      const atTotal = checkInvoice({
        invoice: invoiceFor(quote.ok.totalShannons),
        quote: invoiceQuote,
        nowMs,
      });
      expect(atTotal).toEqual({ refuse: "INVOICE_AMOUNT_MISMATCH" });
    });
  });
});
