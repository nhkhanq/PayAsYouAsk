import { FiberRpcError } from "#src/rpc-error.ts";

export type Reader<T> = (value: unknown, path: string) => T;
export type JsonRecord = Readonly<Record<string, unknown>>;
export type QuantityWidth = "u64" | "u128";

const QUANTITY_PATTERN = /^0x[0-9a-f]+$/;
const HASH256_PATTERN = /^0x[0-9a-f]{64}$/;
// README:1676: a Pubkey is a compressed secp256k1 key, emitted as hex without 0x.
const PUBKEY_PATTERN = /^0[23][0-9a-f]{64}$/;
const HEX_BYTES_PATTERN = /^0x(?:[0-9a-f]{2})*$/;
const LIMITS: Readonly<Record<QuantityWidth, bigint>> = { u64: 1n << 64n, u128: 1n << 128n };

// The message names the field, never its value: a value may be a preimage or a token.
function invalid(path: string, expected: string): FiberRpcError {
  return new FiberRpcError("RPC_INVALID_RESPONSE", `${path}: expected ${expected}`);
}

export function readRecord(value: unknown, path: string): JsonRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalid(path, "an object");
  }
  return value as JsonRecord;
}

export function readString(value: unknown, path: string): string {
  if (typeof value !== "string") throw invalid(path, "a string");
  return value;
}

export function readBoolean(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") throw invalid(path, "a boolean");
  return value;
}

export function readArray<T>(value: unknown, path: string, item: Reader<T>): readonly T[] {
  if (!Array.isArray(value)) throw invalid(path, "an array");
  return value.map((entry: unknown, index) => item(entry, `${path}[${String(index)}]`));
}

export function readStringArray(value: unknown, path: string): readonly string[] {
  return readArray(value, path, readString);
}

function readQuantity(value: unknown, path: string, width: QuantityWidth): bigint {
  if (typeof value !== "string" || !QUANTITY_PATTERN.test(value)) {
    throw invalid(path, `a 0x hex ${width}`);
  }
  const quantity = BigInt(value);
  if (quantity >= LIMITS[width]) throw invalid(path, `a 0x hex ${width}`);
  return quantity;
}

export function readU64(value: unknown, path: string): bigint {
  return readQuantity(value, path, "u64");
}

export function readU128(value: unknown, path: string): bigint {
  return readQuantity(value, path, "u128");
}

export function readHash256(value: unknown, path: string): string {
  if (typeof value !== "string" || !HASH256_PATTERN.test(value)) {
    throw invalid(path, "0x and 64 lowercase hex digits");
  }
  return value;
}

export function readPubkey(value: unknown, path: string): string {
  if (typeof value !== "string" || !PUBKEY_PATTERN.test(value)) {
    throw invalid(path, "a compressed public key as 66 hex digits without 0x");
  }
  return value;
}

export function readHexBytes(value: unknown, path: string): string {
  if (typeof value !== "string" || !HEX_BYTES_PATTERN.test(value)) {
    throw invalid(path, "0x and whole bytes of lowercase hex");
  }
  return value;
}

export function readEnum<const T extends string>(
  value: unknown,
  path: string,
  allowed: readonly T[],
): T {
  const match = allowed.find((candidate) => candidate === value);
  if (match === undefined) throw invalid(path, `one of ${allowed.join(", ")}`);
  return match;
}

export function readField<T>(record: JsonRecord, key: string, path: string, reader: Reader<T>): T {
  return reader(record[key], `${path}.${key}`);
}

/** An absent key and `null` both read as `undefined`: fnn sends `null` for an empty option. */
export function readOptional<T>(
  record: JsonRecord,
  key: string,
  path: string,
  reader: Reader<T>,
): T | undefined {
  const value = record[key];
  if (value === undefined || value === null) return undefined;
  return reader(value, `${path}.${key}`);
}

export function readNull(value: unknown, path: string): undefined {
  if (value !== null) throw invalid(path, "null");
  return undefined;
}

export function encodeQuantity(value: unknown, width: QuantityWidth, name: string): string {
  if (typeof value !== "bigint" || value < 0n || value >= LIMITS[width]) {
    throw new FiberRpcError("RPC_INVALID_PARAMS", `${name}: expected a bigint ${width}`);
  }
  return `0x${value.toString(16)}`;
}
