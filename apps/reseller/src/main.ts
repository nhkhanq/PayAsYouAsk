import { randomBytes } from "node:crypto";
import { minimumVoucherUsdCents } from "@payasyouask/core";
import { createFiberRpcClient, createUserChannelOps } from "@payasyouask/fiber";
import {
  createCccVoucherWallet,
  openTestnetClient,
  voucherWalletAddress,
} from "#src/wallet/ccc-voucher-wallet.ts";
import { createChannelMonitor } from "#src/channels/channel-monitor.ts";
import { createChannelRecycler } from "#src/channels/channel-recycler.ts";
import { loadResellerConfig, ResellerConfigError, type ResellerConfig } from "#src/config.ts";
import { buildDashboard } from "#src/dashboard/dashboard.ts";
import {
  createFeeLedger,
  FeeLedgerError,
  loadFeeLedger,
  type FeeLedgerState,
} from "#src/channels/fee-ledger.ts";
import { issueVouchers } from "#src/vouchers/issue-vouchers.ts";
import { KeyFileError, readVoucherWalletKey } from "#src/wallet/key-file.ts";
import { createLogger } from "#src/logging/logger.ts";
import { checkGifts, summarizeGifts } from "#src/gifts/gift-status.ts";
import { makeGift } from "#src/gifts/make-gift.ts";
import { createCreditPayer, createRedeemCredit } from "#src/redeem/redeem-credit.ts";
import { createRedeemVoucher, reserveSendingInputs } from "#src/redeem/redeem-voucher.ts";
import { createResellerServer } from "#src/http/server.ts";
import { createServiceClient } from "#src/redeem/service-client.ts";
import {
  createVoucherStore,
  loadVoucherFile,
  VoucherStoreError,
  type VoucherFile,
} from "#src/vouchers/voucher-store.ts";
import { createTransferQueue } from "#src/wallet/voucher-wallet.ts";
import { openBatchStore } from "#src/vouchers/voucher-batches.ts";

const TRANSFER_POLL_INTERVAL_MS = 2000;
const SERVICE_TIMEOUT_MS = 10_000;
// A top-up is one direct hop to the service; past this the answer is "can't confirm yet".
const TOPUP_INTERVALS = {
  pollIntervalMs: 1000,
  openTimeoutMs: 60_000,
  payTimeoutMs: 30_000,
  closeTimeoutMs: 60_000,
};
// Redemptions already waiting for the chain get this long past their own wait at a stop.
const SHUTDOWN_GRACE_MS = 5000;

function fail(message: string): void {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}

function readConfig(): ResellerConfig | undefined {
  try {
    return loadResellerConfig(process.env);
  } catch (error) {
    if (!(error instanceof ResellerConfigError)) throw error;
    fail(`Configuration error: ${error.message}`);
    return undefined;
  }
}

function readKey(config: ResellerConfig): string | undefined {
  try {
    return readVoucherWalletKey(config.voucherWalletKeyFile);
  } catch (error) {
    if (!(error instanceof KeyFileError)) throw error;
    fail(`VOUCHER_WALLET_KEY_FILE error (${error.code}): ${error.message}`);
    return undefined;
  }
}

// A bad voucher file stops the start: carrying on empty would make used codes redeemable again.
function readVoucherFile(config: ResellerConfig): VoucherFile | undefined {
  try {
    return loadVoucherFile(config.voucherStoreFile);
  } catch (error) {
    if (!(error instanceof VoucherStoreError)) throw error;
    fail(
      `VOUCHER_STORE_FILE error (${error.code}): ${error.message}. ` +
        `Check ${config.voucherStoreFile}`,
    );
    return undefined;
  }
}

// A bad ledger file stops the start: carrying on empty would silently restart the fee count.
function readFeeLedger(config: ResellerConfig): FeeLedgerState | undefined {
  try {
    return loadFeeLedger(config.feeLedgerFile);
  } catch (error) {
    if (!(error instanceof FeeLedgerError)) throw error;
    fail(`FEE_LEDGER_FILE error (${error.code}): ${error.message}. Check ${config.feeLedgerFile}`);
    return undefined;
  }
}

