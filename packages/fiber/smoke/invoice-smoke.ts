// Prints identifiers and statuses only: never the invoice address or a preimage.
import process from "node:process";
import type { FiberCurrency } from "@payasyouask/core";
import { createFiberRpcClient } from "#src/fiber-rpc-client.ts";
import { FiberRpcError } from "#src/rpc-error.ts";

const CURRENCIES: readonly FiberCurrency[] = ["Fibb", "Fibt", "Fibd"];
const SMOKE_AMOUNT_SHANNONS = 100_000_000n;
const SMOKE_EXPIRY_SEC = 600n;
const PREIMAGE_BYTES = 32;

function readCurrency(value: string | undefined): FiberCurrency {
  const currency = CURRENCIES.find((candidate) => candidate === value);
  if (currency === undefined) throw new Error("FIBER_CURRENCY must be Fibb, Fibt or Fibd");
  return currency;
}

function randomPreimage(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(PREIMAGE_BYTES));
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

async function main(): Promise<void> {
  const url = process.env.FIBER_RPC_URL;
  if (url === undefined || url === "") throw new Error("FIBER_RPC_URL is not set");
  const authToken = process.env.FIBER_RPC_TOKEN;
  const currency = readCurrency(process.env.FIBER_CURRENCY);
  const client = createFiberRpcClient(
    authToken === undefined || authToken === "" ? { url } : { url, authToken },
  );

  const info = await client.nodeInfo();
  console.log(`node_info version=${info.version} pubkey=${info.pubkey}`);

  const created = await client.newInvoice({
    amount: SMOKE_AMOUNT_SHANNONS,
    currency,
    description: "payasyouask smoke test",
    expiry: SMOKE_EXPIRY_SEC,
    hash_algorithm: "sha256",
    payment_preimage: randomPreimage(),
  });
  const paymentHash = created.invoice.data.payment_hash;
  const amount = String(created.invoice.amount);
  console.log(`new_invoice payment_hash=${paymentHash} amount=${amount} currency=${currency}`);

  const read = await client.getInvoice(paymentHash);
  console.log(`get_invoice payment_hash=${paymentHash} status=${read.status}`);

  const cancelled = await client.cancelInvoice(paymentHash);
  console.log(`cancel_invoice payment_hash=${paymentHash} status=${cancelled.status}`);

  const after = await client.getInvoice(paymentHash);
  console.log(`get_invoice payment_hash=${paymentHash} status=${after.status}`);
}

main().catch((error: unknown) => {
  const code = error instanceof FiberRpcError ? error.code : "SMOKE_FAILED";
  const message = error instanceof Error ? error.message : "unknown error";
  console.error(`smoke:invoice ${code}: ${message}`);
  process.exitCode = 1;
});
