// Testnet: issues one voucher and redeems it to SMOKE_TO_ADDRESS from the voucher wallet.
// Spends testnet CKB. Prints the voucher id, amount and transaction hash, never the code.
import { randomBytes } from "node:crypto";
import process from "node:process";
import {
  createCccVoucherWallet,
  openTestnetClient,
  voucherWalletAddress,
} from "#src/ccc-voucher-wallet.ts";
import { loadCkbConfig } from "#src/config.ts";
import { issueVouchers } from "#src/issue-vouchers.ts";
import { readVoucherWalletKey } from "#src/key-file.ts";
import { createLogger } from "#src/logger.ts";
import {
  createRedeemVoucher,
  reserveSendingInputs,
  type RedeemResult,
} from "#src/redeem-voucher.ts";
import { createVoucherStore, loadVoucherRecords } from "#src/voucher-store.ts";
import { createTransferQueue } from "#src/voucher-wallet.ts";

const CONFIRM_WAIT_MS = 120_000;
const POLL_INTERVAL_MS = 3000;
// Each attempt after the first re-sends the same signed transaction and waits again.
const MAX_ATTEMPTS = 3;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is required`);
  return value;
}

async function main(): Promise<void> {
  const config = loadCkbConfig(process.env);
  const toAddress = requireEnv("SMOKE_TO_ADDRESS");
  const valueText = process.env.SMOKE_VALUE_USD_CENTS ?? "10";
  if (!/^\d{1,5}$/.test(valueText)) throw new Error("SMOKE_VALUE_USD_CENTS must be an integer");
  const voucherWalletKey = readVoucherWalletKey(config.voucherWalletKeyFile);
  const logger = createLogger({
    secrets: [voucherWalletKey, voucherWalletKey.slice(2), config.ckbRpcUrl ?? ""],
    write: (line) => process.stdout.write(`${line}\n`),
  });
  const clientOwner = openTestnetClient(config.ckbRpcUrl);
  try {
    const client = clientOwner.value;
    const records = loadVoucherRecords(config.voucherStoreFile);
    const store = createVoucherStore({ path: config.voucherStoreFile, records });
    const wallet = createCccVoucherWallet({ client, voucherWalletKey });
    await reserveSendingInputs(records.values(), wallet);
    logger.info("smoke start", {
      voucherWalletAddress: await voucherWalletAddress(client, voucherWalletKey),
      toAddress,
      valueUsdCents: valueText,
      ckbRateMicroUsdCentsPerCkb: config.ckbRateMicroUsdCentsPerCkb,
      rateSimulated: config.isRateSimulated,
    });
    const issued = await issueVouchers({
      count: 1,
      valueUsdCents: BigInt(valueText),
      randomBytes: (size) => new Uint8Array(randomBytes(size)),
      nowMs: Date.now(),
      store,
    });
    if (!("ok" in issued)) throw new Error(`voucher not issued: ${issued.refuse}`);
    const [voucher] = issued.ok;
    if (voucher === undefined) throw new Error("voucher not issued");
    const redeem = createRedeemVoucher({
      store,
      wallet,
      queue: createTransferQueue(),
      rate: () => config.ckbRateMicroUsdCentsPerCkb,
      logger,
      confirmWaitMs: CONFIRM_WAIT_MS,
      pollIntervalMs: POLL_INTERVAL_MS,
      now: () => Date.now(),
    });
    let result: RedeemResult = { unavailable: "TRANSFER_UNAVAILABLE" };
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      result = await redeem({ code: voucher.code, address: toAddress });
      if (!("unconfirmed" in result) || result.isRejected) break;
    }
    if ("confirmed" in result) {
      logger.info("smoke redeemed", {
        voucherId: voucher.voucherId,
        status: "committed",
        txHash: result.confirmed.txHash,
        amountShannons: result.confirmed.amountShannons,
        reserveShannons: result.confirmed.reserveShannons,
      });
      return;
    }
    logger.error("smoke not confirmed", { voucherId: voucher.voucherId, result });
    process.exitCode = 1;
  } finally {
    await clientOwner.dispose();
  }
}

await main();
