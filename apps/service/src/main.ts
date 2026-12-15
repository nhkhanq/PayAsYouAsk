import { randomBytes } from "node:crypto";
import { createFiberRpcClient } from "@payasyouask/fiber";
import {
  AUTO_DOCUMENT_MODEL,
  AUTO_MODEL,
  createAutoModel,
  withAutoQuote,
} from "#src/chat/auto-model.ts";
import { ChatAnswerError, type ChatGateway, createChatGateway } from "#src/chat/chat-gateway.ts";
import { DOCUMENT_SUFFIX, OPENROUTER_BASE_URL, promptMaxBytesOf } from "#src/chat/chat-models.ts";
import { createOpenAiCompatibleModeration } from "#src/chat/moderation.ts";
import { createCreditLedger } from "#src/credit/credit-ledger.ts";
import { createCreditSpender } from "#src/credit/credit-spender.ts";
import { saveCreditState } from "#src/credit/credit-store.ts";
import { createCreditTopUps } from "#src/credit/credit-topups.ts";
import type { ServeFreeTry } from "#src/http/free-tries.ts";
import { buildOperatorView } from "#src/http/operator-view.ts";
import { serveFromGateway } from "#src/http/routes/chat-routes.ts";
import { createServiceServer } from "#src/http/server.ts";
import { createLogger } from "#src/logging/logger.ts";
import { startupLogFields } from "#src/logging/startup-log.ts";
import { createImageJobs } from "#src/media/image-jobs.ts";
import { routeImageGenerators } from "#src/media/openrouter-image-generator.ts";
import { createChannelRoutes } from "#src/payments/channel-routes.ts";
import { createF402Gate } from "#src/payments/f402-gate.ts";
import { createFiberInvoiceNode } from "#src/payments/invoice-node.ts";
import { createNodeInfoProbe } from "#src/payments/node-probe.ts";
import { createMemoryUsedTokenStore, saveServedTokens } from "#src/payments/used-tokens.ts";
import { createQuoteBook } from "#src/pricing/quote-book.ts";
import type { QuoteTable } from "#src/pricing/quote.ts";
import { createGracefulStop } from "#src/startup/graceful-stop.ts";
import { createModelSupply } from "#src/startup/model-supply.ts";
import { summarizerFrom, toolsFor, WEB_SEARCH_MODEL_ID } from "#src/startup/offered-tools.ts";
import { createRates } from "#src/startup/rates.ts";
import {
  readConfig,
  readCreditState,
  readServedTokens,
  readUsageState,
  shareStoreFor,
  syncFor,
} from "#src/startup/saved-state.ts";
import { createOpenRouterWebSearcher } from "#src/tools/web-search.ts";
import { createUsageLedger } from "#src/usage/usage-ledger.ts";
import { saveUsageState } from "#src/usage/usage-store.ts";
import { createUsageWriter } from "#src/usage/usage-writer.ts";

const NODE_PROBE_TIMEOUT_MS = 2000;
// Changes within this window are saved in one write; a crash can lose at most this much.
const USAGE_SAVE_DELAY_MS = 1000;

const MODERATION_TIMEOUT_MS = 10_000;

// A free try has no token, so its cap is the table's.
const serveFreeTryFrom =
  (gateway: ChatGateway, prices: QuoteTable): ServeFreeTry =>
  (request, sink, signal) => {
    const entry = prices.get(request.model);
    if (entry === undefined) return Promise.reject(new ChatAnswerError("MODEL_NOT_OFFERED", 0));
    const { outputCapTokens } = entry;
    return gateway.answer({ ...request, outputCapTokens }, sink, signal);
  };

