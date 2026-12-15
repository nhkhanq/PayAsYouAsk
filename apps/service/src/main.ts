import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import type { RateReading } from "@payasyouask/core";
import { createFiberRpcClient } from "@payasyouask/fiber";
import {
  ChatAnswerError,
  createChatGateway,
  type ChatGateway,
  type ChatRoute,
} from "#src/chat/chat-gateway.ts";
import {
  APP_SUFFIX,
  CHAT_MODELS,
  chatQuoteTable,
  DOCUMENT_SUFFIX,
  withUseVariants,
  OPENROUTER_BASE_URL,
  offeredChatModels,
  promptMaxBytesOf,
  type ChatModel,
  type OfferedChatModel,
} from "#src/chat/chat-models.ts";
import {
  createSimulatedAppProvider,
  createSimulatedChatProvider,
} from "#src/chat/chat-provider.ts";
import { loadServiceConfig, ServiceConfigError, type ServiceConfig } from "#src/config.ts";
import { createCreditLedger, type CreditState } from "#src/credit/credit-ledger.ts";
import { createCreditSpender } from "#src/credit/credit-spender.ts";
import { CreditStoreError, loadCreditState, saveCreditState } from "#src/credit/credit-store.ts";
import { createCreditTopUps } from "#src/credit/credit-topups.ts";
import { createHttpRateSource, createUsdPerCkbParser } from "#src/pricing/http-rate-source.ts";
import { createSimulatedImageGenerator } from "#src/media/image-generator.ts";
import { createImageJobs } from "#src/media/image-jobs.ts";
import { IMAGE_MODELS, imageQuoteTable, offeredImageModels } from "#src/media/image-models.ts";
import { createOpenRouterVideoGenerator } from "#src/media/openrouter-video-generator.ts";
import { offeredVideoModels, VIDEO_MODELS, videoQuoteTable } from "#src/media/video-models.ts";
import { createFiberInvoiceNode } from "#src/payments/invoice-node.ts";
import { createF402Gate } from "#src/payments/f402-gate.ts";
import { createPageFetcher } from "#src/tools/safe-fetch.ts";
import { createTools, toolQuoteTable, type Summarizer } from "#src/tools/tools.ts";
import { createSyncFiles, createSyncStore, DEFAULT_SYNC_LIMITS } from "#src/sync/sync-store.ts";
import { createOpenRouterWebSearcher, type WebSearcher } from "#src/tools/web-search.ts";
import {
  createChatProbe,
  createLiveTables,
  createModelCatalogUpdater,
  type ModelCatalogUpdater,
} from "#src/catalog/live-models.ts";
import {
  AUTO_DOCUMENT_MODEL,
  AUTO_MODEL,
  createAutoModel,
  withAutoQuote,
} from "#src/chat/auto-model.ts";
import {
  createProviderCreditGuard,
  type ProviderCreditGuard,
} from "#src/credit/provider-credit.ts";
import {
  createPauseBook,
  GEMINI_FIRST_DELTA_TIMEOUT_MS,
  GEMINI_PAUSE_MS,
  geminiRouteFor,
} from "#src/chat/gemini-direct.ts";
import { createLogger, type Logger } from "#src/logging/logger.ts";
import { buildOperatorView } from "#src/http/operator-view.ts";
import { createNodeInfoProbe } from "#src/payments/node-probe.ts";
import { createOpenAiCompatibleModeration } from "#src/chat/moderation.ts";
import { createOpenAiCompatibleChatProvider } from "#src/chat/openai-compatible-chat-provider.ts";
import {
  createOpenRouterImageGenerator,
  routeImageGenerators,
} from "#src/media/openrouter-image-generator.ts";
import { createQuoteBook } from "#src/pricing/quote-book.ts";
import type { QuoteTable } from "#src/pricing/quote.ts";
import {
  createRateProvider,
  createSingleFlight,
  type RateSource,
} from "#src/pricing/rate-source.ts";
import { startupLogFields } from "#src/logging/startup-log.ts";
import {
  createServiceServer,
  serveFromGateway,
  type ServeFreeTry,
  type ToolsOptions,
  type SyncOptions,
} from "#src/http/server.ts";
import { createUsageLedger, type UsageState } from "#src/usage/usage-ledger.ts";
import { loadUsageState, saveUsageState, UsageStoreError } from "#src/usage/usage-store.ts";
import {
  createMemoryUsedTokenStore,
  loadServedTokens,
  saveServedTokens,
  UsedTokensFileError,
  type ServedToken,
} from "#src/payments/used-tokens.ts";
import { createUsageWriter, type UsageWriter } from "#src/usage/usage-writer.ts";
import { createChannelRoutes } from "#src/payments/channel-routes.ts";
import {
  createShareFiles,
  createShareStore,
  DEFAULT_SHARE_LIMITS,
  MEMORY_SHARE_FILES,
  type ShareFiles,
  type ShareStore,
} from "#src/sharing/share-store.ts";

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

