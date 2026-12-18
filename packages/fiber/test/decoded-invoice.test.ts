import { describe, expect, it } from "vitest";
import { toDecodedInvoice } from "#src/decoded-invoice.ts";
import { FiberRpcError } from "#src/rpc-error.ts";
import type { CkbInvoice } from "#src/rpc-types.ts";

const PAYEE = "031aadb710dd3404a2ef116c95a655517e9ed6312a56b2d20b3ed4a900802f253f";

// The invoice of the recorded sha256 new_invoice reply, as the client decodes it.
const RECORDED: CkbInvoice = {
  currency: "Fibd",
  amount: 100000000n,
  signature: undefined,
  data: {
    timestamp: 0x1a242cbe930n,
    payment_hash: "0x9f72ea0cf49536e3c66c787f705186df9a4378083753ae9536d65b3ad7fcddc4",
    attrs: [
      { description: "fixture" },
      { expiry_time: 3600n },
      { final_htlc_minimum_expiry_delta: 9600000n },
      { hash_algorithm: "sha256" },
      { payee_public_key: PAYEE },
    ],
  },
};

describe("toDecodedInvoice", () => {
  it("converts a recorded invoice to shannons, milliseconds and seconds", () => {
    expect(toDecodedInvoice(RECORDED)).toEqual({
      currency: "Fibd",
      amountShannons: 100000000n,
      payeePublicKey: PAYEE,
      udtScript: undefined,
      createdAtMs: 0x1a242cbe930,
      expirySec: 3600,
    });
  });

  it("leaves the amount and the expiry undefined when the invoice has none", () => {
    const decoded = toDecodedInvoice({
      ...RECORDED,
      amount: undefined,
      data: { ...RECORDED.data, attrs: [] },
    });

    expect(decoded.amountShannons).toBeUndefined();
    expect(decoded.expirySec).toBeUndefined();
    expect(decoded.payeePublicKey).toBeUndefined();
  });

  it("carries the udt script of a token invoice", () => {
    const decoded = toDecodedInvoice({
      ...RECORDED,
      data: { ...RECORDED.data, attrs: [{ udt_script: "0x5500" }] },
    });

    expect(decoded.udtScript).toBe("0x5500");
  });

  it("refuses a timestamp above the largest safe integer", () => {
    const run = (): unknown =>
      toDecodedInvoice({
        ...RECORDED,
        data: { ...RECORDED.data, timestamp: BigInt(Number.MAX_SAFE_INTEGER) + 1n },
      });

    expect(run).toThrow(FiberRpcError);
    expect(run).toThrow(expect.objectContaining({ code: "RPC_INVALID_RESPONSE" }));
  });
});
