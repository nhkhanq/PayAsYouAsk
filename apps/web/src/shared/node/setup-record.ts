// Redemption progress kept across reloads. Never the voucher code: it is a bearer secret.
import { SCRIPT_HASH_TYPES, type Script } from "@payasyouask/fiber";

export const SETUP_RECORD_VERSION = 1;

export const SETUP_RECORD_STEPS = ["transfer", "channel", "ready"] as const;
export type SetupRecordStep = (typeof SETUP_RECORD_STEPS)[number];

/**
 * Part of the channel sent to an address: the channel is closed to the node's own key, the amount
 * sent from there, and a channel opened again with the rest (Fiber 0.10.1 cannot take money out
 * of an open channel). The signed send is kept before it goes out, so it is only ever sent again
 * as the same transaction, never signed a second time.
 */
export type SetupWithdrawal = {
  readonly amountShannons: bigint;
  readonly to: Script;
  readonly address: string;
  /** What the key held just before the send was signed: the send has landed once it holds less. */
  readonly keyBeforeShannons?: bigint;
  readonly sendTxHash?: string;
  readonly signedTx?: string;
};

export type SetupRecord = {
  readonly step: SetupRecordStep;
  readonly txHash: string;
  readonly amountShannons: bigint;
  readonly reserveShannons: bigint;
  readonly valueUsdCents: bigint;
  readonly isRateSimulated: boolean;
  readonly resellerPubkey: string;
  readonly resellerAddress: string;
  /** The channels with the reseller before the open was asked; a new one is this setup's. */
  readonly priorChannelIds?: readonly string[];
  readonly channelId?: string;
  /**
   * Earlier channels to the reseller this setup closed to the node's own key, so the new channel
   * opens with their funds too: one channel and one deposit. Set before the first close is asked.
   */
  readonly mergedChannelIds?: readonly string[];
  /** Set just before open_channel is asked: from then on a channel may lock the money. */
  readonly openAskedAtMs?: number;
  /** The user stopped this setup; kept so the same transfer resumes it instead of opening again. */
  readonly isDiscarded?: boolean;
  /**
   * Set when this setup reopens the user's channel after sending part of it away. Its txHash is
   * then the funding transaction of the channel it closes: where the money came from.
   */
  readonly withdrawal?: SetupWithdrawal;
  readonly startedAtMs: number;
};

type StoredWithdrawal = {
  readonly amountShannons: string;
  readonly to: Script;
  readonly address: string;
  readonly keyBeforeShannons?: string;
  readonly sendTxHash?: string;
  readonly signedTx?: string;
};

// IndexedDB keeps bigint, but strings keep the record readable by any later reader.
export type StoredSetupRecord = {
  readonly version: typeof SETUP_RECORD_VERSION;
  readonly step: SetupRecordStep;
  readonly txHash: string;
  readonly amountShannons: string;
  readonly reserveShannons: string;
  readonly valueUsdCents: string;
  readonly isRateSimulated: boolean;
  readonly resellerPubkey: string;
  readonly resellerAddress: string;
  readonly priorChannelIds?: readonly string[];
  readonly channelId?: string;
  readonly mergedChannelIds?: readonly string[];
  readonly openAskedAtMs?: number;
  readonly isDiscarded?: boolean;
  readonly withdrawal?: StoredWithdrawal;
  readonly startedAtMs: number;
};

const HASH_PATTERN = /^0x[0-9a-f]{64}$/;
const PUBKEY_PATTERN = /^0[23][0-9a-f]{64}$/;
const UNSIGNED_INTEGER_PATTERN = /^\d{1,30}$/;
const MAX_PRIOR_CHANNELS = 1000;
const HEX_PATTERN = /^0x(?:[0-9a-f]{2})*$/;
// A signed transaction of a few inputs is a few kilobytes; far more is not one this app made.
const SIGNED_TX_MAX_LENGTH = 1_000_000;
const ADDRESS_MAX_LENGTH = 1000;

