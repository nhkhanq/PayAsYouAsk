// XChaCha20-Poly1305 (@noble/ciphers) and scrypt (@noble/hashes) are audited; argon2 is outside
// the @noble/hashes audit, so the memory-hard function is scrypt.
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

export const KEY_BACKUP_VERSION = 1;
export const KEY_BACKUP_SALT_BYTES = 16;
export const KEY_BACKUP_NONCE_BYTES = 24;
export const NODE_SECRET_KEY_BYTES = 32;
export const KEY_BACKUP_BYTES = 125;

// Fixed by the format version and never read from the file, so a file cannot demand a costly KDF.
export const KEY_BACKUP_SCRYPT_PARAMS = Object.freeze({ N: 2 ** 17, r: 8, p: 1, dkLen: 32 });

export const KEY_BACKUP_REFUSAL_CODES = [
  "BACKUP_UNREADABLE",
  "BACKUP_VERSION_UNSUPPORTED",
] as const;
export type KeyBackupRefusalCode = (typeof KEY_BACKUP_REFUSAL_CODES)[number];

export type NodeKeys = { readonly nodeKey: Uint8Array; readonly ckbKey: Uint8Array };

export type KeyBackupCheck = { readonly ok: NodeKeys } | { readonly refuse: KeyBackupRefusalCode };

export type KeyBackupInputErrorCode =
  "BACKUP_PASSWORD_EMPTY" | "BACKUP_SALT_INVALID" | "BACKUP_NONCE_INVALID" | "BACKUP_KEY_INVALID";

// Messages name the argument, never its value.
export class KeyBackupInputError extends Error {
  override readonly name = "KeyBackupInputError";
  readonly code: KeyBackupInputErrorCode;

  constructor(code: KeyBackupInputErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

const MAGIC = utf8ToBytes("PAYK");
const VERSION_OFFSET = MAGIC.length;
const SALT_OFFSET = VERSION_OFFSET + 1;
const NONCE_OFFSET = SALT_OFFSET + KEY_BACKUP_SALT_BYTES;
const HEADER_BYTES = NONCE_OFFSET + KEY_BACKUP_NONCE_BYTES;
const PLAINTEXT_BYTES = 2 * NODE_SECRET_KEY_BYTES;

// secp256k1 group order n, SEC 2 section 2.4.1.
const SECP256K1_ORDER = hexToBytes(
  "fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141",
);

// Compares bytes in place: a hex string or bigint copy of a key could never be zeroed.
function isValidSecretKey(key: Uint8Array): boolean {
  if (key.length !== NODE_SECRET_KEY_BYTES) return false;
  let hasNonZeroByte = false;
  let order = 0;
  for (let i = 0; i < NODE_SECRET_KEY_BYTES; i += 1) {
    const byte = key[i] ?? 0;
    const orderByte = SECP256K1_ORDER[i] ?? 0;
    hasNonZeroByte ||= byte !== 0;
    if (order === 0 && byte !== orderByte) order = byte < orderByte ? -1 : 1;
  }
  return hasNonZeroByte && order < 0;
}

async function deriveBackupKey(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const passwordBytes = utf8ToBytes(password.normalize("NFKC"));
  try {
    return await scryptAsync(passwordBytes, salt, { ...KEY_BACKUP_SCRYPT_PARAMS });
  } finally {
    passwordBytes.fill(0);
  }
}

export async function encryptKeyBackup(input: {
  readonly keys: NodeKeys;
  readonly password: string;
  readonly salt: Uint8Array;
  readonly nonce: Uint8Array;
}): Promise<Uint8Array> {
  const { keys, password, salt, nonce } = input;
  if (password.length === 0) {
    throw new KeyBackupInputError("BACKUP_PASSWORD_EMPTY", "password is empty");
  }
  if (salt.length !== KEY_BACKUP_SALT_BYTES) {
    throw new KeyBackupInputError("BACKUP_SALT_INVALID", "salt must be 16 bytes");
  }
  if (nonce.length !== KEY_BACKUP_NONCE_BYTES) {
    throw new KeyBackupInputError("BACKUP_NONCE_INVALID", "nonce must be 24 bytes");
  }
  if (!isValidSecretKey(keys.nodeKey) || !isValidSecretKey(keys.ckbKey)) {
    throw new KeyBackupInputError(
      "BACKUP_KEY_INVALID",
      "keys must be 32-byte secp256k1 secret keys",
    );
  }

  const backup = new Uint8Array(KEY_BACKUP_BYTES);
  backup.set(MAGIC, 0);
  backup[VERSION_OFFSET] = KEY_BACKUP_VERSION;
  backup.set(salt, SALT_OFFSET);
  backup.set(nonce, NONCE_OFFSET);
  const header = backup.subarray(0, HEADER_BYTES);

  const backupKey = await deriveBackupKey(password, salt);
  const plaintext = new Uint8Array(PLAINTEXT_BYTES);
  try {
    plaintext.set(keys.nodeKey, 0);
    plaintext.set(keys.ckbKey, NODE_SECRET_KEY_BYTES);
    backup.set(xchacha20poly1305(backupKey, nonce, header).encrypt(plaintext), HEADER_BYTES);
  } finally {
    backupKey.fill(0);
    plaintext.fill(0);
  }
  return backup;
}

export async function decryptKeyBackup(input: {
  readonly backup: Uint8Array;
  readonly password: string;
}): Promise<KeyBackupCheck> {
  const { backup, password } = input;
  if (backup.length <= VERSION_OFFSET || MAGIC.some((byte, i) => backup[i] !== byte)) {
    return { refuse: "BACKUP_UNREADABLE" };
  }
  if (backup[VERSION_OFFSET] !== KEY_BACKUP_VERSION)
    return { refuse: "BACKUP_VERSION_UNSUPPORTED" };
  if (backup.length !== KEY_BACKUP_BYTES) return { refuse: "BACKUP_UNREADABLE" };

  const header = backup.slice(0, HEADER_BYTES);
  const salt = header.subarray(SALT_OFFSET, NONCE_OFFSET);
  const nonce = header.subarray(NONCE_OFFSET, HEADER_BYTES);
  const backupKey = await deriveBackupKey(password, salt);
  let plaintext: Uint8Array;
  try {
    plaintext = xchacha20poly1305(backupKey, nonce, header).decrypt(backup.slice(HEADER_BYTES));
  } catch {
    return { refuse: "BACKUP_UNREADABLE" };
  } finally {
    backupKey.fill(0);
  }

  const nodeKey = plaintext.slice(0, NODE_SECRET_KEY_BYTES);
  const ckbKey = plaintext.slice(NODE_SECRET_KEY_BYTES);
  plaintext.fill(0);
  if (!isValidSecretKey(nodeKey) || !isValidSecretKey(ckbKey)) {
    nodeKey.fill(0);
    ckbKey.fill(0);
    return { refuse: "BACKUP_UNREADABLE" };
  }
  return { ok: { nodeKey, ckbKey } };
}
