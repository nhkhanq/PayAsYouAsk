import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  decryptKeyBackup,
  encryptKeyBackup,
  KEY_BACKUP_BYTES,
  KEY_BACKUP_REFUSAL_CODES,
  KEY_BACKUP_SCRYPT_PARAMS,
  KeyBackupInputError,
  type KeyBackupInputErrorCode,
  type NodeKeys,
} from "#src/key-backup.ts";

// Real scrypt at the real parameters (about 1 s a call), memoised so repeated inputs run once.
vi.mock(import("@noble/hashes/scrypt.js"), async (importOriginal) => {
  const actual = await importOriginal();
  const cache = new Map<string, Uint8Array>();
  return {
    ...actual,
    scryptAsync: vi.fn(async (...args: Parameters<typeof actual.scryptAsync>) => {
      const [password, salt, opts] = args;
      const toHex = (v: string | Uint8Array): string =>
        bytesToHex(typeof v === "string" ? utf8ToBytes(v) : v);
      const id = `${toHex(password)}|${toHex(salt)}|${JSON.stringify(opts)}`;
      let derived = cache.get(id);
      if (derived === undefined) {
        derived = await actual.scryptAsync(...args);
        cache.set(id, derived.slice());
      }
      return derived.slice();
    }),
  };
});

const SCRYPT_TIMEOUT_MS = 30_000;
const NODE_KEY = new Uint8Array(32).fill(0x11);
const CKB_KEY = new Uint8Array(32).fill(0x22);
const KEYS: NodeKeys = { nodeKey: NODE_KEY, ckbKey: CKB_KEY };
const PASSWORD = "correct horse";
const SALT = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const OTHER_SALT = new Uint8Array(16).fill(0x77);
const NONCE = Uint8Array.from({ length: 24 }, (_, i) => 0x40 + i);
const SECP256K1_ORDER_HEX = "fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141";
const ORDER_MINUS_ONE_HEX = "fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364140";
const KNOWN_ANSWER_HEX =
  "5041594b010102030405060708090a0b0c0d0e0f10404142434445464748494a4b4c4d4e4f5051525354555657" +
  "ba811463faa57228e062a4914451f9ad2f38e0b2e6f1c7e71cbe012856e10275b6293c670ae3a77d0ed1e79fd6" +
  "6e015b7805c2f0390ad00ad9b51bc1cfd95d05bbc53f773c19666f366fe3aaedb43f70";

type EncryptInput = Parameters<typeof encryptKeyBackup>[0];

const encrypt = (overrides: Partial<EncryptInput> = {}): Promise<Uint8Array> =>
  encryptKeyBackup({ keys: KEYS, password: PASSWORD, salt: SALT, nonce: NONCE, ...overrides });

const withByteFlipped = (bytes: Uint8Array, index: number): Uint8Array => {
  const copy = bytes.slice();
  copy[index] = (copy[index] ?? 0) ^ 0x01;
  return copy;
};

const sealWithPrimitives = async (plaintext: Uint8Array): Promise<Uint8Array> => {
  const header = new Uint8Array(45);
  header.set(utf8ToBytes("PAYK"), 0);
  header[4] = 1;
  header.set(SALT, 5);
  header.set(NONCE, 21);
  const key = await scryptAsync(utf8ToBytes(PASSWORD), SALT, {
    N: 2 ** 17,
    r: 8,
    p: 1,
    dkLen: 32,
  });
  const sealed = xchacha20poly1305(key, NONCE, header).encrypt(plaintext);
  const file = new Uint8Array(header.length + sealed.length);
  file.set(header, 0);
  file.set(sealed, header.length);
  return file;
};

const containsSubsequence = (haystack: Uint8Array, needle: Uint8Array): boolean => {
  for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    if (needle.every((byte, i) => haystack[start + i] === byte)) return true;
  }
  return false;
};

const expectInputError = async (
  input: Partial<EncryptInput>,
  code: KeyBackupInputErrorCode,
): Promise<void> => {
  const failure = await encrypt(input).then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(KeyBackupInputError);
  expect((failure as KeyBackupInputError).code).toBe(code);
};

