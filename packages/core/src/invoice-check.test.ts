import { describe, expect, it } from "vitest";
import {
  checkInvoice,
  INVOICE_REFUSAL_CODES,
  type DecodedInvoice,
  type InvoiceQuote,
} from "#src/invoice-check.ts";

const PAYEE = "02e92cbef1c29a8c49eff0148a92e044a484f2d28ffd98aed72c630e441d4a1a25";
const CREATED_AT_MS = 1_775_750_997_362;
const EXPIRY_SEC = 3600;

const invoice: DecodedInvoice = {
  currency: "Fibt",
  amountShannons: 100_000_000n,
  payeePublicKey: PAYEE,
  udtScript: undefined,
  createdAtMs: CREATED_AT_MS,
  expirySec: EXPIRY_SEC,
};

const quote: InvoiceQuote = {
  amountShannons: 100_000_000n,
  payeePublicKey: PAYEE,
  currency: "Fibt",
};

const NOW_MS = CREATED_AT_MS + 1000;

describe("checkInvoice", () => {
  it("accepts an invoice that asks for exactly what was quoted", () => {
    expect(checkInvoice({ invoice, quote, nowMs: NOW_MS })).toEqual({ ok: invoice });
  });

  it("refuses an amount above the quote", () => {
    const above = { ...invoice, amountShannons: quote.amountShannons + 1n };
    expect(checkInvoice({ invoice: above, quote, nowMs: NOW_MS })).toEqual({
      refuse: "INVOICE_AMOUNT_MISMATCH",
    });
  });

  it("refuses an invoice with no amount", () => {
    const open = { ...invoice, amountShannons: undefined };
    expect(checkInvoice({ invoice: open, quote, nowMs: NOW_MS })).toEqual({
      refuse: "INVOICE_AMOUNT_MISMATCH",
    });
  });

  it("refuses an amount below the quote", () => {
    const below = { ...invoice, amountShannons: quote.amountShannons - 1n };
    expect(checkInvoice({ invoice: below, quote, nowMs: NOW_MS })).toEqual({
      refuse: "INVOICE_AMOUNT_MISMATCH",
    });
  });

  it("refuses an invoice payable to another node", () => {
    const other = { ...invoice, payeePublicKey: `03${PAYEE.slice(2)}` };
    expect(checkInvoice({ invoice: other, quote, nowMs: NOW_MS })).toEqual({
      refuse: "INVOICE_PAYEE_MISMATCH",
    });
  });

  it("refuses an invoice that names no payee", () => {
    const anonymous = { ...invoice, payeePublicKey: undefined };
    expect(checkInvoice({ invoice: anonymous, quote, nowMs: NOW_MS })).toEqual({
      refuse: "INVOICE_PAYEE_MISMATCH",
    });
  });

  it("accepts the same payee written with 0x and in upper case", () => {
    const prefixed = { ...invoice, payeePublicKey: `0x${PAYEE.toUpperCase()}` };
    expect(checkInvoice({ invoice: prefixed, quote, nowMs: NOW_MS })).toEqual({ ok: prefixed });
  });

  it("refuses an invoice at the instant it expires and accepts it one millisecond before", () => {
    const expiresAtMs = CREATED_AT_MS + EXPIRY_SEC * 1000;
    expect(checkInvoice({ invoice, quote, nowMs: expiresAtMs })).toEqual({
      refuse: "INVOICE_EXPIRED",
    });
    expect(checkInvoice({ invoice, quote, nowMs: expiresAtMs - 1 })).toEqual({ ok: invoice });
  });

  it("refuses an invoice whose expiry is not stated", () => {
    const noExpiry = { ...invoice, expirySec: undefined };
    expect(checkInvoice({ invoice: noExpiry, quote, nowMs: NOW_MS })).toEqual({
      refuse: "INVOICE_EXPIRED",
    });
  });

  it("refuses an invoice on another network", () => {
    const mainnet: DecodedInvoice = { ...invoice, currency: "Fibb" };
    expect(checkInvoice({ invoice: mainnet, quote, nowMs: NOW_MS })).toEqual({
      refuse: "INVOICE_CURRENCY_MISMATCH",
    });
  });

  it("refuses a token invoice even when its currency and amount match", () => {
    const udt = { ...invoice, udtScript: "0x5500000010000000300000003100000000" };
    expect(checkInvoice({ invoice: udt, quote, nowMs: NOW_MS })).toEqual({
      refuse: "INVOICE_CURRENCY_MISMATCH",
    });
  });

  it("reports the first failure in the order currency, amount, payee, expiry", () => {
    const allWrong: DecodedInvoice = {
      ...invoice,
      currency: "Fibd",
      amountShannons: 1n,
      payeePublicKey: undefined,
      expirySec: undefined,
    };
    expect(checkInvoice({ invoice: allWrong, quote, nowMs: NOW_MS })).toEqual({
      refuse: "INVOICE_CURRENCY_MISMATCH",
    });
    const fromAmount = { ...allWrong, currency: quote.currency };
    expect(checkInvoice({ invoice: fromAmount, quote, nowMs: NOW_MS })).toEqual({
      refuse: "INVOICE_AMOUNT_MISMATCH",
    });
    const fromPayee = { ...fromAmount, amountShannons: quote.amountShannons };
    expect(checkInvoice({ invoice: fromPayee, quote, nowMs: NOW_MS })).toEqual({
      refuse: "INVOICE_PAYEE_MISMATCH",
    });
  });

  it("throws a RangeError for arguments the caller got wrong", () => {
    expect(() =>
      checkInvoice({ invoice, quote: { ...quote, amountShannons: 0n }, nowMs: NOW_MS }),
    ).toThrow(RangeError);
    expect(() =>
      checkInvoice({ invoice, quote: { ...quote, amountShannons: -1n }, nowMs: NOW_MS }),
    ).toThrow(RangeError);
    expect(() => checkInvoice({ invoice, quote, nowMs: Number.NaN })).toThrow(RangeError);
    expect(() => checkInvoice({ invoice, quote, nowMs: 1.5 })).toThrow(RangeError);
  });

  it("refuses as expired, without throwing, an invoice whose times are out of range", () => {
    const outOfRange: readonly DecodedInvoice[] = [
      { ...invoice, createdAtMs: 2 ** 53 },
      { ...invoice, expirySec: 1.5 },
      { ...invoice, expirySec: 2 ** 53 },
      { ...invoice, expirySec: -1 },
      { ...invoice, expirySec: 9_007_199_254_741 },
      { ...invoice, createdAtMs: Number.MAX_SAFE_INTEGER, expirySec: 1 },
    ];
    for (const bad of outOfRange) {
      expect(checkInvoice({ invoice: bad, quote, nowMs: NOW_MS })).toEqual({
        refuse: "INVOICE_EXPIRED",
      });
    }
  });

  it("has exactly four refusal codes", () => {
    expect(INVOICE_REFUSAL_CODES).toEqual([
      "INVOICE_CURRENCY_MISMATCH",
      "INVOICE_AMOUNT_MISMATCH",
      "INVOICE_PAYEE_MISMATCH",
      "INVOICE_EXPIRED",
    ]);
  });
});
