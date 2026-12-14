import { USD_MICROS_PER_CENT } from "@payasyouask/core";

// The one message whose payment is not settled or whose answer is not shown yet. Saved before
// paying, so a reload resumes the same invoice and never asks for, or pays, a second one.
export const PENDING_CHAT_VERSION = 1;

export type PendingChat = {
  readonly messageId: string;
  readonly model: string;
  readonly prompt: string;
  readonly invoice: string;
  readonly token: string;
  readonly priceUsdMicros: bigint;
  readonly priceShannons: bigint;
  readonly quotedFeeShannons: bigint;
  readonly askedAtMs: number;
  readonly paymentHash?: string;
  /** The node reported this payment at least once: from then on it is polled, never sent again. */
  readonly isPaymentObserved?: true;
  readonly preimageHex?: string;
  readonly paidFeeShannons?: bigint;
  readonly paidAtMs?: number;
  /** The workspace the message was sent in; absent in Personal. */
  readonly workspaceId?: string;
  /** The workspace agent the message named. */
  readonly agentName?: string;
};

export type StoredPendingChat = {
  readonly version: typeof PENDING_CHAT_VERSION;
  readonly messageId: string;
  readonly model: string;
  readonly prompt: string;
  readonly invoice: string;
  readonly token: string;
  readonly priceUsdMicros: string;
  readonly priceShannons: string;
  readonly quotedFeeShannons: string;
  readonly askedAtMs: number;
  readonly paymentHash?: string;
  readonly isPaymentObserved?: true;
  readonly preimageHex?: string;
  readonly paidFeeShannons?: string;
  readonly paidAtMs?: number;
  readonly workspaceId?: string;
  readonly agentName?: string;
};

const MESSAGE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const MODEL_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const INVOICE_PATTERN = /^[\x21\x23-\x5b\x5d-\x7e]{1,4096}$/;
const TOKEN_PATTERN = /^[0-9a-f]{2,1024}$/;
const HASH_PATTERN = /^0x[0-9a-f]{64}$/;
const AMOUNT_PATTERN = /^\d{1,30}$/;
const PROMPT_MAX_LENGTH = 100_000;
const TAG_MAX_LENGTH = 128;

export function toStoredPendingChat(record: PendingChat): StoredPendingChat {
  const { paymentHash, isPaymentObserved, preimageHex, paidFeeShannons, paidAtMs } = record;
  return {
    version: PENDING_CHAT_VERSION,
    messageId: record.messageId,
    model: record.model,
    prompt: record.prompt,
    invoice: record.invoice,
    token: record.token,
    priceUsdMicros: record.priceUsdMicros.toString(),
    priceShannons: record.priceShannons.toString(),
    quotedFeeShannons: record.quotedFeeShannons.toString(),
    askedAtMs: record.askedAtMs,
    ...(paymentHash === undefined ? {} : { paymentHash }),
    ...(isPaymentObserved === true ? { isPaymentObserved } : {}),
    ...(preimageHex === undefined ? {} : { preimageHex }),
    ...(paidFeeShannons === undefined ? {} : { paidFeeShannons: paidFeeShannons.toString() }),
    ...(paidAtMs === undefined ? {} : { paidAtMs }),
    ...(record.workspaceId === undefined ? {} : { workspaceId: record.workspaceId }),
    ...(record.agentName === undefined ? {} : { agentName: record.agentName }),
  };
}

const readTag = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" && value.length <= TAG_MAX_LENGTH ? value : undefined;

const matches = (value: unknown, pattern: RegExp): value is string =>
  typeof value === "string" && pattern.test(value);

const readAmount = (value: unknown): bigint | undefined =>
  matches(value, AMOUNT_PATTERN) ? BigInt(value) : undefined;

const isTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value);

type PaidFields = Pick<PendingChat, "preimageHex" | "paidFeeShannons" | "paidAtMs">;

// All three or none: a preimage without its fee and time could not make a receipt.
function readPaid(fields: Readonly<Record<string, unknown>>): PaidFields | undefined | false {
  const { preimageHex, paidAtMs } = fields;
  if (preimageHex === undefined && fields.paidFeeShannons === undefined && paidAtMs === undefined) {
    return undefined;
  }
  const paidFeeShannons = readAmount(fields.paidFeeShannons);
  if (!matches(preimageHex, HASH_PATTERN) || paidFeeShannons === undefined || !isTime(paidAtMs)) {
    return false;
  }
  return { preimageHex, paidFeeShannons, paidAtMs };
}

// An unreadable record counts as none: nothing in it can be paid again, since only the same
// invoice would be, and the service refuses a second answer for one payment.
export function readPendingChat(value: unknown): PendingChat | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const fields = value as Readonly<Record<string, unknown>>;
  const { version, messageId, model, prompt, invoice, token, askedAtMs } = fields;
  const { paymentHash, isPaymentObserved } = fields;
  if (version !== PENDING_CHAT_VERSION || !matches(messageId, MESSAGE_ID_PATTERN)) return undefined;
  if (!matches(model, MODEL_PATTERN) || !matches(invoice, INVOICE_PATTERN)) return undefined;
  if (!matches(token, TOKEN_PATTERN) || !isTime(askedAtMs)) return undefined;
  if (typeof prompt !== "string" || prompt.length > PROMPT_MAX_LENGTH) return undefined;
  // A record kept before prices had decimals holds whole cents.
  const legacyCents = readAmount(fields.priceUsdCents);
  const priceUsdMicros =
    fields.priceUsdMicros === undefined && legacyCents !== undefined
      ? legacyCents * USD_MICROS_PER_CENT
      : readAmount(fields.priceUsdMicros);
  const priceShannons = readAmount(fields.priceShannons);
  const quotedFeeShannons = readAmount(fields.quotedFeeShannons);
  if (priceUsdMicros === undefined || priceShannons === undefined) return undefined;
  if (quotedFeeShannons === undefined) return undefined;
  if (paymentHash !== undefined && !matches(paymentHash, HASH_PATTERN)) return undefined;
  if (isPaymentObserved !== undefined && isPaymentObserved !== true) return undefined;
  const paid = readPaid(fields);
  if (paid === false || (paid !== undefined && paymentHash === undefined)) return undefined;
  return {
    messageId,
    model,
    prompt,
    invoice,
    token,
    priceUsdMicros,
    priceShannons,
    quotedFeeShannons,
    askedAtMs,
    ...(paymentHash === undefined ? {} : { paymentHash }),
    ...(isPaymentObserved === true ? { isPaymentObserved } : {}),
    ...paid,
    ...tagsOf(fields),
  };
}

function tagsOf(
  fields: Readonly<Record<string, unknown>>,
): Pick<PendingChat, "workspaceId" | "agentName"> {
  const workspaceId = readTag(fields.workspaceId);
  const agentName = readTag(fields.agentName);
  return {
    ...(workspaceId === undefined ? {} : { workspaceId }),
    ...(agentName === undefined ? {} : { agentName }),
  };
}
