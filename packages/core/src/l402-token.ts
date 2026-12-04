// HMAC-SHA-256 and SHA-256 come from the audited @noble/hashes, the hashing library the CKB SDK itself depends on,
// so the token's cryptography is never written by hand.
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { constantTimeEqual } from "#src/constant-time-equal.ts";

/** Length of the random token identifier the caller supplies, in bytes. */
export const L402_TOKEN_ID_BYTES = 16;
/** Shortest root key accepted, in bytes: the output size of SHA-256. */
export const L402_ROOT_KEY_MIN_BYTES = 32;
/** Longest model name a token can carry, in characters. */
export const L402_MODEL_MAX_LENGTH = 64;

/**
 * Why a presented token grants nothing. `TOKEN_MALFORMED`: the header or token is not in the expected shape.
 * `TOKEN_SIGNATURE_INVALID`: the token was not minted with this root key, or was changed. `TOKEN_EXPIRED`: the
 * current time is at or past its expiry. `PREIMAGE_MISMATCH`: the preimage does not hash to the token's payment hash,
 * so the payment is not proven. `TOKEN_REUSED`: the token already granted its one request.
 */
export const L402_REFUSAL_CODES = [
  "TOKEN_MALFORMED",
  "TOKEN_SIGNATURE_INVALID",
  "TOKEN_EXPIRED",
  "PREIMAGE_MISMATCH",
  "TOKEN_REUSED",
] as const;
export type L402RefusalCode = (typeof L402_REFUSAL_CODES)[number];

/** What one token grants, all of it covered by the token's MAC. */
export type L402TokenFields = {
  /** 32 bytes: the SHA-256 hash of the invoice's preimage. */
  readonly paymentHash: Uint8Array;
  /** 1 to 64 characters of `A-Z a-z 0-9 . _ : / -`. */
  readonly model: string;
  /** Integer from 0 to 4294967295: the most output tokens the model may produce. */
  readonly outputCapTokens: number;
  /** From 0 to 2^128 - 1, like a Fiber amount. */
  readonly priceShannons: bigint;
  /** Safe integer >= 0, milliseconds since the Unix epoch. */
  readonly expiresAtMs: number;
};

/** A granted request: the token's fields and its identifier as 32 lowercase hex characters. */
export type L402Grant = L402TokenFields & { readonly tokenId: string };

export type L402Check = { readonly ok: L402Grant } | { readonly refuse: L402RefusalCode };

export type L402InputErrorCode =
  | "ROOT_KEY_TOO_SHORT"
  | "TOKEN_ID_INVALID"
  | "TOKEN_FIELD_INVALID"
  | "NOW_INVALID"
  | "INVOICE_INVALID";

/**
 * Thrown for an argument the caller controls and got wrong (configuration or programming error), never for anything
 * a client sent. The message names the argument, never its value.
 */
export class L402InputError extends Error {
  override readonly name = "L402InputError";
  readonly code: L402InputErrorCode;

