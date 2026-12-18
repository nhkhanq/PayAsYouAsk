import { readFileSync } from "node:fs";
import { mkdir, open, rename } from "node:fs/promises";
import { dirname } from "node:path";
import { isCreditAccountId, USD_MICROS_PER_CENT } from "@payasyouask/core";
import type {
  CreditAccountState,
  CreditHistoryEntry,
  CreditState,
  TopUp,
  TopUpInvoice,
  TopUpStatus,
} from "#src/credit/credit-ledger.ts";

export type CreditStoreErrorCode = "CREDIT_FILE_CORRUPT" | "CREDIT_FILE_UNWRITABLE";

export class CreditStoreError extends Error {
  override readonly name = "CreditStoreError";
  readonly code: CreditStoreErrorCode;

  constructor(code: CreditStoreErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

const EMPTY_STATE: CreditState = { accounts: {}, topUps: [] };
const AMOUNT_PATTERN = /^\d{1,30}$/;
const REDEMPTION_ID_PATTERN = /^[0-9a-f]{64}$/;
const PAYMENT_HASH_PATTERN = /^0x[0-9a-f]{64}$/;
const TOPUP_STATUSES: readonly TopUpStatus[] = ["pending", "credited", "notPaid"];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isMs = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const amountOf = (value: unknown): bigint | undefined =>
  typeof value === "string" && AMOUNT_PATTERN.test(value) ? BigInt(value) : undefined;

// Files written before amounts were kept in millionths of a dollar hold whole cents.
function microsOf(record: Record<string, unknown>, micros: string, cents: string) {
  if (record[micros] !== undefined) return amountOf(record[micros]);
  const legacy = amountOf(record[cents]);
  return legacy === undefined ? undefined : legacy * USD_MICROS_PER_CENT;
}

function parseEntry(value: unknown): CreditHistoryEntry | undefined {
  if (!isRecord(value) || (value.kind !== "topup" && value.kind !== "use")) return undefined;
  const amountUsdMicros = microsOf(value, "amountUsdMicros", "amountUsdCents");
  const balanceAfterUsdMicros = microsOf(value, "balanceAfterUsdMicros", "balanceAfterUsdCents");
  const { model, atMs } = value;
  if (amountUsdMicros === undefined || balanceAfterUsdMicros === undefined || !isMs(atMs)) {
    return undefined;
  }
  if (model !== undefined && typeof model !== "string") return undefined;
  return {
    kind: value.kind,
    amountUsdMicros,
    ...(model === undefined ? {} : { model }),
    atMs,
    balanceAfterUsdMicros,
  };
}

function parseAccount(value: unknown): CreditAccountState | undefined {
  if (!isRecord(value) || !Array.isArray(value.history)) return undefined;
  const balanceUsdMicros = microsOf(value, "balanceUsdMicros", "balanceUsdCents");
  const history = value.history.map(parseEntry);
  if (balanceUsdMicros === undefined || history.some((entry) => entry === undefined)) {
    return undefined;
  }
  return { balanceUsdMicros, history: history.filter((entry) => entry !== undefined) };
}

function parseTopUp(value: unknown): (TopUp & { readonly invoice: TopUpInvoice }) | undefined {
  if (!isRecord(value) || !isRecord(value.invoice)) return undefined;
  const { redemptionId, accountId, holdUntilMs, status } = value;
  const { paymentHashHex, invoiceAddress } = value.invoice;
  const valueUsdCents = amountOf(value.valueUsdCents);
  const amountShannons = amountOf(value.invoice.amountShannons);
  const isValid =
    typeof redemptionId === "string" &&
    REDEMPTION_ID_PATTERN.test(redemptionId) &&
    isCreditAccountId(accountId) &&
    isMs(holdUntilMs) &&
    TOPUP_STATUSES.includes(status as TopUpStatus) &&
    typeof paymentHashHex === "string" &&
    PAYMENT_HASH_PATTERN.test(paymentHashHex) &&
    typeof invoiceAddress === "string" &&
    valueUsdCents !== undefined &&
    amountShannons !== undefined;
  if (!isValid) return undefined;
  return {
    redemptionId,
    accountId,
    valueUsdCents,
    holdUntilMs,
    status: status as TopUpStatus,
    invoice: { paymentHashHex, invoiceAddress, amountShannons },
  };
}

function parseState(value: unknown): CreditState | undefined {
  if (!isRecord(value) || !isRecord(value.accounts) || !Array.isArray(value.topUps)) {
    return undefined;
  }
  const accounts: Record<string, CreditAccountState> = {};
  for (const [accountId, account] of Object.entries(value.accounts)) {
    const parsed = parseAccount(account);
    if (!isCreditAccountId(accountId) || parsed === undefined) return undefined;
    accounts[accountId] = parsed;
  }
  const topUps = value.topUps.map(parseTopUp);
  if (topUps.some((topUp) => topUp === undefined)) return undefined;
  return { accounts, topUps: topUps.filter((topUp) => topUp !== undefined) };
}

const isMissing = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

// A missing file is a first run; anything unreadable stops the start, so no credit is lost.
export function loadCreditState(path: string): CreditState {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (isMissing(error)) return EMPTY_STATE;
    throw new CreditStoreError("CREDIT_FILE_CORRUPT", "The credit file cannot be read", {
      cause: error,
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new CreditStoreError("CREDIT_FILE_CORRUPT", "The credit file is not valid JSON", {
      cause: error,
    });
  }
  const state = parseState(parsed);
  if (state === undefined) {
    throw new CreditStoreError("CREDIT_FILE_CORRUPT", "The credit file has an unexpected shape");
  }
  return state;
}

const toJson = (state: CreditState): string =>
  JSON.stringify(state, (_key, value: unknown) =>
    typeof value === "bigint" ? String(value) : value,
  );

// Synced temp file then rename: a crash leaves the old file or the new one, never half of one.
export async function saveCreditState(path: string, state: CreditState): Promise<void> {
  const temp = `${path}.tmp`;
  try {
    await mkdir(dirname(path), { recursive: true });
    const file = await open(temp, "w");
    try {
      await file.writeFile(toJson(state), "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, path);
    // The directory is synced too, so the rename itself survives a power loss.
    const directory = await open(dirname(path), "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  } catch (error) {
    throw new CreditStoreError("CREDIT_FILE_UNWRITABLE", "The credit file cannot be written", {
      cause: error,
    });
  }
}
