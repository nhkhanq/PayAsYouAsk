import { describe, expect, it } from "vitest";
import { PLACEHOLDER_IMAGE_QUOTE_TABLE, PLACEHOLDER_QUOTE_TABLE } from "#src/pricing/quote.ts";

describe("the placeholder quote tables", () => {
  it("price the test model at 1 US cent with output capped at 1,024 tokens", () => {
    expect(PLACEHOLDER_QUOTE_TABLE.get("test-model")).toEqual({
      priceUsdMicros: 10_000n,
      outputCapTokens: 1024,
    });
  });

  it("price the test image model at 4 US cents and keep it out of the chat table", () => {
    expect(PLACEHOLDER_IMAGE_QUOTE_TABLE.get("test-image-model")).toEqual({
      priceUsdMicros: 40_000n,
      outputCapTokens: 0,
    });
    expect(PLACEHOLDER_QUOTE_TABLE.has("test-image-model")).toBe(false);
  });
});