describe("key backup", { timeout: SCRYPT_TIMEOUT_MS }, () => {
  let backup: Uint8Array;

  beforeAll(async () => {
    backup = await encrypt();
  }, SCRYPT_TIMEOUT_MS);

  it("restores the same node key and CKB key with the right password", async () => {
    const check = await decryptKeyBackup({ backup, password: PASSWORD });
    expect(check).toEqual({ ok: { nodeKey: NODE_KEY, ckbKey: CKB_KEY } });
  });

  it("derives the key with scrypt N=2^17, r=8, p=1 into 32 bytes", async () => {
    await decryptKeyBackup({ backup, password: PASSWORD });
    expect(KEY_BACKUP_SCRYPT_PARAMS).toEqual({ N: 2 ** 17, r: 8, p: 1, dkLen: 32 });
    expect(vi.mocked(scryptAsync)).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      SALT,
      expect.objectContaining({ N: 2 ** 17, r: 8, p: 1, dkLen: 32 }),
    );
  });

  it("matches a fixed known answer, built the same way from the primitives", async () => {
    expect(bytesToHex(backup)).toBe(KNOWN_ANSWER_HEX);
    const plaintext = new Uint8Array(64);
    plaintext.set(NODE_KEY, 0);
    plaintext.set(CKB_KEY, 32);
    expect(bytesToHex(await sealWithPrimitives(plaintext))).toBe(KNOWN_ANSWER_HEX);
  });

  it("accepts the same password typed in another Unicode normal form", async () => {
    const nfc = "café";
    const nfd = "café";
    const accented = await encrypt({ password: nfc });
    const check = await decryptKeyBackup({ backup: accented, password: nfd });
    expect(check).toEqual({ ok: KEYS });
  });

  it("accepts a password that matches only after compatibility normalisation", async () => {
    const ligature = await encrypt({ password: "\ufb01x" });
    const check = await decryptKeyBackup({ backup: ligature, password: "fix" });
    expect(check).toEqual({ ok: KEYS });
  });

  it("refuses a wrong password as BACKUP_UNREADABLE", async () => {
    const check = await decryptKeyBackup({ backup, password: "wrong horse" });
    expect(check).toEqual({ refuse: "BACKUP_UNREADABLE" });
  });

  it.each([
    ["magic", 0],
    ["salt", 5],
    ["nonce", 21],
    ["ciphertext", 45],
    ["tag", 124],
  ])("refuses a file with one %s byte changed as BACKUP_UNREADABLE", async (_region, index) => {
    const check = await decryptKeyBackup({
      backup: withByteFlipped(backup, index),
      password: PASSWORD,
    });
    expect(check).toEqual({ refuse: "BACKUP_UNREADABLE" });
  });

  it("refuses a truncated, extended or empty file as BACKUP_UNREADABLE", async () => {
    const extended = new Uint8Array(KEY_BACKUP_BYTES + 1);
    extended.set(backup, 0);
    for (const file of [backup.slice(0, -1), extended, new Uint8Array(0), backup.slice(0, 4)]) {
      expect(await decryptKeyBackup({ backup: file, password: PASSWORD })).toEqual({
        refuse: "BACKUP_UNREADABLE",
      });
    }
  });

  it.each([0x00, 0x02, 0xff])(
    "refuses format version %i as BACKUP_VERSION_UNSUPPORTED",
    async (version) => {
      const file = backup.slice();
      file[4] = version;
      const check = await decryptKeyBackup({ backup: file, password: PASSWORD });
      expect(check).toEqual({ refuse: "BACKUP_VERSION_UNSUPPORTED" });
    },
  );

  it("refuses an authentic file whose decrypted key is not a valid secret key", async () => {
    const zeroNodeKey = new Uint8Array(64);
    zeroNodeKey.set(CKB_KEY, 32);
    const file = await sealWithPrimitives(zeroNodeKey);
    const check = await decryptKeyBackup({ backup: file, password: PASSWORD });
    expect(check).toEqual({ refuse: "BACKUP_UNREADABLE" });
  });

  it("writes no plaintext key or password into the file", () => {
    const fileHex = bytesToHex(backup);
    for (const key of [NODE_KEY, CKB_KEY]) {
      expect(containsSubsequence(backup, key)).toBe(false);
      for (let start = 0; start + 8 <= key.length; start += 1) {
        expect(containsSubsequence(backup, key.subarray(start, start + 8))).toBe(false);
      }
      expect(fileHex).not.toContain(bytesToHex(key));
    }
    expect(containsSubsequence(backup, utf8ToBytes(PASSWORD))).toBe(false);
  });

  it("writes a fixed-size file: magic, version, then salt and nonce in the clear", () => {
    expect(backup.length).toBe(KEY_BACKUP_BYTES);
    expect(bytesToHex(backup.subarray(0, 5))).toBe(`${bytesToHex(utf8ToBytes("PAYK"))}01`);
    expect(backup.subarray(5, 21)).toEqual(SALT);
    expect(backup.subarray(21, 45)).toEqual(NONCE);
  });

  it("gives different ciphertexts for different salts", async () => {
    const other = await encrypt({ salt: OTHER_SALT });
    expect(bytesToHex(other.subarray(45))).not.toBe(bytesToHex(backup.subarray(45)));
  });

  it("does not change the caller's keys", () => {
    expect(NODE_KEY).toEqual(new Uint8Array(32).fill(0x11));
    expect(CKB_KEY).toEqual(new Uint8Array(32).fill(0x22));
  });

  it("names exactly two refusal codes", () => {
    expect(KEY_BACKUP_REFUSAL_CODES).toEqual(["BACKUP_UNREADABLE", "BACKUP_VERSION_UNSUPPORTED"]);
  });

  it.each<[string, Partial<EncryptInput>, KeyBackupInputErrorCode]>([
    ["an empty password", { password: "" }, "BACKUP_PASSWORD_EMPTY"],
    ["a 15-byte salt", { salt: new Uint8Array(15) }, "BACKUP_SALT_INVALID"],
    ["a 12-byte nonce", { nonce: new Uint8Array(12) }, "BACKUP_NONCE_INVALID"],
    [
      "a 31-byte key",
      { keys: { ...KEYS, nodeKey: new Uint8Array(31).fill(1) } },
      "BACKUP_KEY_INVALID",
    ],
    ["a zero key", { keys: { ...KEYS, ckbKey: new Uint8Array(32) } }, "BACKUP_KEY_INVALID"],
    [
      "a key equal to the group order",
      { keys: { ...KEYS, nodeKey: hexToBytes(SECP256K1_ORDER_HEX) } },
      "BACKUP_KEY_INVALID",
    ],
    [
      "a key of 2^256 - 1",
      { keys: { ...KEYS, ckbKey: new Uint8Array(32).fill(0xff) } },
      "BACKUP_KEY_INVALID",
    ],
  ])("refuses to encrypt %s", async (_case, input, code) => {
    await expectInputError(input, code);
  });

  it("accepts the smallest and largest valid secret keys", async () => {
    const one = new Uint8Array(32);
    one[31] = 1;
    const edges: NodeKeys = { nodeKey: one, ckbKey: hexToBytes(ORDER_MINUS_ONE_HEX) };
    const file = await encrypt({ keys: edges });
    expect(await decryptKeyBackup({ backup: file, password: PASSWORD })).toEqual({ ok: edges });
  });
});
