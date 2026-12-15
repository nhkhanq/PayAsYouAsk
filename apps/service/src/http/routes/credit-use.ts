import type { IncomingMessage, ServerResponse } from "node:http";
import { CREDIT_HELD_BY } from "@payasyouask/core";
import {
  answerFailed,
  type AnswerStream,
  CREDIT_UNAVAILABLE_MESSAGE,
  openAnswerStream,
} from "#src/http/answer-stream.ts";
import {
  aspectRatioOf,
  type ChatRequest,
  parseChatRequest,
  readBody,
} from "#src/http/read-request.ts";
import { bodyRefusal, type Reply, RETRY_AFTER_SEC, type Sent, SERVED } from "#src/http/replies.ts";
import type { Route, RouteDeps } from "#src/http/route.ts";
import {
  creditKeyOf,
  type CreditOptions,
  creditRefusalReply,
  heldByHeaders,
} from "#src/http/routes/credit-routes.ts";
import type { Logger } from "#src/logging/logger.ts";
import type { GeneratedImage } from "#src/media/image-generator.ts";

export type ServeCreditUse = (
  creditKey: string,
  chatRequest: ChatRequest,
  request: IncomingMessage,
  response: ServerResponse,
  logger: Logger,
) => Promise<Reply | Sent>;

/** A chat message paid from prepaid credit. */
export function createCreditChat(
  credit: Pick<CreditOptions, "chat" | "serveChat">,
  { now, clientOf }: Pick<RouteDeps, "now" | "clientOf">,
): ServeCreditUse {
  return async (creditKey, chatRequest, request, response, logger) => {
    const client = clientOf(request, logger);
    let stream: AnswerStream | undefined;
    let result;
    try {
      result = await credit.chat.spend(
        { creditKey, model: chatRequest.model, ...(client === undefined ? {} : { client }) },
        async (use) => {
          // Only the price goes out with the first delta: the charge is known after the answer.
          stream = openAnswerStream(
            response,
            {
              "x-credit-held-by": CREDIT_HELD_BY,
              "x-credit-price-usd-micros": String(use.priceUsdMicros),
            },
            { notCharged: true },
          );
          const answer = await credit.serveChat(
            { model: use.model, prompt: chatRequest.prompt, outputCapTokens: use.outputCapTokens },
            stream.sink,
            stream.signal,
          );
          return { charge: answer };
        },
      );
    } catch (error) {
      // The spender has released the credit: a failed or interrupted use is never charged.
      if (stream === undefined) throw error;
      return answerFailed(error, stream, logger, CREDIT_UNAVAILABLE_MESSAGE);
    }
    if ("refuse" in result) {
      logger.info("credit use refused", { code: result.refuse });
      return creditRefusalReply(result, now());
    }
    const chargedUsdMicros = String(result.chargedUsdMicros);
    stream?.finish(result.use.model, result.ok, { chargedUsdMicros, heldBy: CREDIT_HELD_BY });
    logger.info("credit use served", {
      account: result.use.accountId.slice(0, 12),
      chargedUsdMicros,
    });
    return SERVED;
  };
}

/** An image paid from prepaid credit; a request without a credit key is left to the next route. */
export function creditImageRoute(
  images: NonNullable<CreditOptions["images"]>,
  deps: RouteDeps,
): Route {
  const { now, clientOf, screenPrompt } = deps;

  const creditImage = async (
    creditKey: string,
    request: IncomingMessage,
    response: ServerResponse,
    logger: Logger,
  ): Promise<Reply | Sent> => {
    const body = await readBody(request);
    if (body === undefined) return bodyRefusal("BODY_TOO_LARGE");
    const imageRequest = parseChatRequest(body);
    if (typeof imageRequest === "string") return bodyRefusal(imageRequest);
    const aspectRatio = aspectRatioOf(body);
    if (aspectRatio === "BODY_INVALID") return bodyRefusal(aspectRatio);
    const refused = await screenPrompt(imageRequest.prompt, logger);
    if (refused !== undefined) return refused;
    const client = clientOf(request, logger);
    const controller = new AbortController();
    response.on("close", () => {
      if (!response.writableFinished) controller.abort();
    });
    const timer = setTimeout(() => {
      controller.abort();
    }, images.timeoutMs);
    let result;
    try {
      result = await images.spender.spend<
        { readonly ok: GeneratedImage; readonly simulated?: true } | { readonly refuse: string }
      >(
        { creditKey, model: imageRequest.model, ...(client === undefined ? {} : { client }) },
        async (use) => {
          const generated = await images.generate(
            {
              model: use.model,
              prompt: imageRequest.prompt,
              ...(aspectRatio === undefined ? {} : { aspectRatio }),
            },
            controller.signal,
          );
          // The caller left or the time ran out: an image nobody receives is not charged.
          controller.signal.throwIfAborted();
          return "refuse" in generated ? { release: generated } : { charge: generated };
        },
      );
    } catch (error) {
      // Converted to an outcome: generation failed or stopped, and the spender charged nothing.
      logger.warn("credit image not delivered", { error });
      return {
        status: 503,
        body: {
          error: "IMAGE_NOT_DELIVERED",
          message: "We could not make the image. Not charged: send the same request again.",
        },
        headers: { "retry-after": String(RETRY_AFTER_SEC) },
      };
    } finally {
      clearTimeout(timer);
    }
    if ("refuse" in result) {
      logger.info("credit use refused", { code: result.refuse });
      return creditRefusalReply(result, now());
    }
    const generated = result.ok;
    if ("refuse" in generated) {
      return {
        status: 422,
        body: { error: generated.refuse, message: "This prompt was refused. Not charged." },
      };
    }
    logger.info("credit image delivered", {
      account: result.use.accountId.slice(0, 12),
      chargedUsdMicros: String(result.chargedUsdMicros),
    });
    response.writeHead(200, {
      "content-type": generated.ok.mimeType,
      "cache-control": "no-store",
      ...heldByHeaders(result.chargedUsdMicros),
      ...(generated.simulated === true ? { "x-simulated": "true" } : {}),
    });
    response.end(generated.ok.bytes);
    return SERVED;
  };

  return ({ request, response, logger, path }) => {
    if (request.method !== "POST" || path !== "/v1/images") return undefined;
    const creditKey = creditKeyOf(request.headers.authorization);
    return creditKey === undefined ? undefined : creditImage(creditKey, request, response, logger);
  };
}
