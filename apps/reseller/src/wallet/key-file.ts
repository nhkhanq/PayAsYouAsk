import { readFileSync, statSync } from "node:fs";

export type KeyFileErrorCode =
  "KEY_FILE_UNREADABLE" | "KEY_FILE_PERMISSIONS_TOO_OPEN" | "KEY_FILE_INVALID";

// Messages name the path only: the key, or any part of the file, never enters an error.
export class KeyFileError extends Error {
  override readonly name = "KeyFileError";
  readonly code: KeyFileErrorCode;
  readonly path: string;

  constructor(code: KeyFileErrorCode, path: string, message: string) {
    super(message);
    this.code = code;
    this.path = path;
  }
}

const KEY_PATTERN = /^(?:0x)?([0-9a-fA-F]{64})$/;
const GROUP_OR_OTHER_BITS = 0o077;

/** Returns the voucher wallet's secp256k1 key as `0x` and 64 lowercase hex characters. */
export function readVoucherWalletKey(path: string): string {
  let text: string;
  try {
    const { mode } = statSync(path);
    if ((mode & GROUP_OR_OTHER_BITS) !== 0) {
      throw new KeyFileError(
        "KEY_FILE_PERMISSIONS_TOO_OPEN",
        path,
        `The key file ${path} can be read by other users; run chmod 600 on it`,
      );
    }
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof KeyFileError) throw error;
    // Adds context; the cause is a file-system error that holds no key bytes.
    throw new KeyFileError("KEY_FILE_UNREADABLE", path, `The key file ${path} cannot be read`);
  }
  const hex = KEY_PATTERN.exec(text.trim())?.[1];
  if (hex === undefined) {
    throw new KeyFileError(
      "KEY_FILE_INVALID",
      path,
      `The key file ${path} must hold one 32-byte key as 64 hex characters`,
    );
  }
  return `0x${hex.toLowerCase()}`;
}
