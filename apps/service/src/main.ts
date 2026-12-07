import { randomBytes } from "node:crypto";
import { createFiberRpcClient } from "@payasyouask/fiber";
import { loadServiceConfig, ServiceConfigError, type ServiceConfig } from "#src/config.ts";
import { createHttpRateSource, createUsdPerCkbParser } from "#src/http-rate-source.ts";
import { createSimulatedImageGenerator } from "#src/image-generator.ts";
import { createImageJobs } from "#src/image-jobs.ts";
import { createFiberInvoiceNode } from "#src/invoice-node.ts";
import { createL402Gate } from "#src/l402-gate.ts";
import { createLogger } from "#src/logger.ts";
import { buildOperatorView } from "#src/operator-view.ts";
import { createNodeInfoProbe } from "#src/node-probe.ts";
import { createQuoteBook } from "#src/quote-book.ts";
import {
  PLACEHOLDER_IMAGE_QUOTE_TABLE,
  PLACEHOLDER_QUOTE_TABLE,
  type QuoteTable,
} from "#src/quote.ts";
import { createRateProvider, createSingleFlight, type RateSource } from "#src/rate-source.ts";
import { startupLogFields } from "#src/startup-log.ts";
import { createServiceServer, type ServeUse } from "#src/server.ts";
import { createUsageLedger, type UsageState } from "#src/usage-ledger.ts";
import { loadUsageState, saveUsageState, UsageStoreError } from "#src/usage-store.ts";
import { createMemoryUsedTokenStore } from "#src/used-tokens.ts";
import { createUsageWriter } from "#src/usage-writer.ts";

const NODE_PROBE_TIMEOUT_MS = 2000;
const RATE_FETCH_TIMEOUT_MS = 5000;
// Changes within this window are saved in one write; a crash can lose at most this much.
const USAGE_SAVE_DELAY_MS = 1000;
// On a stop, requests already running get this long to finish before the counts are saved.
const SHUTDOWN_GRACE_MS = 5000;
// The last write gets this long; a stuck disk must not keep the process from exiting.
const SHUTDOWN_FLUSH_MS = 5000;
// Image holds being settled or cancelled at a stop get this long to reach a final status.
const SHUTDOWN_IMAGES_MS = 10_000;
// Simulated: 0.1 US cent per CKB, used only when no rate source is configured.
const SIMULATED_RATE_MICRO_USD_CENTS_PER_CKB = 100_000n;

// Simulated: no model is called until the providers are connected.
const simulatedUse: ServeUse = (grant) =>
  Promise.resolve({ model: grant.model, reply: "Simulated reply.", simulated: true });

const simulatedFreeTry: NonNullable<
  Parameters<typeof createServiceServer>[0]["freeTries"]
>["serve"] = (request) =>
  Promise.resolve({ model: request.model, reply: "Simulated reply.", simulated: true });

function readConfig(): ServiceConfig | undefined {
  try {
    return loadServiceConfig(process.env);
  } catch (error) {
    if (!(error instanceof ServiceConfigError)) throw error;
    process.stderr.write(`Configuration error: ${error.message}\n`);
    process.exitCode = 1;
    return undefined;
  }
}

// A bad usage file stops the start: carrying on empty would silently lift every cap.
function readUsageState(config: ServiceConfig): UsageState | undefined {
  try {
    return loadUsageState(config.usageFile);
  } catch (error) {
    if (!(error instanceof UsageStoreError)) throw error;
    process.stderr.write(
      `Usage file error (${error.code}): ${error.message}. Check or move USAGE_FILE ${config.usageFile}
`,
    );
    process.exitCode = 1;
    return undefined;
  }
}

