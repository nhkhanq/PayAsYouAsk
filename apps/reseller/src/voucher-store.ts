import { readFileSync } from "node:fs";
import { mkdir, open, rename } from "node:fs/promises";
import { dirname } from "node:path";

type IssuedFields = {
  readonly valueUsdCents: bigint;
  readonly issuedAtMs: number;
};

type TransferFields = IssuedFields & {
  readonly address: string;
  readonly amountShannons: bigint;
  readonly txHash: string;
  readonly signedTx: string;
};

export type IssuedRecord = IssuedFields & { readonly state: "issued" };
/** Held in memory only while a transfer is being prepared; saved as `issued`. */
export type ClaimedRecord = IssuedFields & { readonly state: "claimed"; readonly address: string };
/** The signed transaction is saved before it is broadcast, so it may or may not be on chain. */
export type SendingRecord = TransferFields & { readonly state: "sending" };
export type RedeemedRecord = TransferFields & {
  readonly state: "redeemed";
  readonly redeemedAtMs: number;
};
export type VoucherRecord = IssuedRecord | ClaimedRecord | SendingRecord | RedeemedRecord;

export type NewVoucher = { readonly id: string } & IssuedFields;

export type ClaimResult =
  | { readonly claimed: ClaimedRecord }
  | { readonly inProgress: ClaimedRecord }
  | { readonly resume: SendingRecord | RedeemedRecord }
  | { readonly refuse: "VOUCHER_UNKNOWN" | "VOUCHER_USED" };

export type VoucherStoreErrorCode =
  | "VOUCHER_FILE_CORRUPT"
  | "VOUCHER_FILE_UNWRITABLE"
  | "VOUCHER_ID_DUPLICATE"
  | "VOUCHER_STATE_INVALID";

export class VoucherStoreError extends Error {
  override readonly name = "VoucherStoreError";
  readonly code: VoucherStoreErrorCode;

