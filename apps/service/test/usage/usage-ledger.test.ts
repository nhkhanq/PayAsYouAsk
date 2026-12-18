import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createUsageLedger,
  hashDevice,
  nextUtcMidnightMs,
  type LedgerLimits,
  type UsageLedger,
} from "#src/usage/usage-ledger.ts";

const DAY_START_MS = Date.UTC(2026, 11, 7);
const NOON_MS = DAY_START_MS + 12 * 3_600_000;
const MODEL = "test-model";

const limits = (override: Partial<LedgerLimits> = {}): LedgerLimits => ({
  freeTriesPerDevicePerDay: 5,
  freeTriesPerClientPerDay: 1000,
  freeTryDailyCap: 100,
  freeTryModel: MODEL,
  modelDailyCaps: new Map(),
  defaultModelDailyCap: 100,
  globalDailyCap: 100,
  maxDevicesPerDay: 100,
  unpaidChallengesPerClient: 100,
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

  it("limits one client's free tries whatever device ids it sends, until UTC midnight", () => {
    const ledger = ledgerOf({ freeTriesPerClientPerDay: 2 });
    expect(ledger.takeFreeTry("device-a", MODEL, NOON_MS, "client-a")).toHaveProperty("ok");
    expect(ledger.takeFreeTry("device-b", MODEL, NOON_MS, "client-a")).toHaveProperty("ok");
    expect(ledger.takeFreeTry("device-c", MODEL, NOON_MS, "client-a")).toMatchObject({
      refuse: "FREE_TRY_POOL_EXHAUSTED",
    });
    expect(ledger.takeFreeTry("device-c", MODEL, NOON_MS, "client-b")).toHaveProperty("ok");
    ledger.refundFreeTry("device-b", MODEL, NOON_MS, "client-a");
    expect(ledger.takeFreeTry("device-d", MODEL, NOON_MS, "client-a")).toHaveProperty("ok");
    const tomorrowMs = NOON_MS + 86_400_000;
    expect(ledger.takeFreeTry("device-e", MODEL, tomorrowMs, "client-a")).toHaveProperty("ok");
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

  it("answers SERVICE_BUSY and counts nothing while the counts cannot be saved", () => {
    const persistence = { isBroken: true, requests: 0 };
    const ledger = createUsageLedger({
      limits: limits(),
      persistence: {
        request: () => {
          persistence.requests += 1;
        },
        isFailing: () => persistence.isBroken,
      },
    });
    expect(ledger.takeFreeTry("device-a", MODEL, NOON_MS)).toEqual({ wait: "SERVICE_BUSY" });
    expect(ledger.snapshot(NOON_MS, 1).days[0]?.freeUses).toBe(0);
    // A paid use was already served: it is counted and saved even while writes fail.
    ledger.commit("paid", MODEL, NOON_MS);
    expect(ledger.snapshot(NOON_MS, 1).days[0]?.paidUses).toBe(1);
    expect(persistence.requests).toBe(1);
    persistence.isBroken = false;
    expect(ledger.takeFreeTry("device-a", MODEL, NOON_MS)).toHaveProperty("ok");
    expect(persistence.requests).toBe(2);
  });

  it("still tells a device with no tries left that they are used up while writes fail", () => {
    const persistence = { isBroken: false };
    const ledger = createUsageLedger({
      limits: limits({ freeTriesPerDevicePerDay: 1 }),
      persistence: { request: () => undefined, isFailing: () => persistence.isBroken },
    });
    expect(ledger.takeFreeTry("device-a", MODEL, NOON_MS)).toHaveProperty("ok");
    persistence.isBroken = true;
    expect(ledger.takeFreeTry("device-a", MODEL, NOON_MS)).toMatchObject({
      refuse: "FREE_TRIES_EXHAUSTED",
    });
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

  it("limits the unpaid units one client holds, before any cap, and resumes at its first lapse", () => {
    const ledger = ledgerOf({ unpaidChallengesPerClient: 2 });
    expect(ledger.reserve(MODEL, "a", NOON_MS + 3000, NOON_MS, "198.51.100.1")).toEqual({
      ok: true,
    });
    expect(ledger.reserve(MODEL, "b", NOON_MS + 2000, NOON_MS, "198.51.100.1")).toEqual({
      ok: true,
    });
    expect(ledger.reserve(MODEL, "c", NOON_MS + 4000, NOON_MS, "198.51.100.1")).toEqual({
      refuse: "TOO_MANY_UNPAID",
      resumesAtMs: NOON_MS + 2000,
    });
    // Another client, and a call without an address, are not affected.
    expect(ledger.reserve(MODEL, "d", NOON_MS + 4000, NOON_MS, "198.51.100.2")).toEqual({
      ok: true,
    });
    expect(ledger.reserve(MODEL, "e", NOON_MS + 4000, NOON_MS)).toEqual({ ok: true });
    // A paid unit no longer counts against the client.
    ledger.commit("a", MODEL, NOON_MS);
    expect(ledger.reserve(MODEL, "f", NOON_MS + 4000, NOON_MS, "198.51.100.1")).toEqual({
      ok: true,
    });
  });

  it("does not count a reservation made before UTC midnight against the new day", () => {
    const ledger = ledgerOf({ globalDailyCap: 1 });
    const beforeMidnight = DAY_START_MS + 86_400_000 - 60_000;
    const afterMidnight = DAY_START_MS + 86_400_000;
    expect(ledger.reserve(MODEL, "late", afterMidnight + 600_000, beforeMidnight)).toEqual({
      ok: true,
    });
    expect(ledger.reserve(MODEL, "next", afterMidnight + 600_000, afterMidnight)).toEqual({
      ok: true,
    });
  });

  it("extends a held unit, and takes a lapsed one again only if the cap allows", () => {
    const ledger = ledgerOf({ defaultModelDailyCap: 1 });
    reserve(ledger, "a");
    ledger.extend(MODEL, "a", NOON_MS + 9000, NOON_MS);
    expect(ledger.reserve(MODEL, "b", NOON_MS + 9000, NOON_MS + 5000)).toMatchObject({
      refuse: "MODEL_CAP_REACHED",
    });
    // Never shortens.
    ledger.extend(MODEL, "a", NOON_MS + 10, NOON_MS);
    expect(ledger.reserve(MODEL, "b", NOON_MS + 9000, NOON_MS + 5000)).toMatchObject({
      refuse: "MODEL_CAP_REACHED",
    });
    // Lapsed and the cap taken by another: refused, so the late invoice is never handed out.
    expect(ledger.reserve(MODEL, "c", NOON_MS + 20_000, NOON_MS + 9000)).toEqual({ ok: true });
    expect(ledger.extend(MODEL, "a", NOON_MS + 30_000, NOON_MS + 9500)).toMatchObject({
      refuse: "MODEL_CAP_REACHED",
    });
    // Lapsed with room left: taken again.
    ledger.release("c");
    expect(ledger.extend(MODEL, "a", NOON_MS + 30_000, NOON_MS + 9500)).toEqual({ ok: true });
    expect(ledger.snapshot(NOON_MS + 9500, 1).caps.models[MODEL]?.reserved).toBe(1);
  });

  it("holds a paid unit at least until the time given", () => {
    const ledger = ledgerOf({ defaultModelDailyCap: 1 });
    reserve(ledger, "a");
    ledger.markPaid("a", NOON_MS + 60_000);
    expect(ledger.reserve(MODEL, "b", NOON_MS + 90_000, NOON_MS + 30_000)).toMatchObject({
      refuse: "MODEL_CAP_REACHED",
    });
  });

  it("stops counting a paid unit against its client, but still against the cap", () => {
    const ledger = ledgerOf({ unpaidChallengesPerClient: 1, defaultModelDailyCap: 5 });
    expect(ledger.reserve(MODEL, "a", NOON_MS + 9000, NOON_MS, "c")).toEqual({ ok: true });
    expect(ledger.reserve(MODEL, "b", NOON_MS + 9000, NOON_MS, "c")).toMatchObject({
      refuse: "TOO_MANY_UNPAID",
    });
    ledger.markPaid("a");
    expect(ledger.reserve(MODEL, "b", NOON_MS + 9000, NOON_MS, "c")).toEqual({ ok: true });
    expect(ledger.snapshot(NOON_MS, 1).caps.models[MODEL]?.reserved).toBe(2);
  });

  it("counts a paid use on the day its unit was reserved", () => {
    const ledger = ledgerOf();
    const beforeMidnight = DAY_START_MS + 86_400_000 - 60_000;
    const afterMidnight = DAY_START_MS + 86_400_000;
    ledger.reserve(MODEL, "late", afterMidnight + 600_000, beforeMidnight);
    ledger.commit("late", MODEL, afterMidnight + 5000);
    ledger.commit("unreserved", MODEL, afterMidnight + 5000);
    const [today, yesterday] = ledger.snapshot(afterMidnight + 5000, 2).days;
    expect(yesterday?.paidUses).toBe(1);
    expect(today?.paidUses).toBe(1);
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
    expect(snapshot.caps.models[MODEL]).toEqual({ cap: 10, used: 2, reserved: 0, remaining: 8 });
  });

  it("shows live reservations as reserved and takes them off what remains", () => {
    const ledger = ledgerOf({ defaultModelDailyCap: 10, globalDailyCap: 20 });
    ledger.commit("a", MODEL, NOON_MS);
    ledger.reserve(MODEL, "b", NOON_MS + 1000, NOON_MS);
    ledger.reserve("other", "c", NOON_MS + 1000, NOON_MS);
    const { caps } = ledger.snapshot(NOON_MS, 1);
    expect(caps.models[MODEL]).toEqual({ cap: 10, used: 1, reserved: 1, remaining: 8 });
    expect(caps.models.other).toEqual({ cap: 10, used: 0, reserved: 1, remaining: 9 });
    expect(caps.global).toEqual({ cap: 20, used: 1, reserved: 2, remaining: 17 });
    // A lapsed reservation is no longer reserved.
    expect(ledger.snapshot(NOON_MS + 1000, 1).caps.global.reserved).toBe(0);
  });
});

describe("a pause, such as low provider credit", () => {
  const RESUMES_MS = NOON_MS + 300_000;

  it("refuses new reservations and free tries without using a try; a held unit goes on", () => {
    const pause = { isOn: false };
    const ledger = createUsageLedger({
      limits: limits({ freeTriesPerDevicePerDay: 1 }),
      pausedUntil: () => (pause.isOn ? RESUMES_MS : undefined),
    });
    expect(ledger.reserve(MODEL, "held", NOON_MS + 1000, NOON_MS)).toEqual({ ok: true });
    pause.isOn = true;
    const paused = { refuse: "SERVICE_PAUSED", resumesAtMs: RESUMES_MS };
    expect(ledger.reserve(MODEL, "new", NOON_MS + 1000, NOON_MS)).toEqual(paused);
    expect(ledger.extend(MODEL, "held", NOON_MS + 2000, NOON_MS)).toEqual({ ok: true });
    expect(ledger.takeFreeTry("device-a", MODEL, NOON_MS)).toEqual(paused);
    pause.isOn = false;
    expect(ledger.takeFreeTry("device-a", MODEL, NOON_MS)).toHaveProperty("ok");
  });
});
