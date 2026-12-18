import { describe, expect, it } from "vitest";
import type { QuoteView } from "#src/shared/api/quote-view.ts";
import { approxUsd } from "#src/shared/lib/approx-usd.ts";

const CKB = 100_000_000n;

// 1 CKB = $0.002.
function priced(over: { isSimulated?: boolean; priceShannons?: bigint } = {}): QuoteView {
  const quote = { priceUsdMicros: 2_000n, priceShannons: over.priceShannons ?? CKB };
  return {
    kind: "ready",
    isSimulated: over.isSimulated ?? false,
    quotes: [],
    model: "auto",
    quote,
  } as unknown as QuoteView;
}

describe("approxUsd", () => {
  it("uses the rate of the listed price and rounds down", () => {
    expect(approxUsd(2_060n * CKB + 45_902_106n, priced())).toBe("≈ $4.12");
    expect(approxUsd(1_000_000n * CKB, priced())).toBe("≈ $2,000.00");
  });

  it("does not show a few CKB as nothing", () => {
    expect(approxUsd(1n, priced())).toBe("< $0.01");
    expect(approxUsd(0n, priced())).toBe("$0.00");
  });

  it("says nothing without a real rate", () => {
    expect(approxUsd(CKB, priced({ isSimulated: true }))).toBeUndefined();
    expect(approxUsd(CKB, priced({ priceShannons: 0n }))).toBeUndefined();
    expect(approxUsd(CKB, { kind: "loading" })).toBeUndefined();
    expect(approxUsd(CKB, { kind: "unavailable" })).toBeUndefined();
  });
});
