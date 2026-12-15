import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ModelUses, UsageState } from "#src/usage/usage-ledger.ts";

export type UsageStoreErrorCode = "USAGE_FILE_CORRUPT" | "USAGE_FILE_UNWRITABLE";

export class UsageStoreError extends Error {
  override readonly name = "UsageStoreError";
  readonly code: UsageStoreErrorCode;

  constructor(code: UsageStoreErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

const KEPT_DAYS = 31;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EMPTY_STATE: UsageState = { days: {}, devices: { day: "", counts: {} } };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

function parseUses(value: unknown): ModelUses | undefined {
  if (!isRecord(value) || !isCount(value.paid) || !isCount(value.free)) return undefined;
  return { paid: value.paid, free: value.free };
}

function parseState(value: unknown): UsageState | undefined {
  if (!isRecord(value) || !isRecord(value.days) || !isRecord(value.devices)) return undefined;
  const { day, counts } = value.devices;
  if (typeof day !== "string" || !isRecord(counts)) return undefined;
  const days: Record<string, Record<string, ModelUses>> = {};
  for (const [dayKey, models] of Object.entries(value.days)) {
    if (!DAY_PATTERN.test(dayKey) || !isRecord(models)) return undefined;
    const parsedModels: Record<string, ModelUses> = {};
    for (const [model, uses] of Object.entries(models)) {
      const parsed = parseUses(uses);
      if (parsed === undefined) return undefined;
      parsedModels[model] = parsed;
    }
    days[dayKey] = parsedModels;
  }
  const deviceCounts: Record<string, number> = {};
  for (const [hash, count] of Object.entries(counts)) {
    if (!isCount(count)) return undefined;
    deviceCounts[hash] = count;
  }
  return { days, devices: { day, counts: deviceCounts } };
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/** A missing file is a first run; anything unreadable stops the start, so no cap is silently reset. */
export function loadUsageState(path: string): UsageState {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (isMissing(error)) return EMPTY_STATE;
    throw new UsageStoreError("USAGE_FILE_CORRUPT", "The usage file cannot be read", {
      cause: error,
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new UsageStoreError("USAGE_FILE_CORRUPT", "The usage file is not valid JSON", {
      cause: error,
    });
  }
  const state = parseState(parsed);
  if (state === undefined) {
    throw new UsageStoreError("USAGE_FILE_CORRUPT", "The usage file has an unexpected shape");
  }
  return state;
}

/**
 * Writes a temp file then renames it, so a crash leaves the old file or the new one. Asynchronous,
 * so a large file never blocks requests; the caller runs one write at a time (see usage-writer.ts).
 */
export async function saveUsageState(path: string, state: UsageState): Promise<void> {
  const newest = Object.keys(state.days).sort().at(-1);
  const kept = Object.entries(state.days).filter(([day]) => {
    if (newest === undefined) return true;
    const ageDays = (Date.parse(newest) - Date.parse(day)) / 86_400_000;
    return ageDays < KEPT_DAYS;
  });
  const body = JSON.stringify({ ...state, days: Object.fromEntries(kept) });
  const temp = `${path}.tmp`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(temp, body, "utf8");
    await rename(temp, path);
  } catch (error) {
    throw new UsageStoreError("USAGE_FILE_UNWRITABLE", "The usage file cannot be written", {
      cause: error,
    });
  }
}
