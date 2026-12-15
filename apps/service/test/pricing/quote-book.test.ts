import type { RateReading } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import { createQuoteBook, QuoteBookError } from "#src/pricing/quote-book.ts";
import type { QuoteTable } from "#src/pricing/quote.ts";

const NOW_MS = 1_800_000_000_000;
const MAX_AGE_MS = 120_000;
const PRICES: QuoteTable = new Map([
  ["test-model", { priceUsdMicros: 10_000n, outputCapTokens: 1024 }],
  ["test-image-model", { priceUsdMicros: 40_000n, outputCapTokens: 0 }],
  ["test-video", { priceUsdMicros: 240_000n, outputCapTokens: 0, videoSeconds: 4 }],
]);

function setup(initial: RateReading | undefined) {
  const state = { reading: initial, nowMs: NOW_MS };
  const book = createQuoteBook({
    prices: PRICES,
    rate: () => state.reading,
    feeRatePpm: 100_000n,
    now: () => state.nowMs,
    maxRateAgeMs: MAX_AGE_MS,
    validitySec: 60,
    isSimulated: true,
  });
  return { book, state };
}
const at = (rate: bigint, observedAtMs = NOW_MS): RateReading => ({
  ckbRateMicroUsdCentsPerCkb: rate,
  observedAtMs,
});

