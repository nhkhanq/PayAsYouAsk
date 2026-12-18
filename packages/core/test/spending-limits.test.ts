import { describe, expect, it } from "vitest";
import {
  checkSpendingLimits,
  hasSpendingLimit,
  NO_SPENDING_LIMITS,
  spentTodayShannons,
  type Spend,
  type SpendingLimits,
} from "#src/spending-limits.ts";

const NOW_MS = new Date(2026, 11, 12, 15, 0).getTime();
const TODAY_MS = new Date(2026, 11, 12, 0, 1).getTime();
const YESTERDAY_MS = new Date(2026, 11, 11, 23, 59).getTime();

const spend = (model: string, totalShannons: bigint, atMs: number, isConfirmed = true): Spend => ({
  id: `${model}-${atMs.toString()}-${totalShannons.toString()}`,
  model,
  totalShannons,
  atMs,
  isConfirmed,
});

const check = (limits: SpendingLimits, spends: readonly Spend[], model = "fast-chat") =>
  checkSpendingLimits({ limits, spends, model, nextShannons: 100n, nowMs: NOW_MS });

describe("checkSpendingLimits", () => {
  it("pays anything when no limit is set", () => {
    expect(hasSpendingLimit(NO_SPENDING_LIMITS)).toBe(false);
    expect(check(NO_SPENDING_LIMITS, [spend("fast-chat", 10n ** 18n, TODAY_MS)])).toEqual({
      ok: true,
    });
  });

  it("refuses a use that would take today's total above the daily limit", () => {
    const limits = { dailyShannons: 1000n, perModelShannons: new Map() };
    expect(check(limits, [spend("other", 900n, TODAY_MS)])).toEqual({ ok: true });
    expect(check(limits, [spend("other", 901n, TODAY_MS)])).toEqual({
      refuse: "DAILY_LIMIT_REACHED",
    });
  });

  it("starts a new day at local midnight: yesterday's spending no longer counts", () => {
    const limits = { dailyShannons: 1000n, perModelShannons: new Map() };
    expect(check(limits, [spend("fast-chat", 950n, YESTERDAY_MS)])).toEqual({ ok: true });
    expect(
      spentTodayShannons([spend("a", 5n, YESTERDAY_MS), spend("a", 7n, TODAY_MS)], NOW_MS),
    ).toBe(7n);
  });

  it("counts only the named model against its own limit", () => {
    const limits = { perModelShannons: new Map([["fast-chat", 500n]]) };
    const spends = [spend("other", 10_000n, TODAY_MS), spend("fast-chat", 400n, TODAY_MS)];
    expect(check(limits, spends, "other")).toEqual({ ok: true });
    expect(check(limits, spends)).toEqual({ ok: true });
    expect(check(limits, [...spends, spend("fast-chat", 1n, TODAY_MS)])).toEqual({
      refuse: "MODEL_LIMIT_REACHED",
    });
  });

  it("counts an unconfirmed payment as spent", () => {
    const limits = { dailyShannons: 1000n, perModelShannons: new Map() };
    expect(check(limits, [spend("fast-chat", 901n, TODAY_MS, false)])).toEqual({
      refuse: "DAILY_LIMIT_REACHED",
    });
  });

  it("reports the daily limit first when both are reached", () => {
    const limits = { dailyShannons: 0n, perModelShannons: new Map([["fast-chat", 0n]]) };
    expect(check(limits, [])).toEqual({ refuse: "DAILY_LIMIT_REACHED" });
  });
});
