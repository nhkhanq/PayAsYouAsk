import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import {
  formatF402Authorization,
  formatF402Challenge,
  parseF402Challenge,
  verifyF402Authorization,
} from "#src/f402-header.ts";
import { F402InputError, mintF402Token, type F402InputErrorCode } from "#src/f402-token.ts";

const ROOT_KEY = new Uint8Array(32).fill(1);
const TOKEN_ID = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const PREIMAGE = Uint8Array.from({ length: 32 }, (_, i) => 255 - i);
const PREIMAGE_HEX = bytesToHex(PREIMAGE);
const EXPIRES_AT_MS = 1_800_000_000_000;
const INVOICE = "fibt1example0invoice0for0tests";

const FIELDS = {
  paymentHash: sha256(PREIMAGE),
  model: "flux-1.1-pro",
  outputCapTokens: 1,
  priceShannons: 40_000_000n,
  expiresAtMs: EXPIRES_AT_MS,
};
const TOKEN = mintF402Token({ ...FIELDS, tokenId: TOKEN_ID, f402RootKey: ROOT_KEY });

const verify = (authorization: string | undefined): ReturnType<typeof verifyF402Authorization> =>
  verifyF402Authorization({
    authorization,
    f402RootKey: ROOT_KEY,
    nowMs: EXPIRES_AT_MS - 1,
    isTokenUsed: () => false,
  });

