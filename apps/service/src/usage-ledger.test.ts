import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createUsageLedger,
  hashDevice,
  nextUtcMidnightMs,
  type LedgerLimits,
  type UsageLedger,
} from "#src/usage-ledger.ts";

const DAY_START_MS = Date.UTC(2026, 11, 7);
const NOON_MS = DAY_START_MS + 12 * 3_600_000;
const MODEL = "test-model";

const limits = (override: Partial<LedgerLimits> = {}): LedgerLimits => ({
  freeTriesPerDevicePerDay: 5,
  freeTryDailyCap: 100,
  freeTryModel: MODEL,
  modelDailyCaps: new Map(),
  defaultModelDailyCap: 100,
  globalDailyCap: 100,
  maxDevicesPerDay: 100,
  ...override,
});

const ledgerOf = (override: Partial<LedgerLimits> = {}): UsageLedger =>
  createUsageLedger({ limits: limits(override) });

describe("free tries", () => {
  it("serves the fifth try of a device and refuses the sixth until the next UTC midnight", () => {
    const ledger = ledgerOf();
    for (let i = 0; i < 5; i += 1) {
      expect(ledger.takeFreeTry("device-a", MODEL, NOON_MS)).toHaveProperty("ok");
    }
    expect(ledger.takeFreeTry("device-a", MODEL, NOON_MS)).toEqual({
      refuse: "FREE_TRIES_EXHAUSTED",
      resumesAtMs: DAY_START_MS + 86_400_000,
    });
  });

  it("gives five tries again after UTC midnight, to the millisecond", () => {
    const ledger = ledgerOf({ freeTriesPerDevicePerDay: 1 });
    const lastMs = DAY_START_MS + 86_400_000 - 1;
    expect(ledger.takeFreeTry("device-a", MODEL, lastMs)).toHaveProperty("ok");
    expect(ledger.takeFreeTry("device-a", MODEL, lastMs)).toHaveProperty("refuse");
    expect(ledger.takeFreeTry("device-a", MODEL, lastMs + 1)).toHaveProperty("ok");
    expect(nextUtcMidnightMs(lastMs)).toBe(lastMs + 1);
  });

  it("counts devices separately", () => {
    const ledger = ledgerOf({ freeTriesPerDevicePerDay: 1 });
    expect(ledger.takeFreeTry("device-a", MODEL, NOON_MS)).toHaveProperty("ok");
    expect(ledger.takeFreeTry("device-b", MODEL, NOON_MS)).toHaveProperty("ok");
  });

  it("refuses another model than the free one and counts nothing", () => {
    const ledger = ledgerOf();
    expect(ledger.takeFreeTry("device-a", "other", NOON_MS)).toMatchObject({
      refuse: "FREE_TRY_MODEL_ONLY",
    });
    expect(ledger.snapshot(NOON_MS, 1).days[0]?.freeUses).toBe(0);
  });

  it("refuses a new device once the free pool of the day is used", () => {
    const ledger = ledgerOf({ freeTryDailyCap: 2 });
    ledger.takeFreeTry("device-a", MODEL, NOON_MS);
    ledger.takeFreeTry("device-b", MODEL, NOON_MS);
    expect(ledger.takeFreeTry("device-c", MODEL, NOON_MS)).toMatchObject({
      refuse: "FREE_TRY_POOL_EXHAUSTED",
    });
  });

  it("refuses a new device when too many devices are tracked", () => {
    const ledger = ledgerOf({ maxDevicesPerDay: 1 });
    ledger.takeFreeTry("device-a", MODEL, NOON_MS);
    expect(ledger.takeFreeTry("device-b", MODEL, NOON_MS)).toMatchObject({
      refuse: "FREE_TRY_POOL_EXHAUSTED",
    });
    expect(ledger.takeFreeTry("device-a", MODEL, NOON_MS)).toHaveProperty("ok");
  });

  it("lets exactly the allowed number of tries through when many arrive in one tick", () => {
    const ledger = ledgerOf({ freeTriesPerDevicePerDay: 4 });
    const results = Array.from({ length: 10 }, () =>
      ledger.takeFreeTry("device-a", MODEL, NOON_MS),
    );
    expect(results.filter((result) => "ok" in result)).toHaveLength(4);
  });

  it("counts a free try against the model cap", () => {
    const ledger = ledgerOf({ defaultModelDailyCap: 1 });
    ledger.takeFreeTry("device-a", MODEL, NOON_MS);
    expect(ledger.takeFreeTry("device-b", MODEL, NOON_MS)).toMatchObject({
      refuse: "MODEL_CAP_REACHED",
    });
  });

  it("gives a try back on refund", () => {
    const ledger = ledgerOf({ freeTriesPerDevicePerDay: 1 });
    ledger.takeFreeTry("device-a", MODEL, NOON_MS);
    ledger.refundFreeTry("device-a", MODEL, NOON_MS);
    expect(ledger.takeFreeTry("device-a", MODEL, NOON_MS)).toHaveProperty("ok");
  });

  it("answers SERVICE_BUSY and counts nothing when the state cannot be saved", () => {
    const failures: unknown[] = [];
    const ledger = createUsageLedger({
      limits: limits(),
      persist: () => {
        throw new Error("disk full");
      },
      onPersistError: (error) => failures.push(error),
    });
    expect(ledger.takeFreeTry("device-a", MODEL, NOON_MS)).toEqual({ wait: "SERVICE_BUSY" });
    expect(ledger.snapshot(NOON_MS, 1).days[0]?.freeUses).toBe(0);
    expect(failures).toHaveLength(1);
  });

  it("separates the label from the id and the key in the hash", () => {
    const key = new Uint8Array(32).fill(7);
    const direct = createHmac("sha256", key).update("free-try-device-v1\0abc").digest("hex");
    expect(hashDevice(key, "abc")).toBe(direct.slice(0, 32));
    expect(hashDevice(key, "abc")).not.toBe(hashDevice(key, "abd"));
    expect(hashDevice(new Uint8Array(32).fill(8), "abc")).not.toBe(hashDevice(key, "abc"));
  });

  it("never stores or reports the device id", () => {
    const key = new Uint8Array(32).fill(7);
    const hash = hashDevice(key, "abcdefghijklmnopqrstuv");
    expect(hash).toMatch(/^[0-9a-f]{32}$/);
    expect(hash).not.toContain("abcdefghij");
    const ledger = ledgerOf();
    ledger.takeFreeTry(hash, MODEL, NOON_MS);
    expect(JSON.stringify(ledger.snapshot(NOON_MS, 7))).not.toContain(hash);
  });
});

