import { describe, expect, it } from "vitest";
import {
  encodeQuantity,
  readEnum,
  readHash256,
  readHexBytes,
  readOptional,
  readPubkey,
  readRecord,
  readU128,
  readU64,
} from "#src/rpc-decode.ts";
import { FiberRpcError } from "#src/rpc-error.ts";

function caught(run: () => unknown): FiberRpcError {
  try {
    run();
  } catch (error) {
    if (error instanceof FiberRpcError) return error;
    throw error;
  }
  throw new Error("expected a FiberRpcError");
}

const HASH = `0x${"ab".repeat(32)}`;
const PUBKEY = `03${"cd".repeat(32)}`;

describe("readU64 and readU128", () => {
  it("decode lowercase 0x hex quantities to bigint", () => {
    expect(readU128("0x0", "invoice.amount")).toBe(0n);
    expect(readU128("0x5f5e100", "invoice.amount")).toBe(100000000n);
    expect(readU64("0xffffffffffffffff", "expiry")).toBe(2n ** 64n - 1n);
    expect(readU128(`0x${"f".repeat(32)}`, "amount")).toBe(2n ** 128n - 1n);
  });

  it.each([["0x"], ["5"], ["0xzz"], [5], [null], ["-0x1"], [" 0x1"]])(
    "refuse %j naming the path",
    (value) => {
      const error = caught(() => readU128(value, "invoice.amount"));
      expect(error.code).toBe("RPC_INVALID_RESPONSE");
      expect(error.message).toContain("invoice.amount");
    },
  );

  it("refuse a u64 over 16 hex digits and a u128 over 32", () => {
    expect(caught(() => readU64(`0x1${"0".repeat(16)}`, "timestamp")).code).toBe(
      "RPC_INVALID_RESPONSE",
    );
    expect(caught(() => readU128(`0x1${"0".repeat(32)}`, "amount")).code).toBe(
      "RPC_INVALID_RESPONSE",
    );
  });

  it("never put the refused value in the message", () => {
    const secret = `0x${"9".repeat(40)}`;
    expect(caught(() => readU64(secret, "x")).message).not.toContain("9999");
  });
});

describe("readHash256", () => {
  it("accepts 0x and 64 hex digits", () => {
    expect(readHash256(HASH, "payment_hash")).toBe(HASH);
  });

  it.each([[HASH.slice(2)], [`${HASH}00`], [HASH.slice(0, -2)], [`0x${"zz".repeat(32)}`]])(
    "refuses %s",
    (value) => {
      const error = caught(() => readHash256(value, "invoice.data.payment_hash"));
      expect(error.code).toBe("RPC_INVALID_RESPONSE");
      expect(error.message).toContain("invoice.data.payment_hash");
    },
  );
});

describe("readPubkey", () => {
  it("accepts a compressed key as 66 hex digits without 0x", () => {
    expect(readPubkey(PUBKEY, "pubkey")).toBe(PUBKEY);
  });

  it.each([[`0x${PUBKEY}`], [PUBKEY.slice(2)], [`04${"cd".repeat(32)}`]])("refuses %s", (value) => {
    expect(caught(() => readPubkey(value, "pubkey")).code).toBe("RPC_INVALID_RESPONSE");
  });
});

describe("readHexBytes", () => {
  it("accepts 0x and whole bytes, including none", () => {
    expect(readHexBytes("0x", "last_cursor")).toBe("0x");
    expect(readHexBytes("0x00ff", "last_cursor")).toBe("0x00ff");
  });

  it("refuses an odd length or a missing prefix", () => {
    expect(caught(() => readHexBytes("0x0", "last_cursor")).code).toBe("RPC_INVALID_RESPONSE");
    expect(caught(() => readHexBytes("00", "last_cursor")).code).toBe("RPC_INVALID_RESPONSE");
  });
});

describe("readEnum", () => {
  it.each([
    ["status", "Settled", ["Open", "Paid"]],
    ["state.state_name", "Foo", ["ChannelReady"]],
    ["hash_algorithm", "md5", ["ckb_hash", "sha256"]],
  ] as const)("refuses an unknown %s naming the path", (path, value, allowed) => {
    const error = caught(() => readEnum(value, path, allowed));
    expect(error.code).toBe("RPC_INVALID_RESPONSE");
    expect(error.message).toContain(path);
  });

  it("returns a known value", () => {
    expect(readEnum("Paid", "status", ["Open", "Paid"])).toBe("Paid");
  });
});

describe("readRecord and readOptional", () => {
  it("refuse an array or null where an object is expected", () => {
    expect(caught(() => readRecord([], "result")).code).toBe("RPC_INVALID_RESPONSE");
    expect(caught(() => readRecord(null, "result")).code).toBe("RPC_INVALID_RESPONSE");
  });

  it("read an absent or null optional field as undefined", () => {
    const record = readRecord({ a: null }, "result");
    expect(readOptional(record, "a", "result", readU64)).toBeUndefined();
    expect(readOptional(record, "b", "result", readU64)).toBeUndefined();
  });

  it("validate a present optional field with the path", () => {
    const record = readRecord({ a: "nope" }, "result");
    const error = caught(() => readOptional(record, "a", "result", readU64));
    expect(error.code).toBe("RPC_INVALID_RESPONSE");
    expect(error.message).toContain("result.a");
  });
});

describe("encodeQuantity", () => {
  it("encodes a bigint as minimal lowercase 0x hex", () => {
    expect(encodeQuantity(100000000n, "u128", "amount")).toBe("0x5f5e100");
    expect(encodeQuantity(0n, "u64", "expiry")).toBe("0x0");
  });

  it("refuses a negative, an out of range or a non-bigint value", () => {
    expect(caught(() => encodeQuantity(-1n, "u128", "amount")).code).toBe("RPC_INVALID_PARAMS");
    expect(caught(() => encodeQuantity(2n ** 64n, "u64", "expiry")).code).toBe(
      "RPC_INVALID_PARAMS",
    );
    expect(caught(() => encodeQuantity(1.5, "u128", "amount")).code).toBe("RPC_INVALID_PARAMS");
  });
});
