import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createUsageLedger, type LedgerLimits } from "#src/usage/usage-ledger.ts";
import { loadUsageState, saveUsageState, UsageStoreError } from "#src/usage/usage-store.ts";
import { createUsageWriter } from "#src/usage/usage-writer.ts";

const NOON_MS = Date.UTC(2026, 11, 7, 12);
const MODEL = "test-model";
const limits: LedgerLimits = {
  freeTriesPerDevicePerDay: 5,
  freeTriesPerClientPerDay: 1000,
  freeTryDailyCap: 100,
  freeTryModel: MODEL,
  modelDailyCaps: new Map(),
  defaultModelDailyCap: 100,
  globalDailyCap: 100,
  maxDevicesPerDay: 100,
  unpaidChallengesPerClient: 100,
};

const tempFile = (): string => join(mkdtempSync(join(tmpdir(), "usage-")), "data", "usage.json");

function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof UsageStoreError) return error.code;
    throw error;
  }
  throw new Error("expected a UsageStoreError");
}

describe("usage store", () => {
  it("keeps the counts and the exhausted device across a restart", async () => {
    const file = tempFile();
    const writer = createUsageWriter({
      read: () => before.exportState(),
      write: (state) => saveUsageState(file, state),
      delayMs: 1000,
      onError: (error) => {
        throw error;
      },
    });
    const before = createUsageLedger({ limits, persistence: writer });
    for (let i = 0; i < 3; i += 1) before.commit(`t${String(i)}`, MODEL, NOON_MS);
    for (let i = 0; i < 5; i += 1) before.takeFreeTry("device-a", MODEL, NOON_MS);
    // As at shutdown: every change not yet saved is written.
    await writer.flush();
    const after = createUsageLedger({ limits, state: loadUsageState(file) });
    expect(after.snapshot(NOON_MS, 1).days[0]).toMatchObject({ paidUses: 3, freeUses: 5 });
    expect(after.takeFreeTry("device-a", MODEL, NOON_MS)).toMatchObject({
      refuse: "FREE_TRIES_EXHAUSTED",
    });
  });

  it("starts empty when the file is missing", () => {
    expect(loadUsageState(tempFile()).days).toEqual({});
  });

  it("refuses to start on bad JSON or a wrong shape and leaves the file alone", () => {
    const file = tempFile();
    mkdirSync(join(file, ".."), { recursive: true });
    for (const content of [
      "{not json",
      '{"days":[]}',
      '{"days":{"x":{}},"devices":{"day":"","counts":{}}}',
    ]) {
      writeFileSync(file, content);
      expect(codeOf(() => loadUsageState(file))).toBe("USAGE_FILE_CORRUPT");
      expect(readFileSync(file, "utf8")).toBe(content);
    }
  });

  it("leaves no temp file after a save and drops days older than 31 days", async () => {
    const file = tempFile();
    const uses = { paid: 1, free: 0 };
    await saveUsageState(file, {
      days: { "2026-12-07": { m: uses }, "2026-11-06": { m: uses }, "2026-11-07": { m: uses } },
      devices: { day: "2026-12-07", counts: {} },
    });
    expect(readdirSync(join(file, ".."))).toEqual(["usage.json"]);
    expect(Object.keys(loadUsageState(file).days)).toEqual(["2026-12-07", "2026-11-07"]);
  });

  it("reports an unwritable location as USAGE_FILE_UNWRITABLE", async () => {
    const file = tempFile();
    mkdirSync(file, { recursive: true });
    const empty = { days: {}, devices: { day: "", counts: {} } };
    await expect(saveUsageState(file, empty)).rejects.toMatchObject({
      code: "USAGE_FILE_UNWRITABLE",
    });
  });
});
