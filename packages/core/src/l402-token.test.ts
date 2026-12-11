import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { constantTimeEqual } from "#src/constant-time-equal.ts";
import {
  checkL402Token,
  L402InputError,
  L402_REFUSAL_CODES,
  mintL402Token,
  readL402TokenPaymentHash,
  type L402InputErrorCode,
} from "#src/l402-token.ts";

// Wraps the real comparison: the spy only sees which bytes reach the helper; results stay real.
vi.mock(import("#src/constant-time-equal.ts"), async (importOriginal) => {
  const actual = await importOriginal();
  return { constantTimeEqual: vi.fn(actual.constantTimeEqual) };
});

const ROOT_KEY = new Uint8Array(32).fill(1);
const OTHER_ROOT_KEY = new Uint8Array(32).fill(2);
const TOKEN_ID = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const PREIMAGE = Uint8Array.from({ length: 32 }, (_, i) => 255 - i);
const WRONG_PREIMAGE = new Uint8Array(32).fill(9);
const PAYMENT_HASH = sha256(PREIMAGE);
const EXPIRES_AT_MS = 1_800_000_000_000;

const FIELDS = {
  paymentHash: PAYMENT_HASH,
  model: "openai/gpt-5.1-mini",
  outputCapTokens: 4096,
  priceShannons: 2_500_000n,
  expiresAtMs: EXPIRES_AT_MS,
};

type MintInput = Parameters<typeof mintL402Token>[0];
type CheckInput = Parameters<typeof checkL402Token>[0];

const mint = (overrides: Partial<MintInput> = {}): string =>
  mintL402Token({ ...FIELDS, tokenId: TOKEN_ID, l402RootKey: ROOT_KEY, ...overrides });

const check = (
  token: string,
  overrides: Partial<CheckInput> = {},
): ReturnType<typeof checkL402Token> =>
  checkL402Token({
    token,
    preimage: PREIMAGE,
    l402RootKey: ROOT_KEY,
    nowMs: EXPIRES_AT_MS - 1,
    isTokenUsed: () => false,
    ...overrides,
  });

const editBytes = (token: string, edit: (bytes: Uint8Array) => Uint8Array): string =>
  bytesToHex(edit(hexToBytes(token)));

const flipBit = (token: string, offset: number): string =>
  editBytes(token, (bytes) => {
    bytes[offset] = (bytes[offset] ?? 0) ^ 0x01;
    return bytes;
  });