async function main(): Promise<void> {
  const config = readConfig();
  if (config === undefined) return;
  const voucherWalletKey = readKey(config);
  if (voucherWalletKey === undefined) return;
  const voucherFile = readVoucherFile(config);
  if (voucherFile === undefined) return;
  const { vouchers: records, gifts } = voucherFile;
  const feeLedgerState = readFeeLedger(config);
  if (feeLedgerState === undefined) return;
  const logger = createLogger({
    secrets: [...config.secretValues, voucherWalletKey, voucherWalletKey.slice(2)],
    write: (line) => process.stdout.write(`${line}\n`),
  });
  const clientOwner = openTestnetClient(config.ckbRpcUrl);
  const client = clientOwner.value;
  const store = createVoucherStore({ path: config.voucherStoreFile, records, gifts });
  const wallet = createCccVoucherWallet({ client, voucherWalletKey });
  const reservedTransfers = await reserveSendingInputs(records.values(), wallet);
  const redeem = createRedeemVoucher({
    store,
    wallet,
    queue: createTransferQueue(),
    rate: () => config.ckbRateMicroUsdCentsPerCkb,
    logger,
    confirmWaitMs: config.redeemConfirmWaitMs,
    pollIntervalMs: TRANSFER_POLL_INTERVAL_MS,
    now: () => Date.now(),
  });
  // The node pays only service top-ups for vouchers redeemed to credit (with SERVICE_URL set); the
  // recycler closes spent user channels cooperatively and opens channels to the service.
  const fiberClient = createFiberRpcClient({
    url: config.fiberRpcUrl,
    ...(config.fiberRpcToken === undefined ? {} : { authToken: config.fiberRpcToken }),
  });
  const ledger = createFeeLedger({
    path: config.feeLedgerFile,
    state: feeLedgerState,
    servicePubkey: config.serviceNodePubkey,
  });
  const monitor = createChannelMonitor({
    client: fiberClient,
    ledger,
    logger,
    servicePubkey: config.serviceNodePubkey,
    lowFloatThresholdShannons: config.lowFloatThresholdShannons,
    serviceChannelMaxInFlight: config.serviceChannelMaxInFlight,
    intervalMs: config.channelPollIntervalMs,
    nowMs: () => Date.now(),
  });
  const { recycle } = config;
  const recycler = createChannelRecycler({
    client: fiberClient,
    policy: { ...recycle, servicePubkey: config.serviceNodePubkey },
    logger,
    intervalMs: recycle.intervalMs,
    closeWaitMs: recycle.closeWaitMs,
    nowMs: () => Date.now(),
  });
  const { serviceUrl } = config;
  const redeemCredit =
    serviceUrl === undefined
      ? undefined
      : createRedeemCredit({
          store,
          service: createServiceClient({ serviceUrl, fetch, timeoutMs: SERVICE_TIMEOUT_MS }),
          payer: createCreditPayer(
            fiberClient,
            createUserChannelOps({ client: fiberClient, intervals: TOPUP_INTERVALS }),
          ),
          servicePubkey: config.serviceNodePubkey,
          logger,
          now: () => Date.now(),
        });
  const server = createResellerServer({
    logger,
    redeem,
    ...(redeemCredit === undefined ? {} : { redeemCredit }),
    issue: ({ count, valueUsdCents }) =>
      issueVouchers({
        count,
        valueUsdCents,
        randomBytes: (size) => new Uint8Array(randomBytes(size)),
        nowMs: Date.now(),
        store,
      }),
    gift: ({ code }) =>
      makeGift({
        code,
        randomBytes: (size) => new Uint8Array(randomBytes(size)),
        nowMs: Date.now(),
        store,
      }),
    giftStatus: (codes) => checkGifts({ codes, store, nowMs: Date.now() }),
    minVoucherUsdCents: () => minimumVoucherUsdCents(config.ckbRateMicroUsdCentsPerCkb),
    operatorToken: config.operatorToken,
    ...(config.appOrigin === undefined ? {} : { appOrigin: config.appOrigin }),
    isRateSimulated: config.isRateSimulated,
    dashboard: () => {
      const nowMs = Date.now();
      return buildDashboard({
        vouchers: store.list(),
        gifts: summarizeGifts(store, nowMs),
        monitor: monitor.state(),
        fees: ledger.totals(nowMs),
        servicePubkey: config.serviceNodePubkey,
        lowFloatThresholdShannons: config.lowFloatThresholdShannons,
        isRateSimulated: config.isRateSimulated,
        nowMs,
      });
    },
    recycler,
    // Kept next to the voucher file: the sheets of batches made from the dashboard, sealed.
    batches: openBatchStore(`${config.voucherStoreFile}.batches.json`),
    voucherStateOf: (voucherId) => {
      const state = store.get(voucherId)?.state;
      if (state === undefined) return undefined;
      if (state === "issued") return "unused";
      return state === "redeemed" || state === "credited" ? "used" : "busy";
    },
  });
  const walletAddress = await voucherWalletAddress(client, voucherWalletKey);
  server.once("error", (error: NodeJS.ErrnoException) => {
    const where = `${config.host}:${String(config.port)}`;
    fail(`Cannot listen on RESELLER_HOST:RESELLER_PORT ${where}: ${error.code ?? error.message}`);
    void clientOwner.dispose();
  });
  server.listen(config.port, config.host, () => {
    logger.info("reseller kit started", {
      host: config.host,
      port: config.port,
      network: "testnet",
      voucherWalletAddress: walletAddress,
      vouchers: records.size,
      gifts: gifts.size,
      reservedTransfers,
      ckbRateMicroUsdCentsPerCkb: config.ckbRateMicroUsdCentsPerCkb,
      rateSimulated: config.isRateSimulated,
      lowFloatThresholdShannons: config.lowFloatThresholdShannons,
      channelPollIntervalMs: config.channelPollIntervalMs,
      isCreditOn: redeemCredit !== undefined,
      recycleIntervalMs: recycle.intervalMs,
      isRefillOn: recycle.refillFundingShannons !== undefined,
    });
    monitor.start();
    recycler.start();
  });
  const stop = (): void => {
    monitor.stop();
    recycler.stop();
    const closed = new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
      server.closeIdleConnections();
    });
    const grace = new Promise<void>((resolve) => {
      setTimeout(resolve, config.redeemConfirmWaitMs + SHUTDOWN_GRACE_MS).unref();
    });
    void Promise.race([closed, grace])
      .then(() => clientOwner.dispose())
      .finally(() => process.exit());
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

await main();
