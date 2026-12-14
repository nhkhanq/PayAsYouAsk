// Sync keys and sealed snapshots. HKDF-SHA256 (@noble/hashes) derives two independent keys from the
// node key: one seals the snapshot with XChaCha20-Poly1305 (@noble/ciphers), the other is the bearer
// token. The service stores a record under the SHA-256 of the token, so it never holds either key.
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

export const SYNC_NODE_KEY_BYTES = 32;
export const SYNC_NONCE_BYTES = 24;
const SYNC_KEY_BYTES = 32;
const SALT = utf8ToBytes("payasyouask-sync-v1");
const SEAL_INFO = utf8ToBytes("seal");
const TOKEN_INFO = utf8ToBytes("token");
const MAGIC = utf8ToBytes("PYAS");
const VERSION = 1;
const HEADER_BYTES = MAGIC.length + 1 + SYNC_NONCE_BYTES;
const TAG_BYTES = 16;

const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export const SYNC_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const SYNC_ID_PATTERN = /^[0-9a-f]{64}$/;

export type SyncKeys = {
  /** The record's name at the service: the SHA-256 of the token, in hex. */
  readonly syncId: string;
  /** Sent as `Authorization: Sync <token>`. */
  readonly token: string;
  readonly sealKey: Uint8Array;
};

export class SyncInputError extends Error {
  override readonly name = "SyncInputError";
}

function toBase64Url(bytes: Uint8Array): string {
  let text = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      text += BASE64URL.charAt((buffer >> bits) & 63);
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) text += BASE64URL.charAt((buffer << (6 - bits)) & 63);
  return text;
}

function fromBase64Url(text: string): Uint8Array {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    buffer = (buffer << 6) | BASE64URL.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 255);
    }
    buffer &= (1 << bits) - 1;
  }
  return Uint8Array.from(bytes);
}

export function syncKeysOf(nodeKey: Uint8Array): SyncKeys {
  if (!(nodeKey instanceof Uint8Array) || nodeKey.length !== SYNC_NODE_KEY_BYTES) {
    throw new SyncInputError("the node key is 32 bytes");
  }
  const tokenBytes = hkdf(sha256, nodeKey, SALT, TOKEN_INFO, SYNC_KEY_BYTES);
  return {
    syncId: syncIdOf(tokenBytes),
    token: toBase64Url(tokenBytes),
    sealKey: hkdf(sha256, nodeKey, SALT, SEAL_INFO, SYNC_KEY_BYTES),
  };
}

const syncIdOf = (tokenBytes: Uint8Array): string => bytesToHex(sha256(tokenBytes));

/** The record id a token names, or undefined when the token is not one this app makes. */
export function syncIdOfToken(token: string): string | undefined {
  if (!SYNC_TOKEN_PATTERN.test(token)) return undefined;
  const bytes = fromBase64Url(token);
  return bytes.length === SYNC_KEY_BYTES ? syncIdOf(bytes) : undefined;
}

export function sealSnapshot(
  sealKey: Uint8Array,
  plaintext: Uint8Array,
  nonce: Uint8Array,
): Uint8Array {
  if (nonce.length !== SYNC_NONCE_BYTES) throw new SyncInputError("the nonce is 24 bytes");
  const header = new Uint8Array(HEADER_BYTES);
  header.set(MAGIC, 0);
  header[MAGIC.length] = VERSION;
  header.set(nonce, MAGIC.length + 1);
  const sealed = xchacha20poly1305(sealKey, nonce, header).encrypt(plaintext);
  const out = new Uint8Array(HEADER_BYTES + sealed.length);
  out.set(header, 0);
  out.set(sealed, HEADER_BYTES);
  return out;
}

/** The snapshot, or undefined when it was sealed with another key or any byte changed. */
export function openSnapshot(sealKey: Uint8Array, sealed: Uint8Array): Uint8Array | undefined {
  if (sealed.length < HEADER_BYTES + TAG_BYTES) return undefined;
  const header = sealed.subarray(0, HEADER_BYTES);
  if (!MAGIC.every((byte, at) => header[at] === byte) || header[MAGIC.length] !== VERSION) {
    return undefined;
  }
  const nonce = header.subarray(MAGIC.length + 1);
  try {
    return xchacha20poly1305(sealKey, nonce, header).decrypt(sealed.subarray(HEADER_BYTES));
  } catch {
    return undefined;
  }
}