function main(): void {
  const config = readConfig();
  if (config === undefined) return;
  const usageState = readUsageState(config);
  if (usageState === undefined) return;
  const servedTokens = readServedTokens(config);
  if (servedTokens === undefined) return;
  const creditState = readCreditState(config);
  if (creditState === undefined) return;
  const logger = createLogger({
    secrets: config.secretValues,
    write: (line) => process.stdout.write(`${line}\n`),
  });
  const nowMs = (): number => Date.now();
  const supply = createModelSupply(config, logger, nowMs);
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
    pausedUntil: (nowMs) => supply.pausedUntil(nowMs),
  });
  const tokenWriter = createUsageWriter({
    read: () => usedTokens.exportServed(Date.now()),
    write: (tokens) => saveServedTokens(config.usedTokensFile, tokens),
    delayMs: USAGE_SAVE_DELAY_MS,
    onError: (error) => {
      logger.error("used tokens file write failed; retrying every second", { error });
    },
    onRecover: () => {
      logger.info("used tokens file write recovered");
    },
  });
  const creditWriter = createUsageWriter({
    read: () => creditLedger.exportState(),
    write: (state) => saveCreditState(config.creditFile, state),
    delayMs: USAGE_SAVE_DELAY_MS,
    onError: (error) => {
      logger.error("credit file write failed; retrying every second", { error });
    },
    onRecover: () => {
      logger.info("credit file write recovered");
    },
  });
  const creditLedger = createCreditLedger({
    state: creditState,
    persistence: creditWriter,
    limits: config.topUpLimits,
  });
  const usedTokens = createMemoryUsedTokenStore({
    served: servedTokens,
    persistence: tokenWriter,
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
  const { rates, isRateSimulated } = createRates(config, logger, nowMs);
  const { tables, offeredChat, offeredImages, isPriceSimulated } = supply;
  const bookFor = (prices: QuoteTable) =>
    createQuoteBook({
      prices,
      rate: rates.current,
      feeRatePpm: config.resellerFeePpm,
      now: nowMs,
      maxRateAgeMs: config.rateStaleAfterMs,
      validitySec: config.quoteValiditySec,
      isSimulated: isPriceSimulated,
    });
  const chatPrices = tables.chatPrices;
  const autoModel = createAutoModel(chatPrices);
  const autoDocumentModel = createAutoModel(chatPrices, DOCUMENT_SUFFIX);
  // The free-try model is preferred when it fits, so an Auto message can be a free try.
  const resolveModel = (model: string, prompt: string): string => {
    if (model === AUTO_MODEL) {
      return autoModel.resolve(prompt, config.usageLimits.freeTryModel) ?? model;
    }
    return model === AUTO_DOCUMENT_MODEL ? (autoDocumentModel.resolve(prompt) ?? model) : model;
  };
  const imagePrices = tables.imagePrices;
  const chatGateway = createChatGateway({ routes: tables.chatRoutes });
  const gate = createF402Gate({
    f402RootKey: config.f402RootKey,
    node: invoiceNode,
    usedTokens,
    quotes: bookFor(chatPrices),
    now: () => Date.now(),
    randomBytes: (size) => new Uint8Array(randomBytes(size)),
    budget: ledger,
  });
  const tools = toolsFor({
    config,
    gateOptions: {
      f402RootKey: config.f402RootKey,
      node: invoiceNode,
      usedTokens,
      now: () => Date.now(),
      randomBytes: (size) => new Uint8Array(randomBytes(size)),
    },
    bookFor,
    rate: rates.current,
    isRateSimulated,
    summarizer: summarizerFrom(chatGateway, chatPrices, config.usageLimits.freeTryModel),
    // Only with a real provider key: a simulated price table sells no search it cannot run.
    webSearcher:
      isPriceSimulated || config.providerApiKeys.openrouter === undefined
        ? undefined
        : createOpenRouterWebSearcher({
            baseUrl: OPENROUTER_BASE_URL,
            providerApiKey: config.providerApiKeys.openrouter,
            providerModelId: WEB_SEARCH_MODEL_ID,
            fetch,
          }),
    pausedUntil: (nowMs) => supply.pausedUntil(nowMs),
  });
  if (tools !== undefined) {
    logger.info("tools offered", { tools: tools.list.map((tool) => tool.name) });
  }
  const imageGenerator = routeImageGenerators(tables.imageGenerators);
  const images = createImageJobs({
    node: invoiceNode,
    generator: imageGenerator,
    f402RootKey: config.f402RootKey,
    quotes: bookFor(imagePrices),
    holdLimitMs: config.imageHoldLimitMs,
    budget: ledger,
    now: () => Date.now(),
    randomBytes: (size) => new Uint8Array(randomBytes(size)),
    onError: (error, paymentHash) => {
      logger.error("image job error", { paymentHash, error });
    },
  });
  const imageQuotes = bookFor(imagePrices);
  const channelRoutes = createChannelRoutes({
    listChannels: () => client.listChannels(),
    now: () => Date.now(),
    maxAgeMs: 10_000,
    // With no rate no image is quoted, so no hold can arrive: no minimum is needed.
    minHoldBalanceShannons: () => {
      const listed = imageQuotes.list();
      if (!("ok" in listed)) return 0n;
      return listed.ok.reduce(
        (max, { priceShannons }) => (priceShannons > max ? priceShannons : max),
        0n,
      );
    },
  });
  const randomUint8 = (size: number): Uint8Array => new Uint8Array(randomBytes(size));
  const creditSpenderFor = (prices: QuoteTable) =>
    createCreditSpender({
      ledger: creditLedger,
      prices,
      budget: ledger,
      holdMs: config.imageHoldLimitMs,
      now: nowMs,
      randomBytes: randomUint8,
    });
  const sync = syncFor(config, logger);
  const server = createServiceServer({
    logger,
    probeNode,
    gate,
    serveUse: serveFromGateway(chatGateway),
    images,
    quotes: bookFor(
      withAutoQuote(
        withAutoQuote(tables.allPrices, autoModel),
        autoDocumentModel,
        AUTO_DOCUMENT_MODEL,
      ),
    ),
    resolveModel,
    promptMaxBytesOf,
    shares: shareStoreFor(config, logger),
    ...(sync === undefined ? {} : { sync }),
    ...(tools === undefined ? {} : { tools }),
    freeTries: {
      ledger,
      deviceKey: config.f402RootKey,
      serve: serveFreeTryFrom(chatGateway, chatPrices),
    },
    ...(config.clientAddressHeader === undefined
      ? {}
      : { clientAddressHeader: config.clientAddressHeader }),
    ...(config.operatorToken === undefined
      ? {}
      : {
          operator: {
            token: config.operatorToken,
            view: (nowMs, days) =>
              buildOperatorView(ledger.snapshot(nowMs, days), {
                simulated: isPriceSimulated,
                providerCredit: supply.providerCredit(),
              }),
          },
        }),
    channelRoutes,
    ...(config.moderation === undefined
      ? {}
      : {
          moderation: createOpenAiCompatibleModeration({
            ...config.moderation,
            fetch,
            timeoutMs: MODERATION_TIMEOUT_MS,
          }),
        }),
    credit: {
      ledger: creditLedger,
      topUps: createCreditTopUps({
        ledger: creditLedger,
        node: invoiceNode,
        quotes: bookFor(new Map()),
        capUsdCents: config.creditCapUsdCents,
        now: nowMs,
        randomBytes: randomUint8,
        save: () => creditWriter.flush(),
      }),
      chat: creditSpenderFor(chatPrices),
      serveChat: (request, sink, signal) => chatGateway.answer(request, sink, signal),
      images: {
        spender: creditSpenderFor(imagePrices),
        generate: imageGenerator,
        timeoutMs: config.imageHoldLimitMs,
      },
      capUsdCents: config.creditCapUsdCents,
      isSimulated: isPriceSimulated,
    },
  });
  server.once("error", (error: NodeJS.ErrnoException) => {
    const where = `${config.host}:${String(config.port)}`;
    process.stderr.write(
      `Cannot listen on SERVICE_HOST:SERVICE_PORT ${where}: ${error.code ?? error.message}\n`,
    );
    process.exitCode = 1;
  });
  server.listen(config.port, config.host, () => {
    logger.info(
      "service started",
      startupLogFields({
        ...config,
        isRateSimulated,
        chatModels: offeredChat,
        imageModels: offeredImages,
      }),
    );
  });
  const stop = createGracefulStop({
    server,
    images,
    usageWriter,
    tokenWriter,
    creditWriter,
    logger,
  });
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

main();