function toStoredWithdrawal(withdrawal: SetupWithdrawal): StoredWithdrawal {
  const { amountShannons, to, address, keyBeforeShannons, sendTxHash, signedTx } = withdrawal;
  return {
    amountShannons: amountShannons.toString(),
    to: { code_hash: to.code_hash, hash_type: to.hash_type, args: to.args },
    address,
    ...(keyBeforeShannons === undefined ? {} : { keyBeforeShannons: keyBeforeShannons.toString() }),
    ...(sendTxHash === undefined ? {} : { sendTxHash }),
    ...(signedTx === undefined ? {} : { signedTx }),
  };
}

export function toSetupRecord(record: SetupRecord): StoredSetupRecord {
  return {
    version: SETUP_RECORD_VERSION,
    step: record.step,
    txHash: record.txHash,
    amountShannons: record.amountShannons.toString(),
    reserveShannons: record.reserveShannons.toString(),
    valueUsdCents: record.valueUsdCents.toString(),
    isRateSimulated: record.isRateSimulated,
    resellerPubkey: record.resellerPubkey,
    resellerAddress: record.resellerAddress,
    ...(record.priorChannelIds === undefined
      ? {}
      : { priorChannelIds: [...record.priorChannelIds] }),
    ...(record.channelId === undefined ? {} : { channelId: record.channelId }),
    ...(record.mergedChannelIds === undefined
      ? {}
      : { mergedChannelIds: [...record.mergedChannelIds] }),
    ...(record.openAskedAtMs === undefined ? {} : { openAskedAtMs: record.openAskedAtMs }),
    ...(record.isDiscarded === true ? { isDiscarded: true } : {}),
    ...(record.withdrawal === undefined
      ? {}
      : { withdrawal: toStoredWithdrawal(record.withdrawal) }),
    startedAtMs: record.startedAtMs,
  };
}

/** A setup the user still waits on: not ready, and not stopped by the user. */
export function isSetupInProgress(record: SetupRecord | undefined): boolean {
  return record !== undefined && record.step !== "ready" && record.isDiscarded !== true;
}

/**
 * Money may still be on its way to the node's key (the transfer step), or a channel the node asked
 * for may still be opening with it: the keys must stay. Stopped or not, the node settles such a
 * record from the chain and its channels (it clears it, moves it on, or drops `openAskedAtMs`)
 * whenever no step is running. Once the money is committed to the key and no open is pending,
 * the keys' own on-chain balance and channel checks cover it.
 */
export function isSetupInFlight(record: SetupRecord | undefined): boolean {
  if (record === undefined || record.step === "ready") return false;
  return record.step === "transfer" || record.openAskedAtMs !== undefined;
}

/** A setup the user stopped that the node has not settled yet; the flag alone never decides. */
export function isStoppedUnresolved(record: SetupRecord | undefined): boolean {
  return record?.isDiscarded === true && isSetupInFlight(record);
}

/** From the channel open being asked until the node lists the channel: its funding is in use. */
export function isOpenUnlisted(record: SetupRecord | undefined): boolean {
  return (
    record !== undefined &&
    record.step !== "ready" &&
    record.openAskedAtMs !== undefined &&
    record.channelId === undefined
  );
}

function readAmount(value: unknown): bigint | undefined {
  return typeof value === "string" && UNSIGNED_INTEGER_PATTERN.test(value)
    ? BigInt(value)
    : undefined;
}

function isHash(value: unknown): value is string {
  return typeof value === "string" && HASH_PATTERN.test(value);
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function isStep(value: unknown): value is SetupRecordStep {
  return (SETUP_RECORD_STEPS as readonly unknown[]).includes(value);
}

function readScript(value: unknown): Script | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const {
    code_hash: codeHash,
    hash_type: hashType,
    args,
  } = value as Readonly<Record<string, unknown>>;
  if (!isHash(codeHash) || typeof args !== "string" || !HEX_PATTERN.test(args)) return undefined;
  const type = SCRIPT_HASH_TYPES.find((candidate) => candidate === hashType);
  return type === undefined ? undefined : { code_hash: codeHash, hash_type: type, args };
}

