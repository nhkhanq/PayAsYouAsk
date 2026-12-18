import { randomBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import {
  formatVoucherCode,
  generateVoucherCode,
  parseVoucherCode,
  VOUCHER_BYTES,
  VOUCHER_PREFIX,
  VoucherInputError,
} from "#src/voucher-code.ts";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ZERO_CODE = "PAYA-0000-0000-0000-0000-0000-0000-0000";
const FULL_CODE = "PAYA-7ZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZ0A";
const SEQUENCE_CODE = "PAYA-0004-1061-050R-3GG2-8A1C-60T3-GF0C";
const SEQUENCE_BYTES = Uint8Array.from({ length: VOUCHER_BYTES }, (_, index) => index);

function randomCodes(count: number): string[] {
  return Array.from({ length: count }, () => formatVoucherCode(randomBytes(VOUCHER_BYTES)));
}

function symbolsOf(code: string): number[] {
  return code
    .slice(VOUCHER_PREFIX.length)
    .replaceAll("-", "")
    .split("")
    .map((c) => ALPHABET.indexOf(c));
}

function codeOf(symbols: readonly number[]): string {
  return `${VOUCHER_PREFIX}${symbols.map((s) => ALPHABET.charAt(s)).join("")}`;
}

// The documented rule, written again here so the tests do not lean on the implementation.
function weightedSum(symbols: readonly number[]): number {
  return symbols.reduce((sum, symbol, index) => sum + (index + 1) * symbol, 0);
}

function withValidCheck(payload: readonly number[]): number[] {
  for (let first = 0; first < 32; first++) {
    for (let second = 0; second < 32; second++) {
      const symbols = [...payload, first, second];
      if (weightedSum(symbols) % 37 === 0) return symbols;
    }
  }
  throw new Error("no check symbols");
}

function thrownCode(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof VoucherInputError ? error.code : undefined;
  }
  return undefined;
}

function toBytes(parsed: ReturnType<typeof parseVoucherCode>): Uint8Array {
  if (!("ok" in parsed)) throw new Error(`refused: ${parsed.refuse}`);
  return parsed.ok;
}

describe("formatVoucherCode", () => {
  it("writes known vectors with their checksum", () => {
    expect(formatVoucherCode(new Uint8Array(VOUCHER_BYTES))).toBe(ZERO_CODE);
    expect(formatVoucherCode(new Uint8Array(VOUCHER_BYTES).fill(0xff))).toBe(FULL_CODE);
    expect(formatVoucherCode(SEQUENCE_BYTES)).toBe(SEQUENCE_CODE);
  });

  it("writes the prefix and seven groups of four characters", () => {
    for (const code of randomCodes(200)) {
      expect(code).toMatch(/^PAYA(-[0-9A-HJKMNP-TV-Z]{4}){7}$/);
    }
  });

  it("makes every code satisfy the documented checksum rule", () => {
    for (const code of randomCodes(500)) {
      expect(weightedSum(symbolsOf(code)) % 37).toBe(0);
    }
  });

  it("throws a coded error unless given exactly 16 bytes", () => {
    for (const bad of [
      new Uint8Array(15),
      new Uint8Array(17),
      [1, 2, 3] as unknown as Uint8Array,
    ]) {
      expect(() => formatVoucherCode(bad)).toThrow(VoucherInputError);
      expect(thrownCode(() => formatVoucherCode(bad))).toBe("VOUCHER_BYTES_LENGTH_INVALID");
    }
  });
});

