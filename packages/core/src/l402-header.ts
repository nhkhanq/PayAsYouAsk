import { hexToBytes } from "@noble/hashes/utils.js";
import {
  assertL402CheckInputs,
  checkL402Token,
  L402InputError,
  type L402Check,
} from "#src/l402-token.ts";

const AUTHORIZATION_MAX_LENGTH = 512;
const SCHEME_PREFIX = "l402 ";
const LOWERCASE_HEX_PATTERN = /^[0-9a-f]+$/;
const CREDENTIALS_PATTERN = /^([0-9a-f]+):([0-9a-f]{64})$/;
// Printable ASCII without the space, '"' and '\', so the invoice needs no escaping inside a quoted string.
const INVOICE_PATTERN = /^[\x21\x23-\x5b\x5d-\x7e]+$/;

/**
 * Formats the `WWW-Authenticate` value of a 402 answer: `L402 token="<token>", invoice="<invoice>"`. Throws
 * `L402InputError` with `TOKEN_FIELD_INVALID` for a token that is not lowercase hex, or `INVOICE_INVALID` for an
 * empty invoice or one with a character that would need escaping.
 */
export function formatL402Challenge(input: {
  readonly token: string;
  readonly invoice: string;
}): string {
  const { token, invoice } = input;
  if (!LOWERCASE_HEX_PATTERN.test(token)) {
    throw new L402InputError("TOKEN_FIELD_INVALID", "The token must be lowercase hex.");
  }
  if (!INVOICE_PATTERN.test(invoice)) {
    throw new L402InputError(
      "INVOICE_INVALID",
      "The invoice must be printable ASCII without spaces, quotes or backslashes.",
    );
  }
  return `L402 token="${token}", invoice="${invoice}"`;
}

function parseL402Authorization(
  authorization: string | undefined,
): { token: string; preimage: Uint8Array } | undefined {
  if (authorization === undefined || authorization.length > AUTHORIZATION_MAX_LENGTH) {
    return undefined;
  }
  if (authorization.slice(0, SCHEME_PREFIX.length).toLowerCase() !== SCHEME_PREFIX) {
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
 * Checks the `Authorization` value of a paid retry, `L402 <token>:<preimage>`: scheme in any case, one space, the
 * token as minted, and the preimage as 64 lowercase hex characters without `0x` (the client strips the prefix Fiber
 * adds). Returns the grant, or a refusal: `TOKEN_MALFORMED` for any other shape, then the token check's refusals in
 * order (`TOKEN_SIGNATURE_INVALID`, `TOKEN_EXPIRED`, `PREIMAGE_MISMATCH`, `TOKEN_REUSED`). Never throws on the header;
 * throws `L402InputError` only for a bad `l402RootKey` or `nowMs`.
 *
 * The payment is proven only when the invoice was created with SHA-256 as its hash algorithm. This check is pure: two
 * concurrent requests can both pass, so the caller records the grant's `tokenId` with an atomic insert-if-absent and
 * treats a conflict as `TOKEN_REUSED`.
 */
export function verifyL402Authorization(input: {
  readonly authorization: string | undefined;
  readonly l402RootKey: Uint8Array;
  readonly nowMs: number;
  readonly isTokenUsed: (tokenId: string) => boolean;
}): L402Check {
  const { authorization, l402RootKey, nowMs, isTokenUsed } = input;
  assertL402CheckInputs(l402RootKey, nowMs);
  const credentials = parseL402Authorization(authorization);
  if (credentials === undefined) {
    return { refuse: "TOKEN_MALFORMED" };
  }
  return checkL402Token({ ...credentials, l402RootKey, nowMs, isTokenUsed });
}
