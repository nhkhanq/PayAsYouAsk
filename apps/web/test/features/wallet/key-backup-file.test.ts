import { KEY_BACKUP_BYTES, type NodeKeys } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import {
  BACKUP_PASSWORD_MIN_LENGTH,
  backupFileName,
  createBackupFile,
  openBackupFile,
} from "#src/features/wallet/key-backup-file.ts";

// Real scrypt at the format's parameters: about 1 s a call, so the cases are few.
const SCRYPT_TIMEOUT_MS = 60_000;
const KEYS: NodeKeys = {
  nodeKey: new Uint8Array(32).fill(0x11),
  ckbKey: new Uint8Array(32).fill(0x22),
};
const PASSWORD = "correct horse battery";
const VERSION_OFFSET = 4;

async function backupOf(keys: NodeKeys): Promise<Uint8Array> {
  const made = await createBackupFile({ keys, password: PASSWORD, passwordAgain: PASSWORD });
  if (!("ok" in made)) throw new Error(`expected a backup, got ${made.refuse}`);
  return made.ok;
}

function flipped(bytes: Uint8Array, index: number): Uint8Array {
  const copy = bytes.slice();
  copy[index] = (copy[index] ?? 0) ^ 0x01;
  return copy;
}

describe("backup file", () => {
  it(
    "opens with its password to the same keys, and two backups of one key pair differ",
    async () => {
      const first = await backupOf(KEYS);
      const second = await backupOf(KEYS);
      expect(first).toHaveLength(KEY_BACKUP_BYTES);
      expect(first).not.toEqual(second);
      expect(await openBackupFile(first, PASSWORD)).toEqual({ ok: KEYS });
    },
    SCRYPT_TIMEOUT_MS,
  );

  it(
    "refuses a wrong password and any flipped header, ciphertext or tag byte as unreadable",
    async () => {
      const backup = await backupOf(KEYS);
      const unreadable = { refuse: "BACKUP_UNREADABLE" };
      expect(await openBackupFile(backup, `${PASSWORD}!`)).toEqual(unreadable);
      for (const index of [10, 60, KEY_BACKUP_BYTES - 1]) {
        expect(await openBackupFile(flipped(backup, index), PASSWORD)).toEqual(unreadable);
      }
    },
    SCRYPT_TIMEOUT_MS,
  );

  it(
    "refuses a newer version, a truncated file and an empty file",
    async () => {
      const backup = await backupOf(KEYS);
      const newer = backup.slice();
      newer[VERSION_OFFSET] = 2;
      expect(await openBackupFile(newer, PASSWORD)).toEqual({
        refuse: "BACKUP_VERSION_UNSUPPORTED",
      });
      expect(await openBackupFile(backup.slice(0, 100), PASSWORD)).toEqual({
        refuse: "BACKUP_UNREADABLE",
      });
      expect(await openBackupFile(new Uint8Array(0), PASSWORD)).toEqual({
        refuse: "BACKUP_UNREADABLE",
      });
    },
    SCRYPT_TIMEOUT_MS,
  );

  it("refuses a short password, counted after normalising, and makes no bytes", async () => {
    let randomCalls = 0;
    const random = (byteCount: number): Uint8Array => {
      randomCalls += 1;
      return new Uint8Array(byteCount);
    };
    const short = "x".repeat(BACKUP_PASSWORD_MIN_LENGTH - 1);
    expect(
      await createBackupFile({ keys: KEYS, password: short, passwordAgain: short, random }),
    ).toEqual({ refuse: "BACKUP_PASSWORD_TOO_SHORT" });
    // Twelve code points that NFKC composes into six: the backup key is derived from the six.
    const composed = "e\u0301".repeat(6);
    expect(
      await createBackupFile({ keys: KEYS, password: composed, passwordAgain: composed, random }),
    ).toEqual({ refuse: "BACKUP_PASSWORD_TOO_SHORT" });
    expect(randomCalls).toBe(0);
  });

  it("refuses two passwords that differ and makes no bytes", async () => {
    const made = await createBackupFile({
      keys: KEYS,
      password: PASSWORD,
      passwordAgain: `${PASSWORD} `,
      random: () => {
        throw new Error("no bytes may be drawn");
      },
    });
    expect(made).toEqual({ refuse: "BACKUP_PASSWORDS_DIFFER" });
  });

  it("names the file after the UTC date", () => {
    expect(backupFileName(Date.UTC(2026, 11, 10, 23, 30))).toBe(
      "payasyouask-keys-2026-12-10.backup",
    );
  });
});