// Undefined when absent, false when present and unreadable: the whole record is then unreadable.
function readWithdrawal(value: unknown): SetupWithdrawal | undefined | false {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null) return false;
  const fields = value as Readonly<Record<string, unknown>>;
  const { address, sendTxHash, signedTx } = fields;
  const amountShannons = readAmount(fields.amountShannons);
  const to = readScript(fields.to);
  if (amountShannons === undefined || amountShannons === 0n || to === undefined) return false;
  if (typeof address !== "string" || address === "" || address.length > ADDRESS_MAX_LENGTH) {
    return false;
  }
  const keyBeforeShannons =
    fields.keyBeforeShannons === undefined ? undefined : readAmount(fields.keyBeforeShannons);
  if (fields.keyBeforeShannons !== undefined && keyBeforeShannons === undefined) return false;
  if (sendTxHash !== undefined && !isHash(sendTxHash)) return false;
  const isSignedTx =
    typeof signedTx === "string" &&
    signedTx.length <= SIGNED_TX_MAX_LENGTH &&
    HEX_PATTERN.test(signedTx);
  if (signedTx !== undefined && !isSignedTx) return false;
  // The hash and the transaction are saved together, before the send: one without the other
  // could never be sent again or never be found.
  if ((sendTxHash === undefined) !== (signedTx === undefined)) return false;
  return {
    amountShannons,
    to,
    address,
    ...(keyBeforeShannons === undefined ? {} : { keyBeforeShannons }),
    ...(typeof sendTxHash === "string" && isSignedTx ? { sendTxHash, signedTx } : {}),
  };
}

function readPriorChannelIds(value: unknown): readonly string[] | undefined | false {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_PRIOR_CHANNELS) return false;
  const ids: unknown[] = value;
  return ids.every(isHash) ? ids : false;
}

// An unreadable record counts as none: the user enters the code again, and the kit answers the
// same transfer for the same code and address.
export function readSetupRecord(value: unknown): SetupRecord | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const fields = value as Readonly<Record<string, unknown>>;
  const { version, step, txHash, isRateSimulated, resellerPubkey, resellerAddress } = fields;
  const { channelId, startedAtMs, openAskedAtMs, isDiscarded } = fields;
  if (version !== SETUP_RECORD_VERSION || !isStep(step) || !isHash(txHash)) return undefined;
  const amountShannons = readAmount(fields.amountShannons);
  const reserveShannons = readAmount(fields.reserveShannons);
  const valueUsdCents = readAmount(fields.valueUsdCents);
  if (amountShannons === undefined || reserveShannons === undefined) return undefined;
  if (valueUsdCents === undefined || typeof isRateSimulated !== "boolean") return undefined;
  if (typeof resellerPubkey !== "string" || !PUBKEY_PATTERN.test(resellerPubkey)) return undefined;
  if (typeof resellerAddress !== "string" || resellerAddress === "") return undefined;
  if (!isTime(startedAtMs)) return undefined;
  if (channelId !== undefined && !isHash(channelId)) return undefined;
  if (openAskedAtMs !== undefined && !isTime(openAskedAtMs)) return undefined;
  if (isDiscarded !== undefined && isDiscarded !== true) return undefined;
  if (step === "ready" && channelId === undefined) return undefined;
  const priorChannelIds = readPriorChannelIds(fields.priorChannelIds);
  if (priorChannelIds === false) return undefined;
  const mergedChannelIds = readPriorChannelIds(fields.mergedChannelIds);
  if (mergedChannelIds === false) return undefined;
  const withdrawal = readWithdrawal(fields.withdrawal);
  if (withdrawal === false) return undefined;
  return {
    step,
    txHash,
    amountShannons,
    reserveShannons,
    valueUsdCents,
    isRateSimulated,
    resellerPubkey,
    resellerAddress,
    ...(priorChannelIds === undefined ? {} : { priorChannelIds }),
    ...(channelId === undefined ? {} : { channelId }),
    ...(mergedChannelIds === undefined ? {} : { mergedChannelIds }),
    ...(openAskedAtMs === undefined ? {} : { openAskedAtMs }),
    ...(isDiscarded === true ? { isDiscarded } : {}),
    ...(withdrawal === undefined ? {} : { withdrawal }),
    startedAtMs,
  };
}