const catchInputError = (run: () => unknown): L402InputError => {
  try {
    run();
  } catch (error) {
    if (error instanceof L402InputError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected an L402InputError, nothing was thrown");
};

const expectInputError = (run: () => unknown, code: L402InputErrorCode): void => {
  expect(catchInputError(run).code).toBe(code);
};

beforeEach(() => {
  vi.mocked(constantTimeEqual).mockClear();
});

describe("mintL402Token and checkL402Token", () => {
  it("grants a minted token presented with the right preimage, with every field as minted", () => {
    expect(check(mint())).toEqual({
      ok: { ...FIELDS, tokenId: bytesToHex(TOKEN_ID) },
    });
  });

  it.each([
    ["the lowest price", { priceShannons: 0n }],
    ["the highest u128 price", { priceShannons: 2n ** 128n - 1n }],
    ["an output cap of zero", { outputCapTokens: 0 }],
    ["the highest u32 output cap", { outputCapTokens: 4_294_967_295 }],
    ["a one-character model", { model: "m" }],
    ["a 64-character model", { model: "a".repeat(64) }],
  ])("round-trips %s", (_, overrides) => {
    expect(check(mint(overrides))).toEqual({
      ok: { ...FIELDS, ...overrides, tokenId: bytesToHex(TOKEN_ID) },
    });
  });

  it("mints the same token for the same inputs and another for another token id", () => {
    expect(mint()).toBe(mint());
    expect(mint({ tokenId: new Uint8Array(16).fill(7) })).not.toBe(mint());
  });

  it("writes 110 bytes plus the model, as lowercase hex", () => {
    const token = mint();
    expect(token).toHaveLength(2 * (110 + FIELDS.model.length));
    expect(token).toMatch(/^[0-9a-f]+$/);
  });

  const modelOffset = 78;
  it.each([
    ["token id", 1],
    ["payment hash", 17],
    ["price", 49],
    ["output cap", 65],
    ["expiry", 69],
    ["model", modelOffset],
    ["mac", modelOffset + FIELDS.model.length],
  ])("refuses a token whose %s was changed", (_, offset) => {
    expect(check(flipBit(mint(), offset))).toEqual({ refuse: "TOKEN_SIGNATURE_INVALID" });
  });

  it("refuses a token minted with another root key", () => {
    expect(check(mint({ l402RootKey: OTHER_ROOT_KEY }))).toEqual({
      refuse: "TOKEN_SIGNATURE_INVALID",
    });
  });

  it("refuses a forged token without asking whether its id was used", () => {
    const isTokenUsed = vi.fn(() => true);
    expect(check(mint({ l402RootKey: OTHER_ROOT_KEY }), { isTokenUsed })).toEqual({
      refuse: "TOKEN_SIGNATURE_INVALID",
    });
    expect(isTokenUsed).not.toHaveBeenCalled();
  });

  it("refuses a token at and after its expiry", () => {
    expect(check(mint(), { nowMs: EXPIRES_AT_MS })).toEqual({ refuse: "TOKEN_EXPIRED" });
    expect(check(mint(), { nowMs: EXPIRES_AT_MS + 1 })).toEqual({ refuse: "TOKEN_EXPIRED" });
  });

  it("refuses a token whose preimage does not match the payment hash", () => {
    expect(check(mint(), { preimage: WRONG_PREIMAGE })).toEqual({ refuse: "PREIMAGE_MISMATCH" });
  });

  it("refuses a token whose id was already used, asking about exactly that id", () => {
    const isTokenUsed = vi.fn(() => true);
    expect(check(mint(), { isTokenUsed })).toEqual({ refuse: "TOKEN_REUSED" });
    expect(isTokenUsed).toHaveBeenCalledExactlyOnceWith(bytesToHex(TOKEN_ID));
  });

  it("reports expiry before a wrong preimage, and a wrong preimage before reuse", () => {
    expect(check(mint(), { nowMs: EXPIRES_AT_MS, preimage: WRONG_PREIMAGE })).toEqual({
      refuse: "TOKEN_EXPIRED",
    });
    expect(check(mint(), { preimage: WRONG_PREIMAGE, isTokenUsed: () => true })).toEqual({
      refuse: "PREIMAGE_MISMATCH",
    });
  });

  it.each([
    ["an unknown version", (bytes: Uint8Array) => bytes.with(0, 0x02)],
    ["a model length of zero", (bytes: Uint8Array) => bytes.with(77, 0)],
    ["a model length of 65", (bytes: Uint8Array) => bytes.with(77, 65)],
    ["a trailing byte", (bytes: Uint8Array) => Uint8Array.of(...bytes, 0)],
    ["a missing byte", (bytes: Uint8Array) => bytes.slice(0, -1)],
  ])("refuses as malformed a token with %s", (_, edit) => {
    expect(check(editBytes(mint(), edit))).toEqual({ refuse: "TOKEN_MALFORMED" });
  });

  it.each([
    ["an empty token", ""],
    ["an odd-length token", "abc"],
    ["uppercase hex", "AB".repeat(130)],
    ["a non-hex character", "zz".repeat(130)],
    ["a token too short to hold a model", "01".repeat(110)],
  ])("refuses as malformed %s", (_, token) => {
    expect(check(token)).toEqual({ refuse: "TOKEN_MALFORMED" });
  });

  it("passes the mac and the payment hash through the constant-time comparison", () => {
    const token = mint();
    const bytes = hexToBytes(token);
    const macOffset = modelOffset + FIELDS.model.length;
    expect(check(token)).toHaveProperty("ok");
    expect(vi.mocked(constantTimeEqual).mock.calls).toEqual([
      [hmac(sha256, ROOT_KEY, bytes.slice(0, macOffset)), bytes.slice(macOffset)],
      [sha256(PREIMAGE), PAYMENT_HASH],
    ]);
  });

  it("stops comparing after a forged mac", () => {
    check(mint({ l402RootKey: OTHER_ROOT_KEY }));
    expect(constantTimeEqual).toHaveBeenCalledOnce();
  });
});

describe("mintL402Token input errors", () => {
  it("throws ROOT_KEY_TOO_SHORT for a root key under 32 bytes", () => {
    expectInputError(() => mint({ l402RootKey: new Uint8Array(31).fill(1) }), "ROOT_KEY_TOO_SHORT");
  });

  it.each([15, 17])("throws TOKEN_ID_INVALID for a token id of %i bytes", (length) => {
    expectInputError(() => mint({ tokenId: new Uint8Array(length).fill(3) }), "TOKEN_ID_INVALID");
  });

  it.each([
    ["a 31-byte payment hash", { paymentHash: new Uint8Array(31).fill(4) }],
    ["a negative price", { priceShannons: -1n }],
    ["a price above u128", { priceShannons: 2n ** 128n }],
    ["a negative output cap", { outputCapTokens: -1 }],
    ["an output cap above u32", { outputCapTokens: 2 ** 32 }],
    ["a fractional output cap", { outputCapTokens: 1.5 }],
    ["a negative expiry", { expiresAtMs: -1 }],
    ["an expiry that is not a number", { expiresAtMs: Number.NaN }],
    ["an empty model", { model: "" }],
    ["a 65-character model", { model: "a".repeat(65) }],
    ["a model with a space", { model: "gpt 5" }],
    ["a model with a non-ASCII character", { model: "modèle" }],
  ])("throws TOKEN_FIELD_INVALID for %s", (_, overrides) => {
    expectInputError(() => mint(overrides), "TOKEN_FIELD_INVALID");
  });
});

describe("checkL402Token input errors", () => {
  it("throws ROOT_KEY_TOO_SHORT for a root key under 32 bytes", () => {
    expectInputError(
      () => check(mint(), { l402RootKey: new Uint8Array(31).fill(1) }),
      "ROOT_KEY_TOO_SHORT",
    );
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, 1.5])(
    "throws NOW_INVALID for now = %d",
    (nowMs) => {
      expectInputError(() => check(mint(), { nowMs }), "NOW_INVALID");
    },
  );
});

describe("secrets in errors", () => {
  const token = mint();
  const secrets = [
    bytesToHex(ROOT_KEY),
    bytesToHex(TOKEN_ID),
    bytesToHex(PREIMAGE),
    bytesToHex(PAYMENT_HASH),
    token,
  ];

  it("returns refusals that carry nothing but their code", () => {
    const refusals = [
      check(flipBit(token, 1)),
      check(token, { nowMs: EXPIRES_AT_MS }),
      check(token, { preimage: WRONG_PREIMAGE }),
      check(token, { isTokenUsed: () => true }),
      check(token.slice(0, -2)),
    ];
    expect(refusals.map((refusal) => JSON.stringify(refusal))).toEqual([
      '{"refuse":"TOKEN_SIGNATURE_INVALID"}',
      '{"refuse":"TOKEN_EXPIRED"}',
      '{"refuse":"PREIMAGE_MISMATCH"}',
      '{"refuse":"TOKEN_REUSED"}',
      '{"refuse":"TOKEN_MALFORMED"}',
    ]);
    expect(refusals.map((refusal) => ("refuse" in refusal ? refusal.refuse : "")).sort()).toEqual(
      [...L402_REFUSAL_CODES].sort(),
    );
  });

  it.each<[string, () => unknown]>([
    ["a short root key", () => mint({ l402RootKey: ROOT_KEY.slice(1) })],
    ["a short token id", () => mint({ tokenId: TOKEN_ID.slice(1) })],
    ["a short payment hash", () => mint({ paymentHash: PAYMENT_HASH.slice(1) })],
    ["a bad model", () => mint({ model: `${bytesToHex(PREIMAGE)} ` })],
    ["a short root key at check", () => check(token, { l402RootKey: ROOT_KEY.slice(1) })],
    ["an invalid now", () => check(token, { nowMs: Number.NaN })],
  ])("throws for %s without any secret in the error", (_, run) => {
    const error = catchInputError(run);
    const shown = [error.message, String(error), JSON.stringify(error)];
    for (const text of shown) {
      for (const secret of secrets) {
        expect(text).not.toContain(secret);
      }
    }
    expect(error.cause).toBeUndefined();
  });
});

describe("readL402TokenPaymentHash", () => {
  it("reads the payment hash a token names, with Fiber's 0x", () => {
    const token = mintL402Token({ ...FIELDS, tokenId: TOKEN_ID, l402RootKey: ROOT_KEY });
    expect(readL402TokenPaymentHash(token)).toBe(`0x${bytesToHex(PAYMENT_HASH)}`);
  });

  it("returns undefined for a token that is not one", () => {
    expect(readL402TokenPaymentHash("zz")).toBeUndefined();
  });
});
