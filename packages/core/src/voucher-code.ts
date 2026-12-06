export const VOUCHER_PREFIX = "PAYA";
export const VOUCHER_BYTES = 16;

// Crockford base 32: no I, L, O or U, so a code read aloud or copied by hand is not mistaken.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ALIASES: Readonly<Record<string, string>> = { I: "1", L: "1", O: "0" };
const PAYLOAD_SYMBOLS = 26;
const CHECK_SYMBOLS = 2;
const TOTAL_SYMBOLS = PAYLOAD_SYMBOLS + CHECK_SYMBOLS;
const GROUP_SIZE = 4;
const CHECK_MODULUS = 37;
const SYMBOL_BITS = 5n;
// 26 symbols hold 130 bits, so the first symbol's top two bits are padding and must stay zero.
const FIRST_SYMBOL_MAX = 7;

// Ordered by the checks on the characters: the shape first, then the checksum. Spare bits are read last,
// so a code with set spare bits and a wrong checksum is reported as a checksum failure.
export const VOUCHER_REFUSAL_CODES = [
  "VOUCHER_FORMAT_INVALID",
  "VOUCHER_CHECKSUM_INVALID",
] as const;
export type VoucherRefusalCode = (typeof VOUCHER_REFUSAL_CODES)[number];

export type VoucherParse = { readonly ok: Uint8Array } | { readonly refuse: VoucherRefusalCode };

export type VoucherInputErrorCode =
  | "VOUCHER_BYTES_LENGTH_INVALID"
  | "VOUCHER_RANDOM_BYTES_INVALID"
  | "VOUCHER_CHECK_SYMBOLS_NOT_FOUND";

export class VoucherInputError extends Error {
  override readonly name = "VoucherInputError";
  readonly code: VoucherInputErrorCode;

  constructor(code: VoucherInputErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export function formatVoucherCode(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array) || bytes.length !== VOUCHER_BYTES) {
    throw new VoucherInputError(
      "VOUCHER_BYTES_LENGTH_INVALID",
      `a voucher code encodes exactly ${String(VOUCHER_BYTES)} bytes`,
    );
  }
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);

  const symbols: number[] = [];
  for (let i = PAYLOAD_SYMBOLS - 1; i >= 0; i--) {
    symbols[i] = Number((value >> (SYMBOL_BITS * BigInt(PAYLOAD_SYMBOLS - 1 - i))) & 31n);
  }
  symbols.push(...checkSymbols(symbols));

  const characters = symbols.map((symbol) => ALPHABET.charAt(symbol)).join("");
  const groups: string[] = [VOUCHER_PREFIX];
  for (let i = 0; i < characters.length; i += GROUP_SIZE) {
    groups.push(characters.slice(i, i + GROUP_SIZE));
  }
  return groups.join("-");
}

export function parseVoucherCode(input: string): VoucherParse {
  if (typeof input !== "string") return { refuse: "VOUCHER_FORMAT_INVALID" };
  const compact = input
    .replace(/[ \t\r\n-]/g, "")
    .replace(/[a-z]/g, (letter) => letter.toUpperCase());
  if (!compact.startsWith(VOUCHER_PREFIX)) return { refuse: "VOUCHER_FORMAT_INVALID" };
  const body = compact.slice(VOUCHER_PREFIX.length);
  if (body.length !== TOTAL_SYMBOLS) return { refuse: "VOUCHER_FORMAT_INVALID" };

  const symbols: number[] = [];
  for (const character of body) {
    const symbol = ALPHABET.indexOf(ALIASES[character] ?? character);
    if (symbol < 0) return { refuse: "VOUCHER_FORMAT_INVALID" };
    symbols.push(symbol);
  }

  if (weightedSum(symbols) % CHECK_MODULUS !== 0) return { refuse: "VOUCHER_CHECKSUM_INVALID" };
  // A non-zero padding bit means the code was not made by formatVoucherCode.
  if ((symbols[0] ?? 0) > FIRST_SYMBOL_MAX) return { refuse: "VOUCHER_FORMAT_INVALID" };

  let value = 0n;
  for (const symbol of symbols.slice(0, PAYLOAD_SYMBOLS)) {
    value = (value << SYMBOL_BITS) | BigInt(symbol);
  }
  const bytes = new Uint8Array(VOUCHER_BYTES);
  for (let i = VOUCHER_BYTES - 1; i >= 0; i--) {
    bytes[i] = Number(value & 0xffn);
    value >>= 8n;
  }
  return { ok: bytes };
}

export function generateVoucherCode(randomBytes: (size: number) => Uint8Array): string {
  const bytes = randomBytes(VOUCHER_BYTES);
  if (!(bytes instanceof Uint8Array) || bytes.length !== VOUCHER_BYTES) {
    throw new VoucherInputError(
      "VOUCHER_RANDOM_BYTES_INVALID",
      `the random source must return ${String(VOUCHER_BYTES)} bytes`,
    );
  }
  return formatVoucherCode(bytes);
}

// Position i has weight i + 1. A valid code sums to 0 mod 37, a prime above any difference of two
// symbols, so one wrong symbol or two different adjacent symbols swapped always changes the sum.
function weightedSum(symbols: readonly number[]): number {
  let sum = 0;
  symbols.forEach((symbol, index) => {
    sum += (index + 1) * symbol;
  });
  return sum;
}

function checkSymbols(payload: readonly number[]): [number, number] {
  const target = (CHECK_MODULUS - (weightedSum(payload) % CHECK_MODULUS)) % CHECK_MODULUS;
  const firstWeight = PAYLOAD_SYMBOLS + 1;
  const secondWeight = PAYLOAD_SYMBOLS + 2;
  // A pair always exists: 27 is invertible mod 37, so the 32 first symbols reach 32 distinct residues, and for
  // every target at least one of them leaves a second symbol below 32 (checked for all 37 residues).
  for (let first = 0; first < 32; first++) {
    for (let second = 0; second < 32; second++) {
      if ((firstWeight * first + secondWeight * second) % CHECK_MODULUS === target) {
        return [first, second];
      }
    }
  }
  throw new VoucherInputError(
    "VOUCHER_CHECK_SYMBOLS_NOT_FOUND",
    "no check symbols exist for this payload",
  );
}
