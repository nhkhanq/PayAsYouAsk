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

type CreditFields = IssuedFields & {
  /** `credit:<accountId>`, so a claim for another account or an address never matches it. */
  readonly address: string;
  readonly accountId: string;
  readonly paymentHashHex: string;
  readonly invoice: string;
  readonly amountShannons: bigint;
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
/** The top-up's payment hash is saved before it is paid, so a resume polls it and never resends. */
export type CreditingRecord = CreditFields & { readonly state: "crediting" };
export type CreditedRecord = CreditFields & {
  readonly state: "credited";
  readonly creditedAtMs: number;
};
export type VoucherRecord =
  IssuedRecord | ClaimedRecord | SendingRecord | RedeemedRecord | CreditingRecord | CreditedRecord;

export const creditDestination = (accountId: string): string => `credit:${accountId}`;

export type NewVoucher = { readonly id: string } & IssuedFields;

/** Keyed by the SHA-256 of the gift code's bytes; points at the voucher the gift spends. */
export type GiftRecord = {
  readonly voucherId: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
};

export type NewGift = { readonly id: string } & GiftRecord;

export type VoucherFile = {
  readonly vouchers: Map<string, VoucherRecord>;
  readonly gifts: Map<string, GiftRecord>;
};

export type ClaimResult =
  | { readonly claimed: ClaimedRecord }
  | { readonly inProgress: ClaimedRecord }
  | { readonly resume: SendingRecord | RedeemedRecord | CreditingRecord | CreditedRecord }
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
  /** Resolves once the file holds the top-up's payment hash; only then may it be paid. */
  readonly markCrediting: (
    id: string,
    topUp: Pick<CreditFields, "paymentHashHex" | "invoice" | "amountShannons">,
  ) => Promise<CreditingRecord>;
  readonly markCredited: (id: string, creditedAtMs: number) => Promise<void>;
  /** Only after the payment ended `Failed`: nothing was paid, so the code is redeemable again. */
  readonly releaseCrediting: (id: string) => Promise<void>;
  readonly get: (id: string) => VoucherRecord | undefined;
  /** A copy for reading: changing it changes nothing in the store. */
  readonly list: () => readonly VoucherRecord[];
  /** Only for a voucher still issued; resolves once the file holds the gift. */
  readonly addGift: (gift: NewGift) => Promise<void>;
  readonly getGift: (id: string) => GiftRecord | undefined;
  /** A copy for reading, each gift with its id. */
  readonly listGifts: () => readonly NewGift[];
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
const PAYMENT_HASH_PATTERN = /^0x[0-9a-f]{64}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isTime = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;
const isAmount = (value: unknown): value is string =>
  typeof value === "string" && AMOUNT_PATTERN.test(value);

function parseCreditRecord(
  value: Record<string, unknown>,
  issued: IssuedFields,
): CreditingRecord | CreditedRecord | undefined {
  const { accountId, address, paymentHashHex, invoice, amountShannons } = value;
  const isValid =
    typeof accountId === "string" &&
    ID_PATTERN.test(accountId) &&
    address === creditDestination(accountId) &&
    typeof paymentHashHex === "string" &&
    PAYMENT_HASH_PATTERN.test(paymentHashHex) &&
    typeof invoice === "string" &&
    invoice !== "" &&
    isAmount(amountShannons);
  if (!isValid) return undefined;
  const credit = {
    ...issued,
    address,
    accountId,
    paymentHashHex,
    invoice,
    amountShannons: BigInt(amountShannons),
  };
  if (value.state === "crediting") return { state: "crediting", ...credit };
  return isTime(value.creditedAtMs)
    ? { state: "credited", ...credit, creditedAtMs: value.creditedAtMs }
    : undefined;
}

function parseRecord(value: unknown): VoucherRecord | undefined {
  if (!isRecord(value) || !isAmount(value.valueUsdCents) || !isTime(value.issuedAtMs)) {
    return undefined;
  }
  const issued = { valueUsdCents: BigInt(value.valueUsdCents), issuedAtMs: value.issuedAtMs };
  if (value.state === "issued") return { state: "issued", ...issued };
  if (value.state === "crediting" || value.state === "credited") {
    return parseCreditRecord(value, issued);
  }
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

function parseGift(value: unknown, vouchers: Map<string, VoucherRecord>): GiftRecord | undefined {
  if (
    !isRecord(value) ||
    typeof value.voucherId !== "string" ||
    !vouchers.has(value.voucherId) ||
    !isTime(value.createdAtMs) ||
    !isTime(value.expiresAtMs) ||
    value.expiresAtMs < value.createdAtMs
  ) {
    return undefined;
  }
  return {
    voucherId: value.voucherId,
    createdAtMs: value.createdAtMs,
    expiresAtMs: value.expiresAtMs,
  };
}

/** A missing file is a first run; anything unreadable stops the start, so no used code is reset. */
export function loadVoucherFile(path: string): VoucherFile {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (isMissing(error)) return { vouchers: new Map(), gifts: new Map() };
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
  // Files written before gift links have no `gifts` key.
  const storedGifts: unknown = parsed.gifts ?? {};
  if (!isRecord(storedGifts)) throw corrupt("The voucher file has an unexpected shape");
  const gifts = new Map<string, GiftRecord>();
  for (const [id, value] of Object.entries(storedGifts)) {
    const gift = parseGift(value, records);
    if (!ID_PATTERN.test(id) || records.has(id) || gift === undefined) {
      throw corrupt("The voucher file has a gift with an unexpected shape");
    }
    gifts.set(id, gift);
  }
  return { vouchers: records, gifts };
}

/** Loads the file and builds the store on all of it, so no save can drop its gifts. */
export function openVoucherStore(options: {
  readonly path: string;
  readonly write?: VoucherFileWriter;
}): { readonly store: VoucherStore; readonly file: VoucherFile } {
  const file = loadVoucherFile(options.path);
  const store = createVoucherStore({
    path: options.path,
    records: file.vouchers,
    gifts: file.gifts,
    ...(options.write === undefined ? {} : { write: options.write }),
  });
  return { store, file };
}

/** Vouchers only: a store given these without the gifts drops every gift at its next save. */
export function loadVoucherRecords(path: string): Map<string, VoucherRecord> {
  return loadVoucherFile(path).vouchers;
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
  readonly gifts?: Map<string, GiftRecord>;
  readonly write?: VoucherFileWriter;
}): VoucherStore {
  const { path } = options;
  const records = options.records ?? new Map<string, VoucherRecord>();
  const gifts = options.gifts ?? new Map<string, GiftRecord>();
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
      // Without gifts the file stays exactly as before gift links existed.
      const body = JSON.stringify({
        version: FILE_VERSION,
        vouchers,
        ...(gifts.size === 0 ? {} : { gifts: Object.fromEntries(gifts) }),
      });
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
        if (records.has(id) || gifts.has(id)) {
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
    markCrediting: async (id, topUp) => {
      const record = records.get(id);
      if (record?.state !== "claimed" || !record.address.startsWith(creditDestination(""))) {
        throw stateError(id, "claimed for credit");
      }
      const accountId = record.address.slice(creditDestination("").length);
      const crediting: CreditingRecord = {
        state: "crediting",
        valueUsdCents: record.valueUsdCents,
        issuedAtMs: record.issuedAtMs,
        address: record.address,
        accountId,
        ...topUp,
      };
      records.set(id, crediting);
      try {
        await save();
      } catch (error) {
        // Recovered: nothing was paid, so the claim goes back to what it was for release.
        if (records.get(id) === crediting) records.set(id, record);
        throw error;
      }
      return crediting;
    },
    markCredited: async (id, creditedAtMs) => {
      const record = records.get(id);
      if (record?.state === "credited") return;
      if (record?.state !== "crediting") throw stateError(id, "crediting");
      records.set(id, { ...record, state: "credited", creditedAtMs });
      await save();
    },
    releaseCrediting: async (id) => {
      const record = records.get(id);
      if (record?.state !== "crediting") throw stateError(id, "crediting");
      const issued: IssuedRecord = {
        state: "issued",
        valueUsdCents: record.valueUsdCents,
        issuedAtMs: record.issuedAtMs,
      };
      records.set(id, issued);
      try {
        await save();
      } catch (error) {
        // Recovered: the file still says crediting, so memory does too; a resume polls again.
        if (records.get(id) === issued) records.set(id, record);
        throw error;
      }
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
    addGift: async ({ id, voucherId, createdAtMs, expiresAtMs }) => {
      if (records.has(id) || gifts.has(id)) {
        throw new VoucherStoreError("VOUCHER_ID_DUPLICATE", `gift ${id.slice(0, 12)} exists`);
      }
      if (records.get(voucherId)?.state !== "issued") throw stateError(voucherId, "issued");
      const gift: GiftRecord = { voucherId, createdAtMs, expiresAtMs };
      gifts.set(id, gift);
      try {
        await save();
      } catch (error) {
        // Recovered: the gift code was never handed out, so it is taken back out of memory.
        if (gifts.get(id) === gift) gifts.delete(id);
        throw error;
      }
    },
    getGift: (id) => gifts.get(id),
    listGifts: () => [...gifts].map(([id, gift]) => ({ id, ...gift })),
  };
}