function main(): void {
  const config = readConfig();
  if (config === undefined) return;
  const usageState = readUsageState(config);
  if (usageState === undefined) return;
  const logger = createLogger({
    secrets: config.secretValues,
    write: (line) => process.stdout.write(`${line}\n`),
  });
  const usageWriter = createUsageWriter({
    read: () => ledger.exportState(),
    write: (state) => saveUsageState(config.usageFile, state),
    delayMs: USAGE_SAVE_DELAY_MS,
    onError: (error) => {
      logger.error("usage file write failed; retrying every second", { error });
    },
    onRecover: () => {
      logger.info("usage file write recovered");
    },
  });
  const ledger = createUsageLedger({
    limits: config.usageLimits,
    state: usageState,
    persistence: usageWriter,
  });
  // TODO(#14): probe through the Fiber RPC client's nodeInfo once it is merged.
  const probeNode = createNodeInfoProbe({
    url: config.fiberRpcUrl,
    timeoutMs: NODE_PROBE_TIMEOUT_MS,
    ...(config.fiberRpcToken === undefined ? {} : { authToken: config.fiberRpcToken }),
  });
  const client = createFiberRpcClient({
    url: config.fiberRpcUrl,
    ...(config.fiberRpcToken === undefined ? {} : { authToken: config.fiberRpcToken }),
  });
  const invoiceNode = createFiberInvoiceNode({ client, currency: config.fiberCurrency });
  const nowMs = (): number => Date.now();
  const configuredSources: RateSource[] = config.rateSources.map((source, index) =>
    createHttpRateSource({
      name: index === 0 ? "primary" : "fallback",
      url: source.url,
      fetch,
      timeoutMs: RATE_FETCH_TIMEOUT_MS,
      parse: createUsdPerCkbParser(source.fieldPath),
      now: nowMs,
      onError: (code) => {
        logger.warn("rate source error", { source: index === 0 ? "primary" : "fallback", code });
      },
    }),
  );
  const isRateSimulated = configuredSources.length === 0;
  const sources: RateSource[] = isRateSimulated
    ? [
        {
          name: "simulated",
          read: () =>
            Promise.resolve({
              ckbRateMicroUsdCentsPerCkb: SIMULATED_RATE_MICRO_USD_CENTS_PER_CKB,
              observedAtMs: nowMs(),
            }),
        },
      ]
    : configuredSources;
  const rates = createRateProvider({
    sources,
    now: nowMs,
    maxAgeMs: config.rateStaleAfterMs,
    onError: (source, code) => {
      logger.warn("rate source unusable", { source, code });
    },
  });
  const refreshOnce = createSingleFlight(() => rates.refresh());
  const refreshRate = (): void => {
    refreshOnce().catch((error: unknown) => {
      logger.error("rate refresh failed", { error });
    });
  };
  refreshRate();
  setInterval(refreshRate, config.rateRefreshMs).unref();
  // Simulated: the prices are placeholders, so every quote says so.
  const bookFor = (prices: QuoteTable) =>
    createQuoteBook({
      prices,
      rate: rates.current,
      feeRatePpm: config.resellerFeePpm,
      now: nowMs,
      maxRateAgeMs: config.rateStaleAfterMs,
      validitySec: config.quoteValiditySec,
      isSimulated: true,
    });
  const gate = createL402Gate({
    l402RootKey: config.l402RootKey,
    node: invoiceNode,
    usedTokens: createMemoryUsedTokenStore(),
    quotes: bookFor(PLACEHOLDER_QUOTE_TABLE),
    now: () => Date.now(),
    randomBytes: (size) => new Uint8Array(randomBytes(size)),
    budget: ledger,
  });
  const images = createImageJobs({
    node: invoiceNode,
    generator: createSimulatedImageGenerator(),
    l402RootKey: config.l402RootKey,
    quotes: bookFor(PLACEHOLDER_IMAGE_QUOTE_TABLE),
    holdLimitMs: config.imageHoldLimitMs,
    budget: ledger,
    now: () => Date.now(),
    randomBytes: (size) => new Uint8Array(randomBytes(size)),
    onError: (error, paymentHash) => {
      logger.error("image job error", { paymentHash, error });
    },
  });
  const server = createServiceServer({
    logger,
    probeNode,
    gate,
    serveUse: simulatedUse,
    images,
    quotes: bookFor(new Map([...PLACEHOLDER_QUOTE_TABLE, ...PLACEHOLDER_IMAGE_QUOTE_TABLE])),
    freeTries: { ledger, deviceKey: config.l402RootKey, serve: simulatedFreeTry },
    ...(config.clientAddressHeader === undefined
      ? {}
      : { clientAddressHeader: config.clientAddressHeader }),
    ...(config.operatorToken === undefined
      ? {}
      : {
          operator: {
            token: config.operatorToken,
            view: (nowMs, days) =>
              buildOperatorView(ledger.snapshot(nowMs, days), { simulated: true }),
          },
        }),
  });
  server.once("error", (error: NodeJS.ErrnoException) => {
    const where = `${config.host}:${String(config.port)}`;
    process.stderr.write(
      `Cannot listen on SERVICE_HOST:SERVICE_PORT ${where}: ${error.code ?? error.message}\n`,
    );
    process.exitCode = 1;
  });
  server.listen(config.port, config.host, () => {
    logger.info("service started", startupLogFields({ ...config, isRateSimulated }));
  });
  // On a normal stop: take no new requests, let running ones finish (and count their uses), then
  // save the counts not yet written, then exit.
  const stop = (): void => {
    const closed = new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
      server.closeIdleConnections();
    });
    const within = (ms: number): Promise<void> =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms).unref();
      });
    const saved = async (): Promise<boolean> =>
      Promise.race([usageWriter.flush(), within(SHUTDOWN_FLUSH_MS).then(() => false)]);
    void Promise.race([closed, within(SHUTDOWN_GRACE_MS)])
      // Undecided holds are cancelled, so their payers' funds return now; a settle already under way
      // is waited for, so a payer is not charged for an image the stop would then lose.
      .then(() => Promise.race([images.drain(), within(SHUTDOWN_IMAGES_MS)]))
      .then(async () => {
        images.stop();
        if (!(await saved())) {
          logger.error("usage counts not saved at stop; the last changes are lost");
          process.exitCode = 1;
        }
      })
      .finally(() => process.exit());
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

main();
