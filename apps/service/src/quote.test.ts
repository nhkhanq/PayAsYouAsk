import { describe, expect, it } from "vitest";
import {
  PLACEHOLDER_IMAGE_QUOTE_TABLE,
  PLACEHOLDER_QUOTE_TABLE,
  quoteRequest,
} from "#src/quote.ts";

describe("quoteRequest", () => {
  it("quotes the placeholder test model at 1 CKB with output capped at 1,024 tokens", () => {
    expect(quoteRequest(PLACEHOLDER_QUOTE_TABLE, "test-model")).toEqual({
      ok: { model: "test-model", priceShannons: 100_000_000n, outputCapTokens: 1024 },
    });
  });

  it("refuses a model missing from the table with MODEL_UNKNOWN", () => {
    expect(quoteRequest(PLACEHOLDER_QUOTE_TABLE, "other-model")).toEqual({
      refuse: "MODEL_UNKNOWN",
    });
    expect(quoteRequest(PLACEHOLDER_QUOTE_TABLE, "toString")).toEqual({ refuse: "MODEL_UNKNOWN" });
  });

  it("quotes the placeholder image model at 2 CKB", () => {
    expect(quoteRequest(PLACEHOLDER_IMAGE_QUOTE_TABLE, "test-image-model")).toEqual({
      ok: { model: "test-image-model", priceShannons: 200_000_000n, outputCapTokens: 0 },
    });
    expect(quoteRequest(PLACEHOLDER_IMAGE_QUOTE_TABLE, "test-model")).toEqual({
      refuse: "MODEL_UNKNOWN",
    });
  });
});