const MODERATION_TIMEOUT_MS = 10_000;
const CATALOG_FETCH_TIMEOUT_MS = 20_000;
const PROVIDER_CREDIT_CHECK_MS = 5 * 60_000;
const CHAT_TIMEOUTS = {
  firstDeltaTimeoutMs: 30_000,
  idleTimeoutMs: 30_000,
  // A document answer of 4096 tokens from a slow model can take over two minutes, and an app's file
  // of 12,288 tokens three times that.
  answerTimeoutMs: 600_000,
};

function chatRoutes(offered: readonly OfferedChatModel[]): Map<string, ChatRoute> {
  const simulated = createSimulatedChatProvider();
  const simulatedApp = createSimulatedAppProvider();
  return new Map(
    offered.map(({ name, connection }): [string, ChatRoute] => [
      name,
      connection === undefined
        ? {
            provider: name.endsWith(APP_SUFFIX) ? simulatedApp : simulated,
            providerModelId: name,
            simulated: true,
          }
        : {
            provider: createOpenAiCompatibleChatProvider({
              baseUrl: connection.model.baseUrl,
              providerApiKey: connection.providerApiKey,
              fetch,
              maxTokensField: connection.model.maxTokensField,
              extraBody: connection.model.extraBody,
              timeouts: CHAT_TIMEOUTS,
            }),
            providerModelId: connection.model.providerModelId,
            simulated: false,
          },
    ]),
  );
}

// A free try has no token, so its cap is the table's.
const serveFreeTryFrom =
  (gateway: ChatGateway, prices: QuoteTable): ServeFreeTry =>
  (request, sink, signal) => {
    const entry = prices.get(request.model);
    if (entry === undefined) return Promise.reject(new ChatAnswerError("MODEL_NOT_OFFERED", 0));
    const { outputCapTokens } = entry;
    return gateway.answer({ ...request, outputCapTokens }, sink, signal);
  };

// The free-try model writes summaries: the cheapest the service offers. A summary is priced at one
// use of it, so its cap on prompt bytes bounds how much of a page it reads.
function summarizerFrom(
  gateway: ChatGateway,
  prices: QuoteTable,
  model: string,
): Summarizer | undefined {
  const entry = prices.get(model);
  if (entry === undefined) return undefined;
  return {
    model,
    priceUsdMicros: entry.priceUsdMicros,
    promptMaxBytes: promptMaxBytesOf(model),
    answer: async (prompt, signal) => {
      let text = "";
      await gateway.answer(
        { model, prompt, outputCapTokens: entry.outputCapTokens },
        {
          begin: () => undefined,
          write: (delta) => {
            text += delta;
          },
        },
        signal,
      );
      return text;
    },
  };
}

// The cheapest curated model with tool use; Exa does the searching, it only writes the answer.
const WEB_SEARCH_MODEL_ID = "anthropic/claude-haiku-5.5";

