// HMAC-SHA-256 and SHA-256 come from the audited @noble/hashes, which the CKB SDK also depends
// on, so the token's cryptography is never written by hand.
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { constantTimeEqual } from "#src/constant-time-equal.ts";

export const F402_TOKEN_ID_BYTES = 16;
/** The output size of SHA-256. */
export const F402_ROOT_KEY_MIN_BYTES = 32;
export const F402_MODEL_MAX_LENGTH = 64;

export const F402_REFUSAL_CODES = [
  "TOKEN_MALFORMED",
  "TOKEN_SIGNATURE_INVALID",
  "TOKEN_EXPIRED",
  "PREIMAGE_MISMATCH",
  "TOKEN_REUSED",
] as const;
export type F402RefusalCode = (typeof F402_REFUSAL_CODES)[number];

/** What one token grants, all of it covered by the token's MAC. */
export type F402TokenFields = {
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
export type F402Grant = F402TokenFields & { readonly tokenId: string };

export type F402Check = { readonly ok: F402Grant } | { readonly refuse: F402RefusalCode };

export type F402InputErrorCode =
  | "ROOT_KEY_TOO_SHORT"
  | "TOKEN_ID_INVALID"
  | "TOKEN_FIELD_INVALID"
  | "NOW_INVALID"
  | "INVOICE_INVALID"
  | "PREIMAGE_INVALID";

/**
 * Thrown for a caller's wrong argument (configuration or programming error), never for anything a
 * client sent. The message names the argument, never its value.
 */
export class F402InputError extends Error {
  override readonly name = "F402InputError";
  readonly code: F402InputErrorCode;

  constructor(code: F402InputErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

const TOKEN_VERSION = 0x01;
const MAC_BYTES = 32;
const PAYMENT_HASH_BYTES = 32;
const VERSION_OFFSET = 0;
const TOKEN_ID_OFFSET = 1;
const PAYMENT_HASH_OFFSET = TOKEN_ID_OFFSET + F402_TOKEN_ID_BYTES;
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

function assertRootKey(f402RootKey: Uint8Array): void {
  if (f402RootKey.length < F402_ROOT_KEY_MIN_BYTES) {
    throw new F402InputError(
      "ROOT_KEY_TOO_SHORT",
      `The F402 root key must be at least ${String(F402_ROOT_KEY_MIN_BYTES)} bytes.`,
    );
  }
}

function assertField(isValid: boolean, field: string): void {
  if (!isValid) {
    throw new F402InputError("TOKEN_FIELD_INVALID", `The token field ${field} is invalid.`);
  }
}

/**
 * Runs before any client input is read. Throws `ROOT_KEY_TOO_SHORT`, or `NOW_INVALID` when `nowMs`
 * is not a safe integer (a NaN would accept an expired token).
 */
export function assertF402CheckInputs(f402RootKey: Uint8Array, nowMs: number): void {
  assertRootKey(f402RootKey);
  if (!Number.isSafeInteger(nowMs)) {
    throw new F402InputError(
      "NOW_INVALID",
      "The current time must be a safe integer in milliseconds.",
    );
  }
}

/**
 * `tokenId` must be 16 fresh bytes from a CSPRNG, or a later paid request looks reused. Set
 * `expiresAtMs` past the invoice's expiry plus the payment time: it bounds the retry, not the
 * payment. Throws `F402InputError` for an argument out of range.
 */
export function mintF402Token(
  input: F402TokenFields & {
    readonly tokenId: Uint8Array;
    readonly f402RootKey: Uint8Array;
  },
): string {
  const { tokenId, f402RootKey, paymentHash, model, outputCapTokens, priceShannons, expiresAtMs } =
    input;
  assertRootKey(f402RootKey);
  if (tokenId.length !== F402_TOKEN_ID_BYTES) {
    throw new F402InputError(
      "TOKEN_ID_INVALID",
      `The token id must be ${String(F402_TOKEN_ID_BYTES)} bytes.`,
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
    model.length >= 1 && model.length <= F402_MODEL_MAX_LENGTH && MODEL_PATTERN.test(model),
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
  bytes.set(hmac(sha256, f402RootKey, bytes.subarray(0, macOffset)), macOffset);
  return bytesToHex(bytes);
}

/** Reads only the version and lengths: all that may be trusted before the MAC is checked. */
function decodeStructure(token: string): { bytes: Uint8Array; macOffset: number } | undefined {
  const maxHexLength = 2 * (FIXED_BYTES + F402_MODEL_MAX_LENGTH);
  if (token.length > maxHexLength || !LOWERCASE_HEX_PATTERN.test(token)) {
    return undefined;
  }
  const bytes = hexToBytes(token);
  const modelLength = bytes[MODEL_LENGTH_OFFSET] ?? 0;
  const isShapeValid =
    bytes[VERSION_OFFSET] === TOKEN_VERSION &&
    modelLength >= 1 &&
    modelLength <= F402_MODEL_MAX_LENGTH &&
    bytes.length === FIXED_BYTES + modelLength;
  return isShapeValid ? { bytes, macOffset: MODEL_OFFSET + modelLength } : undefined;
}

/**
 * The payment hash a token names, as Fiber spells it (`0x` + 64 hex). Not authenticated: a client
 * holds no root key, so use it only to poll a payment, never as proof of one.
 */
export function readF402TokenPaymentHash(token: string): string | undefined {
  const structure = decodeStructure(token);
  if (structure === undefined) return undefined;
  return `0x${bytesToHex(structure.bytes.subarray(PAYMENT_HASH_OFFSET, PRICE_OFFSET))}`;
}

function decodeFields(bytes: Uint8Array, macOffset: number): F402Grant {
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
 * Refuses in the order of `F402_REFUSAL_CODES`, so `isTokenUsed` is asked only about an authentic,
 * unexpired, paid token. Throws `F402InputError` only for a bad `f402RootKey` or `nowMs`.
 */
export function checkF402Token(input: {
  readonly token: string;
  readonly preimage: Uint8Array;
  readonly f402RootKey: Uint8Array;
  readonly nowMs: number;
  readonly isTokenUsed: (tokenId: string) => boolean;
}): F402Check {
  const { token, preimage, f402RootKey, nowMs, isTokenUsed } = input;
  assertF402CheckInputs(f402RootKey, nowMs);
  const structure = decodeStructure(token);
  if (structure === undefined) {
    return { refuse: "TOKEN_MALFORMED" };
  }
  const { bytes, macOffset } = structure;
  const expectedMac = hmac(sha256, f402RootKey, bytes.subarray(0, macOffset));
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
