import { hexToBytes } from "@noble/hashes/utils.js";
import {
  assertF402CheckInputs,
  checkF402Token,
  F402InputError,
  type F402Check,
} from "#src/f402-token.ts";

const AUTHORIZATION_MAX_LENGTH = 512;
const SCHEME_PREFIX = "f402 ";
// A page or script loaded before the scheme was renamed from L402 may still prove a payment it made
// with the old name: refusing it would lose a use that was paid.
const LEGACY_SCHEME_PREFIX = "l402 ";
const LOWERCASE_HEX_PATTERN = /^[0-9a-f]+$/;
const CREDENTIALS_PATTERN = /^([0-9a-f]+):([0-9a-f]{64})$/;
// Printable ASCII without the space, '"' and '\': the invoice needs no escaping when quoted.
const INVOICE_PATTERN = /^[\x21\x23-\x5b\x5d-\x7e]+$/;
const CHALLENGE_MAX_LENGTH = 4096;
const CHALLENGE_TOKEN_PATTERN = /(?:^|[\s,])token="([0-9a-f]+)"/;
const CHALLENGE_INVOICE_PATTERN = /(?:^|[\s,])invoice="([\x21\x23-\x5b\x5d-\x7e]+)"/;
const PREIMAGE_PATTERN = /^[0-9a-f]{64}$/;

/** Throws `F402InputError` for a token not in lowercase hex or an invoice that needs escaping. */
export function formatF402Challenge(input: {
  readonly token: string;
  readonly invoice: string;
}): string {
  const { token, invoice } = input;
  if (!LOWERCASE_HEX_PATTERN.test(token)) {
    throw new F402InputError("TOKEN_FIELD_INVALID", "The token must be lowercase hex.");
  }
  if (!INVOICE_PATTERN.test(invoice)) {
    throw new F402InputError(
      "INVOICE_INVALID",
      "The invoice must be printable ASCII without spaces, quotes or backslashes.",
    );
  }
  return `F402 token="${token}", invoice="${invoice}"`;
}

export function parseF402Challenge(
  header: string | null | undefined,
): { readonly token: string; readonly invoice: string } | undefined {
  if (typeof header !== "string" || header.length > CHALLENGE_MAX_LENGTH) return undefined;
  if (header.slice(0, SCHEME_PREFIX.length).toLowerCase() !== SCHEME_PREFIX) return undefined;
  const parameters = header.slice(SCHEME_PREFIX.length);
  const token = CHALLENGE_TOKEN_PATTERN.exec(parameters)?.[1];
  const invoice = CHALLENGE_INVOICE_PATTERN.exec(parameters)?.[1];
  return token === undefined || invoice === undefined ? undefined : { token, invoice };
}

/** Accepts Fiber's `0x` preimage; throws `F402InputError` for a bad token or preimage. */
export function formatF402Authorization(input: {
  readonly token: string;
  readonly preimageHex: string;
}): string {
  const preimage = input.preimageHex.replace(/^0x/i, "").toLowerCase();
  if (!LOWERCASE_HEX_PATTERN.test(input.token)) {
    throw new F402InputError("TOKEN_FIELD_INVALID", "The token must be lowercase hex.");
  }
  if (!PREIMAGE_PATTERN.test(preimage)) {
    throw new F402InputError("PREIMAGE_INVALID", "The preimage must be 32 bytes of hex.");
  }
  return `F402 ${input.token}:${preimage}`;
}

function parseF402Authorization(
  authorization: string | undefined,
): { token: string; preimage: Uint8Array } | undefined {
  if (authorization === undefined || authorization.length > AUTHORIZATION_MAX_LENGTH) {
    return undefined;
  }
  const scheme = authorization.slice(0, SCHEME_PREFIX.length).toLowerCase();
  if (scheme !== SCHEME_PREFIX && scheme !== LEGACY_SCHEME_PREFIX) {
    return undefined;
  }
  const match = CREDENTIALS_PATTERN.exec(authorization.slice(SCHEME_PREFIX.length));
  const token = match?.[1];
  const preimageHex = match?.[2];
  if (token === undefined || preimageHex === undefined) {
    return undefined;
  }
  return { token, preimage: hexToBytes(preimageHex) };
}

/**
 * The preimage is 64 lowercase hex characters without Fiber's `0x`. Proves payment only for an
 * invoice created with SHA-256. Pure: record `tokenId` with an atomic insert-if-absent.
 */
export function verifyF402Authorization(input: {
  readonly authorization: string | undefined;
  readonly f402RootKey: Uint8Array;
  readonly nowMs: number;
  readonly isTokenUsed: (tokenId: string) => boolean;
}): F402Check {
  const { authorization, f402RootKey, nowMs, isTokenUsed } = input;
  assertF402CheckInputs(f402RootKey, nowMs);
  const credentials = parseF402Authorization(authorization);
  if (credentials === undefined) {
    return { refuse: "TOKEN_MALFORMED" };
  }
  return checkF402Token({ ...credentials, f402RootKey, nowMs, isTokenUsed });
}
