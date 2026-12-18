import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export const CREDIT_KEY_BYTES = 32;
export const CREDIT_HELD_BY = "PayAsYouAsk";

const CREDIT_KEY_LENGTH = 43;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const ACCOUNT_ID_PATTERN = /^[0-9a-f]{64}$/;

export const CREDIT_REFUSAL_CODES = [
  "CREDIT_KEY_INVALID",
  "CREDIT_CAP_REACHED",
  "CREDIT_VALUE_INVALID",
] as const;
export type CreditRefusalCode = (typeof CREDIT_REFUSAL_CODES)[number];

export type CreditKeyParse =
  { readonly ok: Uint8Array } | { readonly refuse: "CREDIT_KEY_INVALID" };

export type CreditTopUpCheck =
  { readonly ok: bigint } | { readonly refuse: "CREDIT_CAP_REACHED" | "CREDIT_VALUE_INVALID" };

export class CreditInputError extends Error {
  override readonly name = "CreditInputError";
  readonly code = "CREDIT_KEY_BYTES_LENGTH_INVALID";
}

function assertKeyBytes(bytes: Uint8Array): void {
  if (!(bytes instanceof Uint8Array) || bytes.length !== CREDIT_KEY_BYTES) {
    throw new CreditInputError(`a credit key is exactly ${String(CREDIT_KEY_BYTES)} bytes`);
  }
}

export function formatCreditKey(bytes: Uint8Array): string {
  assertKeyBytes(bytes);
  let text = "";
  for (let bit = 0; bit < CREDIT_KEY_LENGTH * 6; bit += 6) {
    let sextet = 0;
    for (let offset = 0; offset < 6; offset += 1) {
      const at = bit + offset;
      const byte = bytes[at >> 3] ?? 0;
      sextet = (sextet << 1) | ((byte >> (7 - (at & 7))) & 1);
    }
    text += ALPHABET.charAt(sextet);
  }
  return text;
}

// Only the canonical text is accepted, so one key has exactly one spelling and one account.
export function parseCreditKey(text: string): CreditKeyParse {
  if (typeof text !== "string" || text.length !== CREDIT_KEY_LENGTH) {
    return { refuse: "CREDIT_KEY_INVALID" };
  }
  const bytes = new Uint8Array(CREDIT_KEY_BYTES);
  let bit = 0;
  for (const char of text) {
    const sextet = ALPHABET.indexOf(char);
    if (sextet < 0) return { refuse: "CREDIT_KEY_INVALID" };
    for (let offset = 5; offset >= 0; offset -= 1, bit += 1) {
      const value = (sextet >> offset) & 1;
      const index = bit >> 3;
      if (index >= CREDIT_KEY_BYTES) {
        if (value !== 0) return { refuse: "CREDIT_KEY_INVALID" };
        continue;
      }
      bytes[index] = (bytes[index] ?? 0) | (value << (7 - (bit & 7)));
    }
  }
  return { ok: bytes };
}

// The service stores only this hash, and a reseller can top up an account but never spend from it.
export function creditAccountId(keyBytes: Uint8Array): string {
  assertKeyBytes(keyBytes);
  return bytesToHex(sha256(keyBytes));
}

export function isCreditAccountId(text: unknown): text is string {
  return typeof text === "string" && ACCOUNT_ID_PATTERN.test(text);
}

// Credit is capped at one large voucher; pending top-ups count, so concurrent ones cannot pass it.
export function checkCreditTopUp(input: {
  readonly balanceUsdMicros: bigint;
  readonly pendingUsdMicros: bigint;
  readonly valueUsdMicros: bigint;
  readonly capUsdMicros: bigint;
}): CreditTopUpCheck {
  const { balanceUsdMicros, pendingUsdMicros, valueUsdMicros, capUsdMicros } = input;
  if (typeof valueUsdMicros !== "bigint" || valueUsdMicros <= 0n) {
    return { refuse: "CREDIT_VALUE_INVALID" };
  }
  const afterUsdMicros = balanceUsdMicros + pendingUsdMicros + valueUsdMicros;
  return afterUsdMicros > capUsdMicros ? { refuse: "CREDIT_CAP_REACHED" } : { ok: afterUsdMicros };
}