describe("reservations", () => {
  const reserve = (ledger: UsageLedger, id: string, model = MODEL, expiresAtMs = NOON_MS + 1000) =>
    ledger.reserve(model, id, expiresAtMs, NOON_MS);

  it("refuses the second reservation at the last model unit", () => {
    const ledger = ledgerOf({ defaultModelDailyCap: 1 });
    expect(reserve(ledger, "a")).toEqual({ ok: true });
    expect(reserve(ledger, "b")).toEqual({
      refuse: "MODEL_CAP_REACHED",
      resumesAtMs: DAY_START_MS + 86_400_000,
    });
  });

  it("checks the model cap before the global cap", () => {
    const ledger = ledgerOf({ defaultModelDailyCap: 1, globalDailyCap: 1 });
    reserve(ledger, "a");
    expect(reserve(ledger, "b")).toMatchObject({ refuse: "MODEL_CAP_REACHED" });
  });

  it("refuses at the global cap across models", () => {
    const ledger = ledgerOf({ globalDailyCap: 1 });
    reserve(ledger, "a", "one");
    expect(reserve(ledger, "b", "two")).toMatchObject({ refuse: "DAILY_CAP_REACHED" });
  });

  it("uses a per-model cap over the default, and 0 refuses everything", () => {
    const ledger = ledgerOf({ modelDailyCaps: new Map([["small", 0]]) });
    expect(reserve(ledger, "a", "small")).toMatchObject({ refuse: "MODEL_CAP_REACHED" });
    expect(reserve(ledger, "b", "big")).toEqual({ ok: true });
  });

  it("is idempotent for the same token id", () => {
    const ledger = ledgerOf({ defaultModelDailyCap: 1 });
    reserve(ledger, "a");
    expect(reserve(ledger, "a")).toEqual({ ok: true });
  });

  it("frees the unit when the reservation lapses or is released", () => {
    const ledger = ledgerOf({ defaultModelDailyCap: 1 });
    reserve(ledger, "a");
    expect(ledger.reserve(MODEL, "b", NOON_MS + 5000, NOON_MS + 1000)).toEqual({ ok: true });
    ledger.release("b");
    expect(ledger.reserve(MODEL, "c", NOON_MS + 5000, NOON_MS + 1001)).toEqual({ ok: true });
  });

  it("counts a commit even past the cap, and for an unknown reservation", () => {
    const ledger = ledgerOf({ defaultModelDailyCap: 1 });
    reserve(ledger, "a");
    ledger.commit("a", MODEL, NOON_MS);
    ledger.commit("never-reserved", MODEL, NOON_MS);
    expect(ledger.snapshot(NOON_MS, 1).days[0]?.paidUses).toBe(2);
  });
});

describe("snapshot", () => {
  it("reports paid and free uses per model per day and the cap standing", () => {
    const ledger = ledgerOf({ defaultModelDailyCap: 10 });
    ledger.commit("a", MODEL, NOON_MS);
    ledger.takeFreeTry("device-a", MODEL, NOON_MS);
    const snapshot = ledger.snapshot(NOON_MS, 2);
    expect(snapshot.days.map((day) => day.day)).toEqual(["2026-12-07", "2026-12-06"]);
    expect(snapshot.days[0]?.models[MODEL]).toEqual({ paidUses: 1, freeUses: 1 });
    expect(snapshot.caps.models[MODEL]).toEqual({ cap: 10, used: 2, remaining: 8 });
  });
});
