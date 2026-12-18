import { describe, expect, it } from "vitest";
import { buildOperatorView } from "#src/http/operator-view.ts";
import { createUsageLedger, hashDevice, type LedgerLimits } from "#src/usage/usage-ledger.ts";

const NOON_MS = Date.UTC(2026, 11, 7, 12);
const DAY_MS = 86_400_000;
const limits: LedgerLimits = {
  freeTriesPerDevicePerDay: 5,
  freeTriesPerClientPerDay: 1000,
  freeTryDailyCap: 100,
  freeTryModel: "test-model",
  modelDailyCaps: new Map(),
  defaultModelDailyCap: 10,
  globalDailyCap: 50,
  maxDevicesPerDay: 100,
  unpaidChallengesPerClient: 100,
};

type View = {
  simulated?: boolean;
  note?: string;
  unit: string;
  today: string;
  resumesAt: string;
  caps: { global: unknown; models: Record<string, unknown> };
  days: { day: string; paidUses: number; freeUses: number; models: Record<string, unknown> }[];
};

function viewOf(isSimulated: boolean): { view: View; text: string } {
  const ledger = createUsageLedger({ limits });
  ledger.commit("t1", "test-model", NOON_MS);
  ledger.commit("t2", "other", NOON_MS);
  ledger.commit("t3", "test-model", NOON_MS - DAY_MS);
  const hash = hashDevice(new Uint8Array(32).fill(1), "device-id-0123456789abcd");
  ledger.takeFreeTry(hash, "test-model", NOON_MS);
  const view = buildOperatorView(ledger.snapshot(NOON_MS, 3), { simulated: isSimulated });
  return { view: view as View, text: JSON.stringify(view) + hash };
}

describe("buildOperatorView", () => {
  it("splits paid and free uses per model per day, newest day first, with day totals", () => {
    const { view } = viewOf(true);
    expect(view.unit).toBe("uses");
    expect(view.days.map((day) => day.day)).toEqual(["2026-12-07", "2026-12-06", "2026-12-05"]);
    expect(view.days[0]).toMatchObject({
      paidUses: 2,
      freeUses: 1,
      models: { "test-model": { paidUses: 1, freeUses: 1 }, other: { paidUses: 1, freeUses: 0 } },
    });
    expect(view.days[1]).toMatchObject({ paidUses: 1, freeUses: 0 });
    expect(view.days[2]).toMatchObject({ paidUses: 0, freeUses: 0, models: {} });
  });

  it("reports today's caps and the resume time", () => {
    const { view } = viewOf(true);
    expect(view.caps.global).toEqual({ cap: 50, used: 3, reserved: 0, remaining: 47 });
    expect(view.caps.models["test-model"]).toEqual({ cap: 10, used: 2, reserved: 0, remaining: 8 });
    expect(view.today).toBe("2026-12-07");
    expect(view.resumesAt).toBe("2026-12-08T00:00:00.000Z");
  });

  it("labels the view simulated only when asked", () => {
    expect(viewOf(true).view).toMatchObject({ simulated: true });
    expect(viewOf(true).view.note).toContain("Simulated");
    expect(viewOf(false).view.simulated).toBeUndefined();
    expect(viewOf(false).view.note).toBeUndefined();
  });

  it("shows an empty snapshot as zeros without models", () => {
    const empty = createUsageLedger({ limits }).snapshot(NOON_MS, 1);
    const view = buildOperatorView(empty, { simulated: false }) as View;
    expect(view.days).toEqual([{ day: "2026-12-07", paidUses: 0, freeUses: 0, models: {} }]);
    expect(view.caps.global).toEqual({ cap: 50, used: 0, reserved: 0, remaining: 50 });
  });

  it("carries no device hash or token", () => {
    const { text } = viewOf(true);
    const hash = text.slice(-32);
    expect(text.slice(0, -32)).not.toContain(hash);
    expect(text).not.toMatch(/token|device/i);
  });
});
