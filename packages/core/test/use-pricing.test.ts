import { describe, expect, it } from "vitest";
import {
  APP_PROMPT_MAX_BYTES,
  formatUsdMicrosAsCents,
  INPUT_CAP_TOKENS,
  inputCapTokensFor,
  isPromptWithinCap,
  priceFromCost,
  PROMPT_MAX_BYTES,
  promptByteLength,
  tokenCostUsdMicros,
} from "#src/use-pricing.ts";

describe("prompt cap", () => {
  it("counts UTF-8 bytes, not characters", () => {
    expect(promptByteLength("abc")).toBe(3);
    expect(promptByteLength("ệ")).toBe(3);
    expect(promptByteLength("é")).toBe(2);
    expect(promptByteLength("😀")).toBe(4);
    expect(promptByteLength("\uD800")).toBe(3);
  });

  it("accepts a prompt at the cap and refuses one byte more", () => {
    expect(isPromptWithinCap("a".repeat(PROMPT_MAX_BYTES))).toBe(true);
    expect(isPromptWithinCap("a".repeat(PROMPT_MAX_BYTES + 1))).toBe(false);
    expect(isPromptWithinCap("ệ".repeat(Math.floor(PROMPT_MAX_BYTES / 3) + 1))).toBe(false);
  });

  it("prices input above the most tokens a capped prompt can hold", () => {
    expect(INPUT_CAP_TOKENS).toBeGreaterThan(PROMPT_MAX_BYTES);
    expect(inputCapTokensFor(PROMPT_MAX_BYTES)).toBe(INPUT_CAP_TOKENS);
    expect(inputCapTokensFor(APP_PROMPT_MAX_BYTES)).toBeGreaterThan(APP_PROMPT_MAX_BYTES);
  });

  it("checks an app prompt against the larger cap it is sold at", () => {
    expect(APP_PROMPT_MAX_BYTES).toBeGreaterThan(PROMPT_MAX_BYTES);
    expect(isPromptWithinCap("a".repeat(PROMPT_MAX_BYTES + 1), APP_PROMPT_MAX_BYTES)).toBe(true);
    expect(isPromptWithinCap("a".repeat(APP_PROMPT_MAX_BYTES), APP_PROMPT_MAX_BYTES)).toBe(true);
    expect(isPromptWithinCap("a".repeat(APP_PROMPT_MAX_BYTES + 1), APP_PROMPT_MAX_BYTES)).toBe(
      false,
    );
  });
});

describe("tokenCostUsdMicros", () => {
  it("rounds a fractional cost up", () => {
    expect(tokenCostUsdMicros({ tokens: 1024, usdMicrosPerMillionTokens: 500_000n })).toBe(512n);
    expect(tokenCostUsdMicros({ tokens: 1, usdMicrosPerMillionTokens: 100_000n })).toBe(1n);
    expect(tokenCostUsdMicros({ tokens: 0, usdMicrosPerMillionTokens: 100_000n })).toBe(0n);
  });

  it("refuses negative input", () => {
    expect(() => tokenCostUsdMicros({ tokens: -1, usdMicrosPerMillionTokens: 1n })).toThrow(
      RangeError,
    );
  });
});

describe("priceFromCost", () => {
  it("adds the markup and rounds up to a hundredth of a cent", () => {
    expect(priceFromCost({ costUsdMicros: 9_000n, markupPercent: 20 })).toBe(10_800n);
    expect(priceFromCost({ costUsdMicros: 928n, markupPercent: 20 })).toBe(1_200n);
    expect(priceFromCost({ costUsdMicros: 1n, markupPercent: 0 })).toBe(100n);
  });

  it("is never below the cost plus the markup", () => {
    for (let cost = 1n; cost < 5_000n; cost += 37n) {
      for (const markupPercent of [0, 5, 20, 33]) {
        const price = priceFromCost({ costUsdMicros: cost, markupPercent });
        expect(price * 100n).toBeGreaterThanOrEqual(cost * BigInt(100 + markupPercent));
        expect(price % 100n).toBe(0n);
      }
    }
  });

  it("refuses a cost of zero or a negative markup", () => {
    expect(() => priceFromCost({ costUsdMicros: 0n, markupPercent: 20 })).toThrow(RangeError);
    expect(() => priceFromCost({ costUsdMicros: 1n, markupPercent: -1 })).toThrow(RangeError);
  });
});

describe("formatUsdMicrosAsCents", () => {
  it("shows cents with at most two decimals", () => {
    expect(formatUsdMicrosAsCents(10_000n)).toBe("1");
    expect(formatUsdMicrosAsCents(1_200n)).toBe("0.12");
    expect(formatUsdMicrosAsCents(21_900n)).toBe("2.19");
    expect(formatUsdMicrosAsCents(10_500n)).toBe("1.05");
    expect(formatUsdMicrosAsCents(11_000n)).toBe("1.1");
    expect(formatUsdMicrosAsCents(0n)).toBe("0");
  });

  it("rounds up, so a shown price is never below the charge", () => {
    expect(formatUsdMicrosAsCents(1_101n)).toBe("0.12");
    expect(formatUsdMicrosAsCents(1n)).toBe("0.01");
  });

  it("rounds a balance down, so it is never shown above what can be spent", () => {
    expect(formatUsdMicrosAsCents(1_199n, "down")).toBe("0.11");
    expect(formatUsdMicrosAsCents(99n, "down")).toBe("0");
    expect(formatUsdMicrosAsCents(4_960_000n, "down")).toBe("496");
  });
});
