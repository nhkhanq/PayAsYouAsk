// The downloaded backup file: the reviewed v1 key-backup format, with a password policy on top.
import {
  decryptKeyBackup,
  encryptKeyBackup,
  KEY_BACKUP_NONCE_BYTES,
  KEY_BACKUP_SALT_BYTES,
  type KeyBackupCheck,
  type NodeKeys,
} from "@payasyouask/core";

export const BACKUP_PASSWORD_MIN_LENGTH = 12;
export const BACKUP_FILE_TYPE = "application/octet-stream";

export type BackupPasswordRefusalCode = "BACKUP_PASSWORD_TOO_SHORT" | "BACKUP_PASSWORDS_DIFFER";

export type CreateBackupFileInput = {
  readonly keys: NodeKeys;
  readonly password: string;
  readonly passwordAgain: string;
  readonly random?: (byteCount: number) => Uint8Array;
};

const randomBytes = (byteCount: number): Uint8Array =>
  crypto.getRandomValues(new Uint8Array(byteCount));

// Measured on the NFKC form, as the backup key is derived from it.
const normalised = (password: string): string => password.normalize("NFKC");

export async function createBackupFile(
  input: CreateBackupFileInput,
): Promise<{ readonly ok: Uint8Array } | { readonly refuse: BackupPasswordRefusalCode }> {
  const { keys, random = randomBytes } = input;
  const password = normalised(input.password);
  if (Array.from(password).length < BACKUP_PASSWORD_MIN_LENGTH) {
    return { refuse: "BACKUP_PASSWORD_TOO_SHORT" };
  }
  if (password !== normalised(input.passwordAgain)) return { refuse: "BACKUP_PASSWORDS_DIFFER" };
  const salt = random(KEY_BACKUP_SALT_BYTES);
  const nonce = random(KEY_BACKUP_NONCE_BYTES);
  return { ok: await encryptKeyBackup({ keys, password, salt, nonce }) };
}

export function openBackupFile(bytes: Uint8Array, password: string): Promise<KeyBackupCheck> {
  return decryptKeyBackup({ backup: bytes, password });
}

export function backupFileName(nowMs: number): string {
  return `payasyouask-keys-${new Date(nowMs).toISOString().slice(0, 10)}.backup`;
}