// Tools have a gate and caps of their own, so an agent's many small calls never use up the caps
// that bound chat and image spending. Their counts are kept in memory only.
function toolsFor(options: {
  readonly config: ServiceConfig;
  readonly gateOptions: Omit<Parameters<typeof createF402Gate>[0], "quotes" | "budget">;
  readonly bookFor: (prices: QuoteTable) => ReturnType<typeof createQuoteBook>;
  readonly rate: () => RateReading | undefined;
  readonly isRateSimulated: boolean;
  readonly summarizer: Summarizer | undefined;
  readonly webSearcher: WebSearcher | undefined;
  readonly pausedUntil: (nowMs: number) => number | undefined;
}): ToolsOptions | undefined {
  const { config, summarizer, webSearcher } = options;
  if (config.toolDailyCap === 0) return undefined;
  const list = createTools({
    pages: createPageFetcher(),
    rate: options.rate,
    isRateSimulated: options.isRateSimulated,
    ...(summarizer === undefined ? {} : { summarizer }),
    ...(webSearcher === undefined ? {} : { webSearcher }),
  });
  const book = options.bookFor(toolQuoteTable(list));
  const budget = createUsageLedger({
    limits: {
      ...config.usageLimits,
      modelDailyCaps: new Map(),
      defaultModelDailyCap: config.toolDailyCap,
      globalDailyCap: config.toolDailyCap * list.length,
    },
    pausedUntil: options.pausedUntil,
  });
  return { gate: createF402Gate({ ...options.gateOptions, quotes: book, budget }), book, list };
}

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
      `Usage file error (${error.code}): ${error.message}. ` +
        `Check or move USAGE_FILE ${config.usageFile}\n`,
    );
    process.exitCode = 1;
    return undefined;
  }
}

// A bad used tokens file stops the start: carrying on empty would serve served tokens again.
function readServedTokens(config: ServiceConfig): readonly ServedToken[] | undefined {
  try {
    return loadServedTokens(config.usedTokensFile, Date.now());
  } catch (error) {
    if (!(error instanceof UsedTokensFileError)) throw error;
    process.stderr.write(
      `Used tokens file error (${error.code}): ${error.message}. ` +
        `Check or move USED_TOKENS_FILE ${config.usedTokensFile}\n`,
    );
    process.exitCode = 1;
    return undefined;
  }
}

// A bad credit file stops the start: carrying on empty would lose credit people paid for.
function readCreditState(config: ServiceConfig): CreditState | undefined {
  try {
    return loadCreditState(config.creditFile);
  } catch (error) {
    if (!(error instanceof CreditStoreError)) throw error;
    process.stderr.write(
      `Credit file error (${error.code}): ${error.message}. ` +
        `Check or move CREDIT_FILE ${config.creditFile}\n`,
    );
    process.exitCode = 1;
    return undefined;
  }
}

// Without a usable folder, sync is not offered: snapshots kept only in memory would vanish on a
// restart while the devices believed them saved.
function syncFor(config: ServiceConfig, logger: Logger): SyncOptions | undefined {
  try {
    mkdirSync(config.syncDir, { recursive: true, mode: 0o700 });
    return {
      store: createSyncStore({ files: createSyncFiles(config.syncDir) }),
      maxBytes: DEFAULT_SYNC_LIMITS.maxBytes,
    };
  } catch (error) {
    logger.error("sync folder unusable; sync not offered", { error });
    return undefined;
  }
}

