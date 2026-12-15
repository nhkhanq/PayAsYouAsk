import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { IDEMPOTENCY_KEY_PATTERN, readBody } from "#src/http/read-request.ts";
import {
  bodyRefusal,
  challengeReply,
  rateReply,
  type Reply,
  RETRY_AFTER_SEC,
  waitReply,
} from "#src/http/replies.ts";
import type { Route, RouteDeps } from "#src/http/route.ts";
import { quoteView } from "#src/http/routes/quote-routes.ts";
import type { Logger } from "#src/logging/logger.ts";
import type { AuthorizeResult, F402Gate } from "#src/payments/f402-gate.ts";
import type { QuoteBook } from "#src/pricing/quote-book.ts";
import type { Tool, ToolOutput } from "#src/tools/tools.ts";

/** Paid tools for agents: a gate and a quote book of their own, priced by tool name. */
export type ToolsOptions = {
  readonly gate: F402Gate;
  readonly book: QuoteBook;
  readonly list: readonly Tool[];
  /** The longest a paid call may run before it is answered as not served yet. */
  readonly runTimeoutMs?: number;
};
export const TOOL_PATH_PATTERN = /^\/v1\/tools\/([a-z0-9-]{1,64})$/;
export const DEFAULT_TOOL_RUN_TIMEOUT_MS = 60_000;
export const TOOL_UNAVAILABLE_MESSAGE =
  "Paid, but the tool could not run. Send the same request with the same Authorization again; " +
  "it is not charged twice.";

export function toolRoutes(
  tools: ToolsOptions,
  { now, clientOf }: Pick<RouteDeps, "now" | "clientOf">,
): Route {
  const toolsList = (): Reply => {
    const listed = tools.book.list();
    if ("refuse" in listed) return rateReply(listed.refuse);
    const quoteOf = new Map(listed.ok.map((quote) => [quote.model, quote]));
    return {
      status: 200,
      body: {
        simulated: tools.book.isSimulated,
        tools: tools.list.flatMap((tool) => {
          const quote = quoteOf.get(tool.name);
          if (quote === undefined) return [];
          // `model` is the name the payment token is bound to, as in a chat quote.
          return [
            {
              name: tool.name,
              description: tool.description,
              inputSchema: tool.inputSchema,
              ...quoteView(quote),
              kind: "tool",
            },
          ];
        }),
      },
    };
  };

  const callTool = async (
    name: string,
    request: IncomingMessage,
    response: ServerResponse,
    logger: Logger,
  ): Promise<Reply> => {
    const tool = tools.list.find((candidate) => candidate.name === name);
    if (tool === undefined || !tools.book.has(name)) {
      return { status: 404, body: { error: "TOOL_UNKNOWN" } };
    }
    const body = await readBody(request);
    if (body === undefined) return bodyRefusal("BODY_TOO_LARGE");
    let input: unknown;
    try {
      input = body.length === 0 ? {} : JSON.parse(body.toString("utf8"));
    } catch {
      // Not JSON is a client error, answered as BODY_INVALID.
      return bodyRefusal("BODY_INVALID");
    }
    const { authorization } = request.headers;
    // Before any invoice: a refused input is never charged.
    const prepared = await tool.prepare(input, authorization === undefined ? "quote" : "paid");
    if ("refuse" in prepared) {
      logger.info("tool input refused", { tool: name, code: prepared.refuse });
      return { status: 400, body: { error: prepared.refuse, message: prepared.message } };
    }
    if (authorization !== undefined) {
      const controller = new AbortController();
      response.on("close", () => {
        if (!response.writableFinished) controller.abort();
      });
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(tools.runTimeoutMs ?? DEFAULT_TOOL_RUN_TIMEOUT_MS),
      ]);
      let result: AuthorizeResult<ToolOutput>;
      try {
        result = await tools.gate.authorize({ authorization, model: name }, () =>
          prepared.ok.run(signal),
        );
      } catch (error) {
        // The gate has released the token: the same Authorization is served on a retry.
        logger.warn("tool call not served", { tool: name, error });
        return {
          status: 503,
          body: { error: "TOOL_UNAVAILABLE", message: TOOL_UNAVAILABLE_MESSAGE },
          headers: { "retry-after": String(RETRY_AFTER_SEC) },
        };
      }
      if ("wait" in result) return waitReply(result.wait);
      if ("refuse" in result) {
        logger.info("payment refused", { tool: name, code: result.refuse });
        return { status: 401, body: { error: result.refuse } };
      }
      const paymentHash = Buffer.from(result.grant.paymentHash).toString("hex");
      logger.info("tool call served", { tool: name, paymentHash });
      return { status: 200, body: { tool: name, paymentHash, output: result.ok } };
    }
    const keyHeader = request.headers["idempotency-key"];
    const idempotencyKey = keyHeader === undefined ? undefined : String(keyHeader);
    if (idempotencyKey !== undefined && !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      return bodyRefusal("IDEMPOTENCY_KEY_INVALID");
    }
    const client = clientOf(request, logger);
    const result = await tools.gate.challenge({
      model: name,
      bodyHash: createHash("sha256").update(body).digest("hex"),
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      ...(client === undefined ? {} : { client }),
    });
    return challengeReply(result, logger, false, now());
  };

  return ({ request, response, logger, path }) => {
    if (request.method === "GET" && path === "/v1/tools") return toolsList();
    const name = request.method === "POST" ? TOOL_PATH_PATTERN.exec(path)?.[1] : undefined;
    return name === undefined ? undefined : callTool(name, request, response, logger);
  };
}