describe("parseVoucherCode", () => {
  it("returns the same bytes that were formatted, for random inputs", () => {
    for (let i = 0; i < 2000; i++) {
      const bytes = randomBytes(VOUCHER_BYTES);
      expect(toBytes(parseVoucherCode(formatVoucherCode(bytes)))).toEqual(bytes);
    }
  });

  it("reads the known vectors", () => {
    expect(toBytes(parseVoucherCode(SEQUENCE_CODE))).toEqual(SEQUENCE_BYTES);
    expect(toBytes(parseVoucherCode(FULL_CODE))).toEqual(new Uint8Array(VOUCHER_BYTES).fill(0xff));
  });

  it("accepts lower case, spaces, tabs, newlines and missing dashes", () => {
    const expected = SEQUENCE_BYTES;
    const spelled = [
      SEQUENCE_CODE.toLowerCase(),
      SEQUENCE_CODE.replaceAll("-", " "),
      `  ${SEQUENCE_CODE}  `,
      SEQUENCE_CODE.replaceAll("-", ""),
      SEQUENCE_CODE.replaceAll("-", "\t"),
      SEQUENCE_CODE.replaceAll("-", "\n"),
      "paya 0004 1061 050r 3gg2 8a1c 60t3 gf0c",
    ];
    for (const text of spelled) expect(toBytes(parseVoucherCode(text))).toEqual(expected);
  });

  it("reads O as 0 and I and L as 1", () => {
    const zeroWithLetters = "PAYA-OOOO-OOOO-OOOO-OOOO-OOOO-OOOO-OOOO";
    expect(toBytes(parseVoucherCode(zeroWithLetters))).toEqual(new Uint8Array(VOUCHER_BYTES));

    const code = formatVoucherCode(SEQUENCE_BYTES);
    const aliased = code.replaceAll("1", "I").replace("0004", "OOO4").replace("60T3", "6OT3");
    expect(aliased).not.toBe(code);
    expect(toBytes(parseVoucherCode(aliased))).toEqual(SEQUENCE_BYTES);
    expect(toBytes(parseVoucherCode(code.replaceAll("1", "L")))).toEqual(SEQUENCE_BYTES);
  });

  it("refuses every single-character typo with VOUCHER_CHECKSUM_INVALID", () => {
    for (const code of randomCodes(200)) {
      const symbols = symbolsOf(code);
      for (let position = 0; position < symbols.length; position++) {
        for (let other = 0; other < 32; other++) {
          if (other === symbols[position]) continue;
          const typo = symbols.with(position, other);
          expect(parseVoucherCode(codeOf(typo))).toEqual({ refuse: "VOUCHER_CHECKSUM_INVALID" });
        }
      }
    }
  });

  it("refuses every swap of two different adjacent characters with VOUCHER_CHECKSUM_INVALID", () => {
    for (const code of randomCodes(200)) {
      const symbols = symbolsOf(code);
      for (let position = 0; position < symbols.length - 1; position++) {
        const first = symbols[position] ?? 0;
        const second = symbols[position + 1] ?? 0;
        const swapped = symbols.with(position, second).with(position + 1, first);
        if (first === second) {
          expect(toBytes(parseVoucherCode(codeOf(swapped)))).toEqual(
            toBytes(parseVoucherCode(code)),
          );
        } else {
          expect(parseVoucherCode(codeOf(swapped))).toEqual({
            refuse: "VOUCHER_CHECKSUM_INVALID",
          });
        }
      }
    }
  });

  it("refuses a code of the wrong shape with VOUCHER_FORMAT_INVALID", () => {
    const body = SEQUENCE_CODE.slice(VOUCHER_PREFIX.length + 1);
    const refused = [
      42 as unknown as string,
      undefined as unknown as string,
      "",
      `SIP-${body}`,
      body,
      SEQUENCE_CODE.slice(0, -1),
      `${SEQUENCE_CODE}0`,
      SEQUENCE_CODE.replace("0004", "U004"),
      SEQUENCE_CODE.replace("0004", "!004"),
      SEQUENCE_CODE.replace("050R", "050ß"),
      SEQUENCE_CODE.replace("1061", "ı061"),
      SEQUENCE_CODE.replace("8A1C", "8AſC"),
    ];
    for (const input of refused) {
      expect(parseVoucherCode(input)).toEqual({ refuse: "VOUCHER_FORMAT_INVALID" });
    }
  });

  it("refuses non-zero padding bits even when the checksum holds", () => {
    const payload = Array.from({ length: 26 }, () => 0).with(0, 8);
    const handMade = codeOf(withValidCheck(payload));
    expect(weightedSum(symbolsOf(handMade)) % 37).toBe(0);
    expect(parseVoucherCode(handMade)).toEqual({ refuse: "VOUCHER_FORMAT_INVALID" });
  });

  it("returns only a code in a refusal, never the input", () => {
    const input = SEQUENCE_CODE.replace("0004", "0005");
    const result = parseVoucherCode(input);
    expect(result).toEqual({ refuse: "VOUCHER_CHECKSUM_INVALID" });
    expect(JSON.stringify(result)).not.toContain("0005");
  });

  it("returns a copy of the bytes", () => {
    const first = toBytes(parseVoucherCode(SEQUENCE_CODE));
    first.fill(9);
    expect(toBytes(parseVoucherCode(SEQUENCE_CODE))).toEqual(SEQUENCE_BYTES);
  });
});

describe("generateVoucherCode", () => {
  it("asks the random source for 16 bytes and formats them", () => {
    const sizes: number[] = [];
    const code = generateVoucherCode((size) => {
      sizes.push(size);
      return SEQUENCE_BYTES;
    });
    expect(sizes).toEqual([16]);
    expect(code).toBe(SEQUENCE_CODE);
  });

  it("throws a coded error when the source returns the wrong length", () => {
    const sources = [
      () => new Uint8Array(15),
      () => new Uint8Array(17),
      () => [1, 2, 3] as unknown as Uint8Array,
    ];
    for (const source of sources) {
      expect(() => generateVoucherCode(source)).toThrow(VoucherInputError);
      expect(thrownCode(() => generateVoucherCode(source))).toBe("VOUCHER_RANDOM_BYTES_INVALID");
    }
  });

  it("produces no duplicate in 100,000 codes", { timeout: 30_000 }, () => {
    const codes = new Set<string>();
    for (let i = 0; i < 100_000; i++) codes.add(generateVoucherCode(randomBytes));
    expect(codes.size).toBe(100_000);
  });
});