const expectInputError = (run: () => unknown, code: F402InputErrorCode): void => {
  let thrown: unknown;
  try {
    run();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(F402InputError);
  expect(thrown).toHaveProperty("code", code);
};

describe("formatF402Challenge", () => {
  it("writes the token and the invoice as quoted parameters of the F402 scheme", () => {
    expect(formatF402Challenge({ token: TOKEN, invoice: INVOICE })).toBe(
      `F402 token="${TOKEN}", invoice="${INVOICE}"`,
    );
  });

  it.each([
    ["an empty invoice", ""],
    ["a double quote", `${INVOICE}"`],
    ["a backslash", `${INVOICE}\\`],
    ["a space", `${INVOICE} x`],
    ["a carriage return", `${INVOICE}\r`],
    ["a line feed", `${INVOICE}\n`],
  ])("throws INVOICE_INVALID for %s", (_, invoice) => {
    expectInputError(() => formatF402Challenge({ token: TOKEN, invoice }), "INVOICE_INVALID");
  });

  it.each([
    ["a colon", `${TOKEN}:`],
    ["uppercase hex", TOKEN.toUpperCase()],
  ])("throws TOKEN_FIELD_INVALID for a token with %s", (_, token) => {
    expectInputError(() => formatF402Challenge({ token, invoice: INVOICE }), "TOKEN_FIELD_INVALID");
  });
});

describe("verifyF402Authorization", () => {
  const grant = { ok: { ...FIELDS, tokenId: bytesToHex(TOKEN_ID) } };

  it("grants a token presented with its preimage", () => {
    expect(verify(`F402 ${TOKEN}:${PREIMAGE_HEX}`)).toEqual(grant);
  });

  it("matches the scheme name in any case", () => {
    expect(verify(`f402 ${TOKEN}:${PREIMAGE_HEX}`)).toEqual(grant);
  });

  it("still grants a proof sent under the scheme's former name, L402", () => {
    expect(verify(`L402 ${TOKEN}:${PREIMAGE_HEX}`)).toEqual(grant);
  });

  it("refuses any other scheme name", () => {
    expect(verify(`X402 ${TOKEN}:${PREIMAGE_HEX}`)).toEqual({ refuse: "TOKEN_MALFORMED" });
  });

  it("passes the token check's refusals through", () => {
    const wrongPreimage = bytesToHex(new Uint8Array(32).fill(9));
    expect(verify(`F402 ${TOKEN}:${wrongPreimage}`)).toEqual({ refuse: "PREIMAGE_MISMATCH" });
  });

  it.each<[string, string | undefined]>([
    ["a missing header", undefined],
    ["an empty header", ""],
    ["another scheme", `Bearer ${TOKEN}`],
    ["the scheme alone", "F402"],
    ["the scheme and a space", "F402 "],
    ["no colon", `F402 ${TOKEN}${PREIMAGE_HEX}`],
    ["two colons", `F402 ${TOKEN}:${PREIMAGE_HEX}:`],
    ["two spaces after the scheme", `F402  ${TOKEN}:${PREIMAGE_HEX}`],
    ["an uppercase token", `F402 ${TOKEN.toUpperCase()}:${PREIMAGE_HEX}`],
    ["an odd-length token", `F402 ${TOKEN.slice(1)}:${PREIMAGE_HEX}`],
    ["a 63-character preimage", `F402 ${TOKEN}:${PREIMAGE_HEX.slice(1)}`],
    ["a 65-character preimage", `F402 ${TOKEN}:${PREIMAGE_HEX}0`],
    ["a 0x-prefixed preimage", `F402 ${TOKEN}:0x${PREIMAGE_HEX}`],
    ["a non-hex preimage", `F402 ${TOKEN}:${PREIMAGE_HEX.slice(1)}g`],
    ["a 513-character header", `F402 ${TOKEN}:${PREIMAGE_HEX}`.padEnd(513, "0")],
  ])("refuses %s as malformed without throwing", (_, authorization) => {
    const result = verify(authorization);
    expect(result).toEqual({ refuse: "TOKEN_MALFORMED" });
    expect(JSON.stringify(result)).toBe('{"refuse":"TOKEN_MALFORMED"}');
  });

  it("throws for a short root key or an invalid time before reading the header", () => {
    const base = { authorization: undefined, isTokenUsed: () => false };
    expectInputError(
      () => verifyF402Authorization({ ...base, f402RootKey: ROOT_KEY.slice(1), nowMs: 0 }),
      "ROOT_KEY_TOO_SHORT",
    );
    expectInputError(
      () => verifyF402Authorization({ ...base, f402RootKey: ROOT_KEY, nowMs: Number.NaN }),
      "NOW_INVALID",
    );
  });

  it("names no secret in its input errors", () => {
    let thrown: unknown;
    try {
      formatF402Challenge({ token: `${TOKEN}:${PREIMAGE_HEX}`, invoice: INVOICE });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(F402InputError);
    const shown = [String(thrown), JSON.stringify(thrown)].join("\n");
    expect(shown).not.toContain(TOKEN);
    expect(shown).not.toContain(PREIMAGE_HEX);
    expect(shown).not.toContain(bytesToHex(ROOT_KEY));
  });
});

describe("parseF402Challenge", () => {
  it("reads the token and the invoice that formatF402Challenge wrote", () => {
    const header = formatF402Challenge({ token: TOKEN, invoice: INVOICE });
    expect(parseF402Challenge(header)).toEqual({ token: TOKEN, invoice: INVOICE });
  });

  it.each<[string, string | null]>([
    ["no header", null],
    ["another scheme", `Bearer token="${TOKEN}", invoice="${INVOICE}"`],
    ["no token", `F402 invoice="${INVOICE}"`],
    ["no invoice", `F402 token="${TOKEN}"`],
    ["an uppercase token", `F402 token="${TOKEN.toUpperCase()}", invoice="${INVOICE}"`],
  ])("returns undefined for %s", (_, header) => {
    expect(parseF402Challenge(header)).toBeUndefined();
  });
});

describe("formatF402Authorization", () => {
  it("writes credentials that verifyF402Authorization grants, from a 0x preimage", () => {
    const authorization = formatF402Authorization({
      token: TOKEN,
      preimageHex: `0x${PREIMAGE_HEX}`,
    });
    expect(verify(authorization)).toEqual({ ok: { ...FIELDS, tokenId: bytesToHex(TOKEN_ID) } });
  });

  it.each([
    ["a short preimage", `0x${PREIMAGE_HEX.slice(2)}`],
    ["a non-hex preimage", `${PREIMAGE_HEX.slice(1)}g`],
  ])("throws PREIMAGE_INVALID for %s", (_, preimageHex) => {
    expectInputError(
      () => formatF402Authorization({ token: TOKEN, preimageHex }),
      "PREIMAGE_INVALID",
    );
  });

  it("throws TOKEN_FIELD_INVALID for a token that is not lowercase hex", () => {
    expectInputError(
      () => formatF402Authorization({ token: "zz", preimageHex: PREIMAGE_HEX }),
      "TOKEN_FIELD_INVALID",
    );
  });
});