  constructor(code: VoucherStoreErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

export type VoucherStore = {
  readonly add: (vouchers: readonly NewVoucher[]) => Promise<void>;
  /** Synchronous, so two redemptions of one code can never both claim it. */
  readonly claim: (id: string, address: string) => ClaimResult;
  /** Only a claim not yet sending can be released: a code that may have been paid stays used. */
  readonly release: (id: string) => void;
  /** Resolves once the file holds the signed transaction; only then may it be broadcast. */
  readonly markSending: (
    id: string,
    transfer: Pick<TransferFields, "amountShannons" | "txHash" | "signedTx">,
  ) => Promise<SendingRecord>;
  readonly markRedeemed: (id: string, redeemedAtMs: number) => Promise<void>;
  readonly get: (id: string) => VoucherRecord | undefined;
  /** A copy for reading: changing it changes nothing in the store. */
  readonly list: () => readonly VoucherRecord[];
};

export type VoucherFileWriter = (path: string, body: string) => Promise<void>;

type SyncedFile = {
  readonly writeFile: (body: string) => Promise<void>;
  readonly sync: () => Promise<void>;
  readonly close: () => Promise<void>;
};

export type VoucherFileSystem = {
  readonly mkdir: (path: string, options: { readonly recursive: true }) => Promise<unknown>;
  readonly open: (path: string, flags: string, mode?: number) => Promise<SyncedFile>;
  readonly rename: (from: string, to: string) => Promise<void>;
};

const FILE_VERSION = 1;
const ID_PATTERN = /^[0-9a-f]{64}$/;
const HEX_PATTERN = /^0x[0-9a-f]*$/;
const AMOUNT_PATTERN = /^\d{1,30}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isTime = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;
const isAmount = (value: unknown): value is string =>
  typeof value === "string" && AMOUNT_PATTERN.test(value);

function parseRecord(value: unknown): VoucherRecord | undefined {
  if (!isRecord(value) || !isAmount(value.valueUsdCents) || !isTime(value.issuedAtMs)) {
    return undefined;
  }
  const issued = { valueUsdCents: BigInt(value.valueUsdCents), issuedAtMs: value.issuedAtMs };
  if (value.state === "issued") return { state: "issued", ...issued };
  const { address, amountShannons, txHash, signedTx } = value;
  if (
    typeof address !== "string" ||
    !isAmount(amountShannons) ||
    typeof txHash !== "string" ||
    !HEX_PATTERN.test(txHash) ||
    typeof signedTx !== "string" ||
    !HEX_PATTERN.test(signedTx)
  ) {
    return undefined;
  }
  const transfer = {
    ...issued,
    address,
    amountShannons: BigInt(amountShannons),
    txHash,
    signedTx,
  };
  if (value.state === "sending") return { state: "sending", ...transfer };
  if (value.state === "redeemed" && isTime(value.redeemedAtMs)) {
    return { state: "redeemed", ...transfer, redeemedAtMs: value.redeemedAtMs };
  }
  return undefined;
}

function corrupt(message: string, cause?: unknown): VoucherStoreError {
  return new VoucherStoreError(
    "VOUCHER_FILE_CORRUPT",
    message,
    cause === undefined ? undefined : { cause },
  );
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/** A missing file is a first run; anything unreadable stops the start, so no used code is reset. */
export function loadVoucherRecords(path: string): Map<string, VoucherRecord> {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (isMissing(error)) return new Map();
    throw corrupt("The voucher file cannot be read", error);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw corrupt("The voucher file is not valid JSON", error);
  }
  if (!isRecord(parsed) || parsed.version !== FILE_VERSION || !isRecord(parsed.vouchers)) {
    throw corrupt("The voucher file has an unexpected shape");
  }
  const records = new Map<string, VoucherRecord>();
  for (const [id, value] of Object.entries(parsed.vouchers)) {
    const record = parseRecord(value);
    if (!ID_PATTERN.test(id) || record === undefined) {
      throw corrupt("The voucher file has a record with an unexpected shape");
    }
    records.set(id, record);
  }
  return records;
}

function toStored(record: VoucherRecord): Record<string, unknown> {
  // A claim not yet sending broadcast nothing, so after a crash the code is simply unredeemed.
  if (record.state === "claimed" || record.state === "issued") {
    return {
      state: "issued",
      valueUsdCents: String(record.valueUsdCents),
      issuedAtMs: record.issuedAtMs,
    };
  }
  return {
    ...record,
    valueUsdCents: String(record.valueUsdCents),
    amountShannons: String(record.amountShannons),
  };
}

async function syncAndClose(file: SyncedFile, body?: string): Promise<void> {
  try {
    if (body !== undefined) await file.writeFile(body);
    await file.sync();
  } finally {
    await file.close();
  }
}

// A temp file then a rename, so a crash leaves the old file or the new one; both the file and the
// directory are flushed, so a sending record survives a power loss before its broadcast.
export function createVoucherFileWriter(fs: VoucherFileSystem): VoucherFileWriter {
  return async (path, body) => {
    const directory = dirname(path);
    const temp = `${path}.tmp`;
    await fs.mkdir(directory, { recursive: true });
    await syncAndClose(await fs.open(temp, "w", 0o600), body);
    await fs.rename(temp, path);
    await syncAndClose(await fs.open(directory, "r"));
  };
}

export const writeVoucherFile: VoucherFileWriter = createVoucherFileWriter({
  mkdir,
  open: (path, flags, mode) => open(path, flags, mode),
  rename,
});

export function createVoucherStore(options: {
  readonly path: string;
  readonly records?: Map<string, VoucherRecord>;
  readonly write?: VoucherFileWriter;
}): VoucherStore {
  const { path } = options;
  const records = options.records ?? new Map<string, VoucherRecord>();
  const write = options.write ?? writeVoucherFile;
  let running: Promise<void> = Promise.resolve();
  let queued: Promise<void> | undefined;

  // One write at a time; each snapshots the records when it starts, so a later write never
  // carries an older state than one before it.
  const save = (): Promise<void> => {
    if (queued !== undefined) return queued;
    const start = async (): Promise<void> => {
      queued = undefined;
      const vouchers = Object.fromEntries(
        [...records].map(([id, record]) => [id, toStored(record)]),
      );
      const body = JSON.stringify({ version: FILE_VERSION, vouchers });
      try {
        await write(path, body);
      } catch (error) {
        throw new VoucherStoreError(
          "VOUCHER_FILE_UNWRITABLE",
          "The voucher file cannot be written",
          {
            cause: error,
          },
        );
      }
    };
    const next = running.then(start, start);
    queued = next;
    running = next;
    return next;
  };

  const stateError = (id: string, expected: string): VoucherStoreError =>
    new VoucherStoreError("VOUCHER_STATE_INVALID", `voucher ${id.slice(0, 12)} is not ${expected}`);

  return {
    add: async (vouchers) => {
      for (const { id } of vouchers) {
        if (records.has(id)) {
          throw new VoucherStoreError("VOUCHER_ID_DUPLICATE", `voucher ${id.slice(0, 12)} exists`);
        }
      }
      const added = vouchers.map(({ id, valueUsdCents, issuedAtMs }) => {
        const record: IssuedRecord = { state: "issued", valueUsdCents, issuedAtMs };
        records.set(id, record);
        return [id, record] as const;
      });
      try {
        await save();
      } catch (error) {
        // Recovered: the codes were never handed out, so they are taken back out of memory.
        for (const [id, record] of added) if (records.get(id) === record) records.delete(id);
        throw error;
      }
    },
    claim: (id, address) => {
      const record = records.get(id);
      if (record === undefined) return { refuse: "VOUCHER_UNKNOWN" };
      if (record.state === "issued") {
        const claimed: ClaimedRecord = { ...record, state: "claimed", address };
        records.set(id, claimed);
        return { claimed };
      }
      if (record.address !== address) return { refuse: "VOUCHER_USED" };
      return record.state === "claimed" ? { inProgress: record } : { resume: record };
    },
    release: (id) => {
      const record = records.get(id);
      if (record?.state !== "claimed") throw stateError(id, "claimed");
      records.set(id, {
        state: "issued",
        valueUsdCents: record.valueUsdCents,
        issuedAtMs: record.issuedAtMs,
      });
    },
    markSending: async (id, transfer) => {
      const record = records.get(id);
      if (record?.state !== "claimed") throw stateError(id, "claimed");
      const sending: SendingRecord = {
        state: "sending",
        valueUsdCents: record.valueUsdCents,
        issuedAtMs: record.issuedAtMs,
        address: record.address,
        ...transfer,
      };
      records.set(id, sending);
      try {
        await save();
      } catch (error) {
        // Recovered: nothing was broadcast, so the claim goes back to what it was for release.
        if (records.get(id) === sending) records.set(id, record);
        throw error;
      }
      return sending;
    },
    markRedeemed: async (id, redeemedAtMs) => {
      const record = records.get(id);
      if (record?.state === "redeemed") return;
      if (record?.state !== "sending") throw stateError(id, "sending");
      records.set(id, { ...record, state: "redeemed", redeemedAtMs });
      await save();
    },
    get: (id) => records.get(id),
    list: () => [...records.values()],
  };
}
