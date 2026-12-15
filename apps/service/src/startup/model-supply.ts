import {
  createChatProbe,
  createLiveTables,
  createModelCatalogUpdater,
  type ModelCatalogUpdater,
} from "#src/catalog/live-models.ts";
import type { ChatRoute } from "#src/chat/chat-gateway.ts";
import {
  APP_SUFFIX,
  CHAT_MODELS,
  type ChatModel,
  chatQuoteTable,
  type OfferedChatModel,
  offeredChatModels,
  OPENROUTER_BASE_URL,
  withUseVariants,
} from "#src/chat/chat-models.ts";
import {
  createSimulatedAppProvider,
  createSimulatedChatProvider,
} from "#src/chat/chat-provider.ts";
import {
  createPauseBook,
  GEMINI_FIRST_DELTA_TIMEOUT_MS,
  GEMINI_PAUSE_MS,
  geminiRouteFor,
} from "#src/chat/gemini-direct.ts";
import { createOpenAiCompatibleChatProvider } from "#src/chat/openai-compatible-chat-provider.ts";
import type { ServiceConfig } from "#src/config.ts";
import {
  createProviderCreditGuard,
  type ProviderCreditGuard,
} from "#src/credit/provider-credit.ts";
import type { Logger } from "#src/logging/logger.ts";
import { createSimulatedImageGenerator } from "#src/media/image-generator.ts";
import { IMAGE_MODELS, imageQuoteTable, offeredImageModels } from "#src/media/image-models.ts";
import { createOpenRouterImageGenerator } from "#src/media/openrouter-image-generator.ts";
import { createOpenRouterVideoGenerator } from "#src/media/openrouter-video-generator.ts";
import { offeredVideoModels, VIDEO_MODELS, videoQuoteTable } from "#src/media/video-models.ts";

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

export type ModelSupply = {
  readonly tables: ReturnType<typeof createLiveTables>;
  readonly offeredChat: readonly OfferedChatModel[];
  readonly offeredImages: ReturnType<typeof offeredImageModels>;
  readonly isPriceSimulated: boolean;
  /** Set while the provider credit is too low to take new uses. */
  readonly pausedUntil: (nowMs: number) => number | undefined;
  readonly providerCredit: () => ReturnType<ProviderCreditGuard["state"]> | undefined;
};

/** What the service sells and who answers it; with OpenRouter, the tables then update themselves. */
export function createModelSupply(
  config: ServiceConfig,
  logger: Logger,
  nowMs: () => number,
): ModelSupply {
  let creditGuard: ProviderCreditGuard | undefined;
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
  return {
    tables,
    offeredChat,
    offeredImages,
    isPriceSimulated,
    pausedUntil: (atMs) => creditGuard?.pausedUntil(atMs),
    providerCredit: () => creditGuard?.state(),
  };
}
