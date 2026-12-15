// The batches made from the dashboard, kept so their sheets can be opened, printed or saved as a
// PDF again. Each batch's codes are sealed with AES-256-GCM under a key derived from the operator
// token: anyone who can open a sheet can already make vouchers, so keeping them adds no power,
// and the file alone gives nothing. A new operator token cannot open the sheets made before it.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";

export type Sealed = { readonly iv: string; readonly tag: string; readonly data: string };

export type VoucherBatch = {
  readonly id: string;
  readonly createdAtMs: number;
  readonly valueUsdCents: bigint;
  /** The vouchers' ids, in the order of the sheet: their states are read from the voucher file. */
  readonly voucherIds: readonly string[];
  readonly sealed: Sealed;
};

export type BatchStore = {
  /** Newest first. */
  readonly list: () => readonly VoucherBatch[];
  readonly get: (id: string) => VoucherBatch | undefined;
  readonly add: (batch: VoucherBatch) => void;
};

const KEY_SALT = "payasyouask-voucher-sheets";
const KEY_INFO = "v1";

const keyOf = (operatorToken: string): Buffer =>
  Buffer.from(hkdfSync("sha256", operatorToken, KEY_SALT, KEY_INFO, 32));

/** The codes sealed for keeping: only the same operator token opens them again. */
export function sealCodes(codes: readonly string[], operatorToken: string): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyOf(operatorToken), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(codes), "utf8"), cipher.final()]);
  return {
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
}

/** The codes, or undefined when the token is not the one they were sealed with, or they changed. */
export function openCodes(sealed: Sealed, operatorToken: string): readonly string[] | undefined {
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      keyOf(operatorToken),
      Buffer.from(sealed.iv, "base64"),
    );
    decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
    const text = Buffer.concat([
      decipher.update(Buffer.from(sealed.data, "base64")),
      decipher.final(),
    ]).toString("utf8");
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) && parsed.every((code) => typeof code === "string")
      ? parsed
      : undefined;
  } catch {
    // Converted to "cannot open": a wrong key or a changed file fails the tag check.
    return undefined;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readBatch(value: unknown): VoucherBatch | undefined {
  if (!isRecord(value) || !isRecord(value.sealed)) return undefined;
  const { id, createdAtMs, valueUsdCents, voucherIds, sealed } = value;
  if (
    typeof id !== "string" ||
    typeof createdAtMs !== "number" ||
    typeof valueUsdCents !== "string" ||
    !/^\d{1,9}$/.test(valueUsdCents) ||
    !Array.isArray(voucherIds) ||
    !voucherIds.every((voucherId) => typeof voucherId === "string") ||
    typeof sealed.iv !== "string" ||
    typeof sealed.tag !== "string" ||
    typeof sealed.data !== "string"
  ) {
    return undefined;
  }
  return {
    id,
    createdAtMs,
    valueUsdCents: BigInt(valueUsdCents),
    voucherIds,
    sealed: { iv: sealed.iv, tag: sealed.tag, data: sealed.data },
  };
}

export function createMemoryBatchStore(initial: readonly VoucherBatch[] = []): BatchStore {
  let batches = [...initial].sort((a, b) => b.createdAtMs - a.createdAtMs);
  return {
    list: () => batches,
    get: (id) => batches.find((batch) => batch.id === id),
    add(batch) {
      batches = [batch, ...batches.filter((listed) => listed.id !== batch.id)];
    },
  };
}

function readBatches(path: string): VoucherBatch[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(parsed) ? parsed.flatMap((value) => readBatch(value) ?? []) : [];
  } catch {
    // No file yet, or one this kit cannot read: the vouchers themselves are unaffected.
    return [];
  }
}

/** The batches in one JSON file, written whole and renamed into place so a crash leaves no half. */
export function openBatchStore(path: string): BatchStore {
  const memory = createMemoryBatchStore(readBatches(path));
  return {
    list: memory.list,
    get: memory.get,
    add(batch) {
      memory.add(batch);
      const body = JSON.stringify(
        memory
          .list()
          .map((listed) => ({ ...listed, valueUsdCents: listed.valueUsdCents.toString() })),
      );
      writeFileSync(`${path}.tmp`, body, { mode: 0o600 });
      renameSync(`${path}.tmp`, path);
    },
  };
}
