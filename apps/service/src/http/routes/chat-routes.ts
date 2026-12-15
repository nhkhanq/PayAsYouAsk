import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { F402Grant } from "@payasyouask/core";
import type { AnswerSink, ChatAnswer, ChatGateway } from "#src/chat/chat-gateway.ts";
import {
  answerFailed,
  openAnswerStream,
  PAID_UNAVAILABLE_MESSAGE,
} from "#src/http/answer-stream.ts";
import {
  createTakeFreeTry,
  type FreeTries,
  notFreeReply,
  payInsteadHeaders,
} from "#src/http/free-tries.ts";
import {
  type ChatRequest,
  IDEMPOTENCY_KEY_PATTERN,
  parseChatRequest,
  readBody,
} from "#src/http/read-request.ts";
import {
  bodyRefusal,
  challengeReply,
  type Reply,
  type Sent,
  SERVED,
  waitReply,
} from "#src/http/replies.ts";
import type { Route, RouteDeps } from "#src/http/route.ts";
import { creditKeyOf, type CreditOptions } from "#src/http/routes/credit-routes.ts";
import { createCreditChat } from "#src/http/routes/credit-use.ts";
import type { Logger } from "#src/logging/logger.ts";
import type { AuthorizeResult, F402Gate } from "#src/payments/f402-gate.ts";

export type ServeUse = (
  grant: F402Grant,
  request: ChatRequest,
  sink: AnswerSink,
  signal: AbortSignal,
) => Promise<ChatAnswer>;

// The cap a paid use gets is the one bound in its token, never the current table's.
export const serveFromGateway =
  (gateway: ChatGateway): ServeUse =>
  (grant, request, sink, signal) =>
    gateway.answer(
      { model: grant.model, prompt: request.prompt, outputCapTokens: grant.outputCapTokens },
      sink,
      signal,
    );
// An app-building prompt carries a project's files; JSON escaping can more than double its bytes.
export const CHAT_BODY_MAX_BYTES = 256 * 1024;

export type ChatOptions = {
  readonly gate: F402Gate;
  readonly serveUse: ServeUse;
  /**
   * Turns a model alias such as `auto` into the model that serves the prompt; a name that is not
   * an alias comes back unchanged. The same body always resolves the same way, so a paid retry
   * meets the model its token was issued for.
   */
  readonly resolveModel?: (model: string, prompt: string) => string;
  /**
   * The longest chat prompt a model name is sold for; without it, every model takes
   * `PROMPT_MAX_BYTES`. The token binds the model, so a long prompt is paid at its own price.
   */
  readonly promptMaxBytesOf?: (model: string) => number;
  /** Without it, `Free-Try-Device` is ignored and every chat request is paid. */
  readonly freeTries?: FreeTries;
  /** Without it, `Authorization: Credit` is refused. */
  readonly credit?: CreditOptions;
};

export function chatRoute(options: ChatOptions, deps: RouteDeps): Route {
  const { gate, serveUse, freeTries, credit } = options;
  const { now, clientOf, screenPrompt } = deps;
  const creditChat = credit === undefined ? undefined : createCreditChat(credit, deps);
  const takeFreeTry = freeTries === undefined ? undefined : createTakeFreeTry(freeTries, now);

  const chat = async (
    request: IncomingMessage,
    response: ServerResponse,
    logger: Logger,
  ): Promise<Reply | Sent> => {
    const body = await readBody(request, CHAT_BODY_MAX_BYTES);
    if (body === undefined) return bodyRefusal("BODY_TOO_LARGE");
    const parsed = parseChatRequest(body, options.promptMaxBytesOf);
    if (typeof parsed === "string") return bodyRefusal(parsed);
    const { authorization } = request.headers;
    const chatRequest = {
      ...parsed,
      model: options.resolveModel?.(parsed.model, parsed.prompt) ?? parsed.model,
    };
    const creditKey = creditKeyOf(authorization);
    if (creditKey !== undefined && creditChat !== undefined) {
      const refused = await screenPrompt(chatRequest.prompt, logger);
      if (refused !== undefined) return refused;
      return creditChat(creditKey, chatRequest, request, response, logger);
    }
    if (authorization !== undefined) {
      const stream = openAnswerStream(response, {});
      let paidLogger = logger;
      let result: AuthorizeResult<void>;
      try {
        result = await gate.authorize(
          { authorization, model: chatRequest.model },
          async (grant) => {
            paidLogger = logger.child({
              paymentHash: Buffer.from(grant.paymentHash).toString("hex"),
            });
            const answer = await serveUse(grant, chatRequest, stream.sink, stream.signal);
            stream.finish(grant.model, answer);
          },
        );
      } catch (error) {
        // The gate has released the token: the same Authorization is served on a retry.
        return answerFailed(error, stream, paidLogger, PAID_UNAVAILABLE_MESSAGE);
      }
      if ("wait" in result) return waitReply(result.wait);
      if ("refuse" in result) {
        logger.info("payment refused", { code: result.refuse });
        return { status: 401, body: { error: result.refuse } };
      }
      paidLogger.info("use served");
      return SERVED;
    }

    // Without Authorization: a free try, or a new paid challenge.
    const keyHeader = request.headers["idempotency-key"];
    const idempotencyKey = keyHeader === undefined ? undefined : String(keyHeader);
    if (idempotencyKey !== undefined && !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      return bodyRefusal("IDEMPOTENCY_KEY_INVALID");
    }
    // A paid token's prompt was checked here, when its challenge was issued, and is not again.
    const refused = await screenPrompt(chatRequest.prompt, logger);
    if (refused !== undefined) return refused;
    const bodyHash = createHash("sha256").update(body).digest("hex");
    const deviceId = request.headers["free-try-device"];
    let notFree: Record<string, string> = {};
    if (deviceId !== undefined && takeFreeTry !== undefined) {
      const isWillingToPay = request.headers["pay-if-not-free"] === "1";
      const outcome = await takeFreeTry(
        String(deviceId),
        chatRequest,
        { bodyHash, idempotencyKey, shouldKeepNotFree: isWillingToPay },
        response,
        logger,
      );
      if ("busy" in outcome) {
        // No try could be taken safely. A client that will pay gets its paid challenge anyway.
        if (!isWillingToPay) return waitReply("SERVICE_BUSY");
      } else if ("payInstead" in outcome) {
        // Not free. Only a client that said it will pay gets a paid challenge; it holds a cap unit.
        if (!isWillingToPay) return notFreeReply(outcome.payInstead, now());
        notFree = payInsteadHeaders(outcome.payInstead);
      } else {
        return outcome;
      }
    }

    const client = clientOf(request, logger);
    const result = await gate.challenge({
      model: chatRequest.model,
      bodyHash,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      ...(client === undefined ? {} : { client }),
    });
    const reply = challengeReply(result, logger, false, now());
    return { ...reply, headers: { ...reply.headers, ...notFree } };
  };

  return ({ request, response, logger, path }) =>
    request.method === "POST" && path === "/v1/chat" ? chat(request, response, logger) : undefined;
}