describe("createQuoteBook", () => {
  it("quotes 1 US cent at 1 US cent per CKB as 1 CKB with the fee on top", () => {
    const { book } = setup(at(1_000_000n));
    expect(book.quote("test-model")).toMatchObject({
      ok: {
        model: "test-model",
        outputCapTokens: 1024,
        priceUsdMicros: 10_000n,
        priceShannons: 100_000_000n,
        feeShannons: 10_000_000n,
        totalShannons: 110_000_000n,
        validUntilMs: NOW_MS + 60_000,
      },
    });
  });

  it("carries a video's length into its quote, and gives none to other models", () => {
    const { book } = setup(at(1_000_000n));
    expect(book.quote("test-video")).toMatchObject({
      ok: { model: "test-video", videoSeconds: 4 },
    });
    const chat = book.quote("test-model");
    expect("ok" in chat && "videoSeconds" in chat.ok).toBe(false);
  });

  it("quotes a given number of US cents with no routing fee, for a top-up", () => {
    const { book } = setup(at(1_000_000n));
    expect(book.quoteUsdCents(500n)).toMatchObject({
      ok: { priceUsdMicros: 5_000_000n, priceShannons: 50_000_000_000n, feeShannons: 0n },
    });
  });

  it("refuses a top-up quote with RATE_STALE or RATE_MISSING as for a model", () => {
    expect(setup(at(1_000_000n, NOW_MS - MAX_AGE_MS)).book.quoteUsdCents(500n)).toEqual({
      refuse: "RATE_STALE",
    });
    expect(setup(undefined).book.quoteUsdCents(500n)).toEqual({ refuse: "RATE_MISSING" });
    expect(setup(at(0n)).book.quoteUsdCents(500n)).toEqual({ refuse: "RATE_MISSING" });
  });

  it("changes every quote when the rate changes", () => {
    const { book, state } = setup(at(1_000_000n));
    const before = book.list();
    state.reading = at(2_000_000n);
    const after = book.list();
    if (!("ok" in before) || !("ok" in after)) throw new Error("expected quotes");
    expect(after.ok.map((quote) => quote.priceShannons)).toEqual(
      before.ok.map((quote) => quote.priceShannons / 2n),
    );
  });

  it("charges a price shown before a rise in the rate while that quote is valid", () => {
    const { book, state } = setup(at(1_000_000n));
    const shown = book.list();
    state.reading = at(900_000n, NOW_MS + 30_000);
    state.nowMs = NOW_MS + 50_000;
    const listed = book.list();
    const charged = book.quote("test-model");
    if (!("ok" in shown) || !("ok" in listed) || !("ok" in charged))
      throw new Error("expected quotes");
    expect(listed.ok[0]?.priceShannons).toBeGreaterThan(shown.ok[0]?.priceShannons ?? 0n);
    expect(charged.ok.priceShannons).toBe(shown.ok[0]?.priceShannons);
  });

  it("charges the new price once every quote shown before the rise has expired", () => {
    const { book, state } = setup(at(1_000_000n));
    book.list();
    state.reading = at(900_000n, NOW_MS + 30_000);
    state.nowMs = NOW_MS + 30_000;
    const listed = book.list();
    state.nowMs += 75_000;
    const charged = book.quote("test-model");
    if (!("ok" in listed) || !("ok" in charged)) throw new Error("expected quotes");
    expect(charged.ok.priceShannons).toBe(listed.ok[0]?.priceShannons);
  });

  it("charges the current price when the rate falls", () => {
    const { book, state } = setup(at(1_000_000n));
    book.list();
    state.reading = at(1_100_000n, NOW_MS + 10_000);
    state.nowMs = NOW_MS + 10_000;
    const listed = book.list();
    const charged = book.quote("test-model");
    if (!("ok" in listed) || !("ok" in charged)) throw new Error("expected quotes");
    expect(charged.ok.priceShannons).toBe(listed.ok[0]?.priceShannons);
  });

  it("lists a quote per model", () => {
    const { book } = setup(at(1_000_000n));
    const listed = book.list();
    expect("ok" in listed && listed.ok.map((quote) => quote.model)).toEqual([
      "test-model",
      "test-image-model",
      "test-video",
    ]);
  });

  it("refuses every model with RATE_STALE once the rate is old", () => {
    const { book, state } = setup(at(1_000_000n));
    state.nowMs = NOW_MS + MAX_AGE_MS;
    expect(book.quote("test-model")).toEqual({ refuse: "RATE_STALE" });
    expect(book.quote("test-image-model")).toEqual({ refuse: "RATE_STALE" });
    expect(book.list()).toEqual({ refuse: "RATE_STALE" });
  });

  it("refuses with RATE_MISSING when there is no usable rate", () => {
    expect(setup(undefined).book.quote("test-model")).toEqual({ refuse: "RATE_MISSING" });
    expect(setup(at(0n)).book.quote("test-model")).toEqual({ refuse: "RATE_MISSING" });
  });

  it("refuses an unknown model, and a prototype key, with MODEL_UNKNOWN", () => {
    const { book } = setup(at(1_000_000n));
    expect(book.quote("other-model")).toEqual({ refuse: "MODEL_UNKNOWN" });
    expect(book.quote("toString")).toEqual({ refuse: "MODEL_UNKNOWN" });
    expect(book.has("toString")).toBe(false);
    expect(book.has("test-model")).toBe(true);
  });

  it("refuses a fee rate outside 0 to 1,000,000 ppm at build with FEE_RATE_INVALID", () => {
    for (const feeRatePpm of [-1n, 1_000_001n]) {
      expect(() =>
        createQuoteBook({
          prices: PRICES,
          rate: () => undefined,
          feeRatePpm,
          now: () => NOW_MS,
          maxRateAgeMs: MAX_AGE_MS,
          validitySec: 60,
          isSimulated: true,
        }),
      ).toThrow(expect.objectContaining({ code: "FEE_RATE_INVALID" }) as Error);
    }
  });

  it("refuses a zero or negative price when it is built, with PRICE_NOT_POSITIVE", () => {
    for (const priceUsdMicros of [0n, -1n]) {
      const build = () =>
        createQuoteBook({
          prices: new Map([["m", { priceUsdMicros, outputCapTokens: 1 }]]),
          rate: () => undefined,
          feeRatePpm: 0n,
          now: () => NOW_MS,
          maxRateAgeMs: MAX_AGE_MS,
          validitySec: 60,
          isSimulated: true,
        });
      expect(build).toThrow(QuoteBookError);
      expect(build).toThrow(expect.objectContaining({ code: "PRICE_NOT_POSITIVE" }) as Error);
    }
  });
});