  constructor(code: L402InputErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

const TOKEN_VERSION = 0x01;
const MAC_BYTES = 32;
const PAYMENT_HASH_BYTES = 32;
const VERSION_OFFSET = 0;
const TOKEN_ID_OFFSET = 1;
const PAYMENT_HASH_OFFSET = TOKEN_ID_OFFSET + L402_TOKEN_ID_BYTES;
const PRICE_OFFSET = PAYMENT_HASH_OFFSET + PAYMENT_HASH_BYTES;
const OUTPUT_CAP_OFFSET = PRICE_OFFSET + 16;
const EXPIRY_OFFSET = OUTPUT_CAP_OFFSET + 4;
const MODEL_LENGTH_OFFSET = EXPIRY_OFFSET + 8;
const MODEL_OFFSET = MODEL_LENGTH_OFFSET + 1;
const FIXED_BYTES = MODEL_OFFSET + MAC_BYTES;
const U64_MASK = (1n << 64n) - 1n;
const U128_LIMIT = 1n << 128n;
const U32_MAX = 0xffff_ffff;
const MODEL_PATTERN = /^[A-Za-z0-9._:/-]+$/;
const LOWERCASE_HEX_PATTERN = /^(?:[0-9a-f]{2})+$/;

function assertRootKey(l402RootKey: Uint8Array): void {
  if (l402RootKey.length < L402_ROOT_KEY_MIN_BYTES) {
    throw new L402InputError(
      "ROOT_KEY_TOO_SHORT",
      `The L402 root key must be at least ${String(L402_ROOT_KEY_MIN_BYTES)} bytes.`,
    );
  }
}

function assertField(isValid: boolean, field: string): void {
  if (!isValid) {
    throw new L402InputError("TOKEN_FIELD_INVALID", `The token field ${field} is invalid.`);
  }
}

/**
 * Checks the arguments of a token check that come from the caller, before any client input is read. Throws
 * `ROOT_KEY_TOO_SHORT`, or `NOW_INVALID` when `nowMs` is not a safe integer (a NaN would accept an expired token).
 */
export function assertL402CheckInputs(l402RootKey: Uint8Array, nowMs: number): void {
  assertRootKey(l402RootKey);
  if (!Number.isSafeInteger(nowMs)) {
    throw new L402InputError(
      "NOW_INVALID",
      "The current time must be a safe integer in milliseconds.",
    );
  }
}

/**
 * Mints the token for one invoice: a versioned binary record, MAC'd with HMAC-SHA-256 under `l402RootKey`, as
 * lowercase hex (222 to 348 characters). `tokenId` must be 16 fresh bytes from a CSPRNG: a repeated id makes a later
 * paid request look reused. `expiresAtMs` bounds the paid retry, not the payment, so set it past the invoice's expiry
 * plus the time a payment may take. Throws `L402InputError` (`ROOT_KEY_TOO_SHORT`, `TOKEN_ID_INVALID`,
 * `TOKEN_FIELD_INVALID`) for an argument out of range.
 */
export function mintL402Token(
  input: L402TokenFields & {
    readonly tokenId: Uint8Array;
    readonly l402RootKey: Uint8Array;
  },
): string {
  const { tokenId, l402RootKey, paymentHash, model, outputCapTokens, priceShannons, expiresAtMs } =
    input;
  assertRootKey(l402RootKey);
  if (tokenId.length !== L402_TOKEN_ID_BYTES) {
    throw new L402InputError(
      "TOKEN_ID_INVALID",
      `The token id must be ${String(L402_TOKEN_ID_BYTES)} bytes.`,
    );
  }
  assertField(paymentHash.length === PAYMENT_HASH_BYTES, "paymentHash");
  assertField(priceShannons >= 0n && priceShannons < U128_LIMIT, "priceShannons");
  assertField(
    Number.isSafeInteger(outputCapTokens) && outputCapTokens >= 0 && outputCapTokens <= U32_MAX,
    "outputCapTokens",
  );
  assertField(Number.isSafeInteger(expiresAtMs) && expiresAtMs >= 0, "expiresAtMs");
  assertField(
    model.length >= 1 && model.length <= L402_MODEL_MAX_LENGTH && MODEL_PATTERN.test(model),
    "model",
  );

  const bytes = new Uint8Array(FIXED_BYTES + model.length);
  const view = new DataView(bytes.buffer);
  bytes[VERSION_OFFSET] = TOKEN_VERSION;
  bytes.set(tokenId, TOKEN_ID_OFFSET);
  bytes.set(paymentHash, PAYMENT_HASH_OFFSET);
  view.setBigUint64(PRICE_OFFSET, priceShannons >> 64n);
  view.setBigUint64(PRICE_OFFSET + 8, priceShannons & U64_MASK);
  view.setUint32(OUTPUT_CAP_OFFSET, outputCapTokens);
  view.setBigUint64(EXPIRY_OFFSET, BigInt(expiresAtMs));
  bytes[MODEL_LENGTH_OFFSET] = model.length;
  for (let i = 0; i < model.length; i++) {
    bytes[MODEL_OFFSET + i] = model.charCodeAt(i);
  }
  const macOffset = MODEL_OFFSET + model.length;
  bytes.set(hmac(sha256, l402RootKey, bytes.subarray(0, macOffset)), macOffset);
  return bytesToHex(bytes);
}

/** Reads only the version and lengths, which is all that may be trusted before the MAC is checked. */
function decodeStructure(token: string): { bytes: Uint8Array; macOffset: number } | undefined {
  const maxHexLength = 2 * (FIXED_BYTES + L402_MODEL_MAX_LENGTH);
  if (token.length > maxHexLength || !LOWERCASE_HEX_PATTERN.test(token)) {
    return undefined;
  }
  const bytes = hexToBytes(token);
  const modelLength = bytes[MODEL_LENGTH_OFFSET] ?? 0;
  const isShapeValid =
    bytes[VERSION_OFFSET] === TOKEN_VERSION &&
    modelLength >= 1 &&
    modelLength <= L402_MODEL_MAX_LENGTH &&
    bytes.length === FIXED_BYTES + modelLength;
  return isShapeValid ? { bytes, macOffset: MODEL_OFFSET + modelLength } : undefined;
}

function decodeFields(bytes: Uint8Array, macOffset: number): L402Grant {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const priceShannons =
    (view.getBigUint64(PRICE_OFFSET) << 64n) | view.getBigUint64(PRICE_OFFSET + 8);
  return {
    tokenId: bytesToHex(bytes.subarray(TOKEN_ID_OFFSET, PAYMENT_HASH_OFFSET)),
    paymentHash: bytes.slice(PAYMENT_HASH_OFFSET, PRICE_OFFSET),
    model: String.fromCharCode(...bytes.subarray(MODEL_OFFSET, macOffset)),
    outputCapTokens: view.getUint32(OUTPUT_CAP_OFFSET),
    priceShannons,
    expiresAtMs: Number(view.getBigUint64(EXPIRY_OFFSET)),
  };
}

/**
 * Checks a token and the preimage presented with it, in this order: shape (`TOKEN_MALFORMED`), MAC
 * (`TOKEN_SIGNATURE_INVALID`), expiry (`TOKEN_EXPIRED`), `sha256(preimage) == paymentHash` (`PREIMAGE_MISMATCH`), and
 * last `isTokenUsed` (`TOKEN_REUSED`), which is asked only about an authentic, unexpired, paid token. Throws
 * `L402InputError` only for a bad `l402RootKey` or `nowMs`.
 */
export function checkL402Token(input: {
  readonly token: string;
  readonly preimage: Uint8Array;
  readonly l402RootKey: Uint8Array;
  readonly nowMs: number;
  readonly isTokenUsed: (tokenId: string) => boolean;
}): L402Check {
  const { token, preimage, l402RootKey, nowMs, isTokenUsed } = input;
  assertL402CheckInputs(l402RootKey, nowMs);
  const structure = decodeStructure(token);
  if (structure === undefined) {
    return { refuse: "TOKEN_MALFORMED" };
  }
  const { bytes, macOffset } = structure;
  const expectedMac = hmac(sha256, l402RootKey, bytes.subarray(0, macOffset));
  if (!constantTimeEqual(expectedMac, bytes.subarray(macOffset))) {
    return { refuse: "TOKEN_SIGNATURE_INVALID" };
  }
  const grant = decodeFields(bytes, macOffset);
  if (nowMs >= grant.expiresAtMs) {
    return { refuse: "TOKEN_EXPIRED" };
  }
  if (!constantTimeEqual(sha256(preimage), grant.paymentHash)) {
    return { refuse: "PREIMAGE_MISMATCH" };
  }
  if (isTokenUsed(grant.tokenId)) {
    return { refuse: "TOKEN_REUSED" };
  }
  return { ok: grant };
}
