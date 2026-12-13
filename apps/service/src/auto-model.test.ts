import { describe, expect, it } from "vitest";
import { AUTO_MODEL, createAutoModel, isStrongPrompt, withAutoQuote } from "#src/auto-model.ts";
import type { QuoteEntry } from "#src/quote.ts";

const entry = (priceUsdMicros: bigint): QuoteEntry => ({ priceUsdMicros, outputCapTokens: 1024 });
const PRICES = new Map<string, QuoteEntry>([
  ["claude-haiku-5.5", entry(1200n)],
  ["deepseek-v4.1-flash", entry(1000n)],
  ["deepseek-v4-pro", entry(5300n)],
  ["gpt-5.4-mini", entry(9300n)],
  ["claude-opus-5.5", entry(44_600n)],
]);

describe("auto model", () => {
  it("sends a light prompt to the cheapest light model, or to the preferred one when it fits", () => {
    const auto = createAutoModel(PRICES);
    expect(auto.resolve("Hi, what's a good name for a cat?")).toBe("deepseek-v4.1-flash");
    expect(auto.resolve("Hi", "claude-haiku-5.5")).toBe("claude-haiku-5.5");
  });

  it("sends code, maths or a long prompt to the cheapest strong model", () => {
    const auto = createAutoModel(PRICES);
    expect(isStrongPrompt("Debug this function please")).toBe(true);
    expect(isStrongPrompt("x".repeat(1300))).toBe(true);
    expect(auto.resolve("Prove that 2 is prime", "claude-haiku-5.5")).toBe("deepseek-v4-pro");
  });

  it("falls back to any offered tier model, and to nothing when none is offered", () => {
    const lightOnly = createAutoModel(new Map([["claude-haiku-5.5", entry(1200n)]]));
    expect(lightOnly.resolve("refactor this code")).toBe("claude-haiku-5.5");
    expect(createAutoModel(new Map()).resolve("hi")).toBeUndefined();
  });

  it("lists auto at the dearest model it may pick, never above it, and leaves others as they are", () => {
    const view = withAutoQuote(PRICES, createAutoModel(PRICES));
    expect(view.get(AUTO_MODEL)).toEqual(entry(9300n));
    expect([...view.keys()]).toEqual([AUTO_MODEL, ...PRICES.keys()]);
    expect(view.get("claude-opus-5.5")).toEqual(entry(44_600n));
    expect(withAutoQuote(new Map(), createAutoModel(new Map())).has(AUTO_MODEL)).toBe(false);
  });
});
