import { formatVoucherCode, VOUCHER_BYTES } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import { createLogger } from "#src/logging/logger.ts";

const CODE = formatVoucherCode(Uint8Array.from({ length: VOUCHER_BYTES }, (_, i) => i * 7));
const COMPACT = CODE.replaceAll("-", "");
const BODY = CODE.slice("PAYA-".length);

function capture(secrets: readonly string[] = []) {
  const lines: string[] = [];
  const logger = createLogger({
    secrets,
    write: (line) => lines.push(line),
    now: () => new Date(0),
  });
  return { lines, logger };
}

describe("createLogger", () => {
  it("writes one JSON line with time, level, message and fields, bigints as strings", () => {
    const { lines, logger } = capture();
    logger.child({ requestId: "r1" }).info("voucher redeemed", { amountShannons: 5n });
    expect(JSON.parse(lines[0] ?? "")).toEqual({
      time: "1970-01-01T00:00:00.000Z",
      level: "info",
      msg: "voucher redeemed",
      requestId: "r1",
      amountShannons: "5",
    });
  });

  it.each([
    ["dashed", CODE],
    ["lower case", CODE.toLowerCase()],
    ["without dashes", COMPACT],
    ["spaced", CODE.replaceAll("-", " ")],
    ["without its prefix", BODY],
  ])("redacts a voucher code written %s wherever it appears", (_form, written) => {
    const { lines, logger } = capture();
    logger.info(`code ${written}`, {
      field: written,
      nested: { deeper: [written] },
      error: new Error(`bad ${written}`),
    });
    const line = lines[0] ?? "";
    expect(line).not.toContain(written);
    expect(line.toUpperCase()).not.toContain(COMPACT.slice(4));
    expect(line).toContain("[redacted]");
  });

  it("redacts configured secrets", () => {
    const { lines, logger } = capture(["operator-token-0123456789-abcdefghij"]);
    logger.warn("auth", { header: "Bearer operator-token-0123456789-abcdefghij" });
    expect(lines[0]).not.toContain("operator-token-0123456789-abcdefghij");
  });

  it("keeps an address and a transaction hash readable", () => {
    const { lines, logger } = capture();
    const txHash = `0x${"ab".repeat(32)}`;
    logger.info("sent", {
      txHash,
      address: "ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xws",
    });
    expect(lines[0]).toContain(txHash);
    expect(lines[0]).toContain("ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xws");
  });
});
