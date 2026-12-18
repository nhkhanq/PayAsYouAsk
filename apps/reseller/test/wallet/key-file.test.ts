import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KeyFileError, readVoucherWalletKey } from "#src/wallet/key-file.ts";

const THROWAWAY_KEY = "ab".repeat(32);

function keyFile(content: string, mode: number): string {
  const path = join(mkdtempSync(join(tmpdir(), "reseller-key-")), "key");
  writeFileSync(path, content);
  chmodSync(path, mode);
  return path;
}

function keyFileError(path: string): KeyFileError {
  try {
    readVoucherWalletKey(path);
  } catch (error) {
    if (error instanceof KeyFileError) return error;
    throw error;
  }
  throw new Error("expected a key file error");
}

describe("readVoucherWalletKey", () => {
  it("reads 64 hex characters, with or without 0x and a trailing newline", () => {
    expect(readVoucherWalletKey(keyFile(THROWAWAY_KEY, 0o600))).toBe(`0x${THROWAWAY_KEY}`);
    expect(readVoucherWalletKey(keyFile(`0x${THROWAWAY_KEY.toUpperCase()}\n`, 0o400))).toBe(
      `0x${THROWAWAY_KEY}`,
    );
  });

  it("refuses a file other users can read, before reading it", () => {
    const path = keyFile(THROWAWAY_KEY, 0o644);
    const error = keyFileError(path);
    expect(error.code).toBe("KEY_FILE_PERMISSIONS_TOO_OPEN");
    expect(error.message).toContain(path);
  });

  it("refuses a key that is not 32 bytes of hex, naming the path and never the content", () => {
    const content = "cd".repeat(31);
    const path = keyFile(content, 0o600);
    const error = keyFileError(path);
    expect(error.code).toBe("KEY_FILE_INVALID");
    expect(error.message).toContain(path);
    expect(error.message).not.toContain(content);
    expect(JSON.stringify(error)).not.toContain(content);
  });

  it("refuses a missing file with KEY_FILE_UNREADABLE", () => {
    expect(keyFileError(join(tmpdir(), "no-such-reseller-key-file")).code).toBe(
      "KEY_FILE_UNREADABLE",
    );
  });
});
