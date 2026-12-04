import type { DecodedInvoice } from "@payasyouask/core";
import { FiberRpcError } from "#src/rpc-error.ts";
import type { CkbInvoice } from "#src/rpc-types.ts";

function toSafeNumber(value: bigint, path: string): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new FiberRpcError("RPC_INVALID_RESPONSE", `${path}: expected a safe integer`);
  }
  return Number(value);
}

export function toDecodedInvoice(invoice: CkbInvoice): DecodedInvoice {
  let payeePublicKey: string | undefined;
  let udtScript: string | undefined;
  let expirySec: number | undefined;
  for (const attribute of invoice.data.attrs) {
    if ("payee_public_key" in attribute) payeePublicKey = attribute.payee_public_key;
    if ("udt_script" in attribute) udtScript = attribute.udt_script;
    if ("expiry_time" in attribute) {
      expirySec = toSafeNumber(attribute.expiry_time, "invoice.data.attrs.expiry_time");
    }
  }
  return {
    currency: invoice.currency,
    amountShannons: invoice.amount,
    payeePublicKey,
    udtScript,
    createdAtMs: toSafeNumber(invoice.data.timestamp, "invoice.data.timestamp"),
    expirySec,
  };
}