// A folder that cannot be used only costs shared apps their life past a restart.
function shareStoreFor(config: ServiceConfig, logger: Logger): ShareStore {
  let files: ShareFiles = MEMORY_SHARE_FILES;
  try {
    mkdirSync(config.shareDir, { recursive: true });
    const onDisk = createShareFiles(config.shareDir);
    files = {
      load: () => onDisk.load(),
      save: (share) => {
        try {
          onDisk.save(share);
        } catch (error) {
          logger.error("shared app not written; kept in memory only", { error });
        }
      },
      remove: (id) => {
        try {
          onDisk.remove(id);
        } catch (error) {
          logger.error("expired shared app not removed", { error });
        }
      },
    };
  } catch (error) {
    logger.error("SHARE_DIR cannot be used; shared apps are kept in memory only", { error });
  }
  return createShareStore({
    limits: DEFAULT_SHARE_LIMITS,
    now: () => Date.now(),
    randomId: () => randomBytes(16).toString("base64url").slice(0, 22),
    files,
  });
}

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
  // Set once the provider is known; until then nothing is paused.
  let creditGuard: ProviderCreditGuard | undefined;
  const ledger = createUsageLedger({
    limits: config.usageLimits,
    state: usageState,
    persistence: usageWriter,
    pausedUntil: (nowMs) => creditGuard?.pausedUntil(nowMs),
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
  const offeredChat = offeredChatModels(
    CHAT_MODELS,
    config.providerApiKeys,
    config.priceMarkupPercent,
  );
  // What the fixed tables sell: each model, its document and app variants. The catalog adds its own.
  const offeredChatWithDocuments = offeredChatModels(
    withUseVariants(CHAT_MODELS),
    config.providerApiKeys,
    config.priceMarkupPercent,
  );
  const offeredImages = offeredImageModels(
    IMAGE_MODELS,
    config.providerApiKeys,
    config.priceMarkupPercent,
  );
  // Simulated models have placeholder prices, so every quote of a table holding one says so.
  const isPriceSimulated = [...offeredChat, ...offeredImages].some((model) => model.simulated);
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
  const tables = createLiveTables();
  const simulatedGenerator = createSimulatedImageGenerator();
  let catalog: ModelCatalogUpdater | undefined;
  const providerGenerator = createOpenRouterImageGenerator({
    models: tables.imageRoutes,
    fetch,
    onCost: (model, costUsd) => {
      logger.info("image provider cost", { model, costUsd });
      catalog?.recordImageCost(model, costUsd);
      creditGuard?.recordSpend(costUsd);
    },
  });
  const geminiPauses = createPauseBook({ now: nowMs, pauseMs: GEMINI_PAUSE_MS });
  // A Gemini model is answered by Google with the operator's keys in order, then by OpenRouter.
  // Its cost is priced from Google's token counts and never counted against the OpenRouter credit.
  const withGemini = (
    model: ChatModel,
    route: ChatRoute,
    onCost?: (costUsd: number) => void,
  ): ChatRoute =>
    geminiRouteFor({
      model,
      fallback: route,
      keys: config.geminiApiKeys,
      pauses: geminiPauses,
      createProvider: (direct, providerApiKey) =>
        createOpenAiCompatibleChatProvider({
          baseUrl: direct.baseUrl,
          providerApiKey,
          fetch,
          maxTokensField: direct.maxTokensField,
          extraBody: direct.extraBody,
          timeouts: { ...CHAT_TIMEOUTS, firstDeltaTimeoutMs: GEMINI_FIRST_DELTA_TIMEOUT_MS },
          tokenPrices: direct,
          onCost: (costUsd) => {
            logger.info("gemini direct use", { model: direct.name, listPriceUsd: costUsd });
            onCost?.(costUsd);
          },
        }),
      onLegFailed: (leg, error) => {
        logger.warn("chat provider failed before answering", {
          model: model.name,
          provider: leg.label,
          error,
        });
      },
    }) ?? route;
  if (config.geminiApiKeys.length > 0) {
    logger.info("gemini models answered by Google first", {
      keys: config.geminiApiKeys.length,
    });
  }
  // Videos are sold on the image path: paid by a hold, settled only once the clip is downloaded.
  // There is no simulated video, so none is offered while prices are simulated.
  const offeredVideos = isPriceSimulated
    ? []
    : offeredVideoModels(VIDEO_MODELS, config.providerApiKeys, config.priceMarkupPercent);
  const videoRoutes = new Map(offeredVideos.map((video) => [video.name, video.connection]));
  const takeVideoOffSale = (name: string): void => {
    tables.imagePrices.delete(name);
    tables.allPrices.delete(name);
  };
  const videoGenerator = createOpenRouterVideoGenerator({
    models: videoRoutes,
    fetch,
    onCost: (model, costUsd) => {
      logger.info("video provider cost", { model, costUsd });
      creditGuard?.recordSpend(costUsd);
      const costUsdMicros = videoRoutes.get(model)?.model.costUsdMicros;
      const billedUsdMicros = BigInt(Math.ceil(costUsd * 1e6 - 1e-9));
      if (costUsdMicros !== undefined && billedUsdMicros > costUsdMicros) {
        takeVideoOffSale(model);
        logger.error("video model taken off sale: billed above its cost", {
          model,
          billedUsdMicros: billedUsdMicros.toString(),
          costUsdMicros: costUsdMicros.toString(),
        });
      }
    },
  });
  const openRouterKey = config.providerApiKeys.openrouter;
  if (isPriceSimulated || openRouterKey === undefined) {
    for (const [name, entry] of [
      ...chatQuoteTable(offeredChatWithDocuments),
      ...imageQuoteTable(offeredImages),
    ]) {
      tables.allPrices.set(name, entry);
    }
    for (const [name, entry] of chatQuoteTable(offeredChatWithDocuments)) {
      tables.chatPrices.set(name, entry);
    }
    const connectedChat = new Map(
      offeredChatWithDocuments.flatMap((offered) =>
        offered.connection === undefined ? [] : [[offered.name, offered.connection.model] as const],
      ),
    );
    for (const [name, route] of chatRoutes(offeredChatWithDocuments)) {
      const model = connectedChat.get(name);
      tables.chatRoutes.set(name, model === undefined ? route : withGemini(model, route));
    }
    for (const [name, entry] of imageQuoteTable(offeredImages)) tables.imagePrices.set(name, entry);
    for (const model of offeredImages) {
      if (model.connection !== undefined) tables.imageRoutes.set(model.name, model.connection);
      tables.imageGenerators.set(
        model.name,
        model.simulated ? simulatedGenerator : providerGenerator,
      );
    }
  } else {
    if (config.providerCreditFloorUsdMicros > 0n) {
      const guard = createProviderCreditGuard({
        baseUrl: OPENROUTER_BASE_URL,
        providerApiKey: openRouterKey,
        fetch,
        now: nowMs,
        timeoutMs: CATALOG_FETCH_TIMEOUT_MS,
        floorUsdMicros: config.providerCreditFloorUsdMicros,
        checkEveryMs: PROVIDER_CREDIT_CHECK_MS,
        onChange: (state) => {
          const remainingUsdMicros = state.remainingUsdMicros?.toString();
          if (state.isLow) {
            logger.error("provider credit low: new uses paused until it is topped up", {
              remainingUsdMicros,
              floorUsdMicros: config.providerCreditFloorUsdMicros.toString(),
            });
          } else {
            logger.info("provider credit topped up: new uses resume", { remainingUsdMicros });
          }
        },
        onError: (message, error) => {
          logger.warn(message, { error });
        },
      });
      creditGuard = guard;
      const checkCredit = (): void => {
        void guard.refresh();
      };
      checkCredit();
      setInterval(checkCredit, PROVIDER_CREDIT_CHECK_MS).unref();
    }
    catalog = createModelCatalogUpdater({
      tables,
      baseUrl: OPENROUTER_BASE_URL,
      providerApiKey: openRouterKey,
      markupPercent: config.priceMarkupPercent,
      curatedChat: offeredChat.flatMap((model) => model.connection?.model ?? []),
      curatedImages: offeredImages.flatMap((model) => model.connection?.model ?? []),
      blocked: config.modelCatalog.blocked,
      keptImageNames: new Set(videoRoutes.keys()),
      chatRouteFor: (model, onCost) =>
        withGemini(
          model,
          {
            provider: createOpenAiCompatibleChatProvider({
              baseUrl: model.baseUrl,
              providerApiKey: openRouterKey,
              fetch,
              maxTokensField: model.maxTokensField,
              extraBody: model.extraBody,
              timeouts: CHAT_TIMEOUTS,
              onCost: (costUsd) => {
                onCost(costUsd);
                creditGuard?.recordSpend(costUsd);
              },
            }),
            providerModelId: model.providerModelId,
            simulated: false,
          },
          onCost,
        ),
      imageGenerator: providerGenerator,
      fetch,
      now: nowMs,
      timeoutMs: CATALOG_FETCH_TIMEOUT_MS,
      onChange: (kind, change) => {
        const total = change.added.length + change.repriced.length + change.removed.length;
        if (total > 0) logger.info("model list updated", { kind, ...change });
      },
      onDisabled: (model, billedUsdMicros, costUsdMicros) => {
        logger.error("model taken off sale: a use billed more than its price is set from", {
          model,
          billedUsdMicros: billedUsdMicros.toString(),
          costUsdMicros: costUsdMicros.toString(),
        });
      },
      onError: (message, error) => {
        logger.error(message, { error });
      },
      probeChat: createChatProbe({ providerApiKey: openRouterKey, fetch, timeoutMs: 30_000 }),
      onProbeFailed: (model) => {
        logger.warn("model not offered: its trial request failed", { model });
      },
    });
    if (config.modelCatalog.autoUpdate) {
      const updater = catalog;
      const refreshModels = (): void => {
        void updater.refresh();
      };
      refreshModels();
      setInterval(refreshModels, config.modelCatalog.refreshMs).unref();
    }
  }
  // Listed after the images, so a client that takes the first image model gets an image.
  for (const [name, entry] of videoQuoteTable(offeredVideos)) {
    tables.imagePrices.set(name, entry);
    tables.allPrices.set(name, entry);
    tables.imageGenerators.set(name, videoGenerator);
  }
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
      isPriceSimulated || openRouterKey === undefined
        ? undefined
        : createOpenRouterWebSearcher({
            baseUrl: OPENROUTER_BASE_URL,
            providerApiKey: openRouterKey,
            providerModelId: WEB_SEARCH_MODEL_ID,
            fetch,
          }),
    pausedUntil: (nowMs) => creditGuard?.pausedUntil(nowMs),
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
                providerCredit: creditGuard?.state(),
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
  // On a normal stop: take no new requests, let running ones finish (and count their uses), then
  // save the counts and served tokens not yet written, then exit.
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
    const saved = (writer: UsageWriter): Promise<boolean> =>
      Promise.race([writer.flush(), within(SHUTDOWN_FLUSH_MS).then(() => false)]);
    void Promise.race([closed, within(SHUTDOWN_GRACE_MS)])
      // Undecided holds are cancelled, so their payers' funds return now; a settle under way is
      // waited for, so a payer is not charged for an image the stop would then lose.
      .then(() => Promise.race([images.drain(), within(SHUTDOWN_IMAGES_MS)]))
      .then(async () => {
        images.stop();
        const [isCountsSaved, isTokensSaved, isCreditSaved] = await Promise.all([
          saved(usageWriter),
          saved(tokenWriter),
          saved(creditWriter),
        ]);
        if (!isCountsSaved) {
          logger.error("usage counts not saved at stop; the last changes are lost");
          process.exitCode = 1;
        }
        if (!isCreditSaved) {
          logger.error("credit not saved at stop; the last uses may not be deducted");
          process.exitCode = 1;
        }
        if (!isTokensSaved) {
          logger.error("used tokens not saved at stop; the last served tokens may be served again");
          process.exitCode = 1;
        }
      })
      .finally(() => process.exit());
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

main();
