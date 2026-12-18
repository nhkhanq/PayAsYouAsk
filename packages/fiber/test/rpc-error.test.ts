import { describe, expect, it } from "vitest";
import {
  FIBER_RPC_ERROR_CODES,
  FiberRpcError,
  isOutcomeUnknown,
  OUTCOME_UNKNOWN_CODES,
} from "#src/rpc-error.ts";

describe("FiberRpcError", () => {
  it("carries its stable code, the node's code and the original cause", () => {
    const cause = new TypeError("fetch failed");
    const error = new FiberRpcError("RPC_ERROR", "invoice not found", { rpcCode: -32000, cause });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("FiberRpcError");
    expect(error.code).toBe("RPC_ERROR");
    expect(error.rpcCode).toBe(-32000);
    expect(error.cause).toBe(cause);
    expect(error.message).toBe("invoice not found");
  });

  it("has no node code and no cause when none is given", () => {
    const error = new FiberRpcError("RPC_INVALID_PARAMS", "amount: expected a u128");

    expect(error.rpcCode).toBeUndefined();
    expect(error.cause).toBeUndefined();
  });

  it("lists every code once", () => {
    expect(new Set(FIBER_RPC_ERROR_CODES).size).toBe(FIBER_RPC_ERROR_CODES.length);
  });

  it.each(FIBER_RPC_ERROR_CODES)("says whether %s leaves the outcome unknown", (code) => {
    const isUnknown = ["RPC_TIMEOUT", "RPC_NETWORK", "RPC_HTTP_STATUS", "RPC_INVALID_RESPONSE"];
    expect(isOutcomeUnknown(new FiberRpcError(code, "x"))).toBe(isUnknown.includes(code));
    expect(OUTCOME_UNKNOWN_CODES.includes(code)).toBe(isUnknown.includes(code));
  });

  it("does not call an error that is not a FiberRpcError unknown", () => {
    expect(isOutcomeUnknown(new Error("x"))).toBe(false);
  });
});
