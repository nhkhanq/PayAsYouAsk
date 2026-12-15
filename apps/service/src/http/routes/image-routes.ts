import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  aspectRatioOf,
  IDEMPOTENCY_KEY_PATTERN,
  parseChatRequest,
  readBody,
} from "#src/http/read-request.ts";
import { bodyRefusal, challengeReply, type Reply, sendJson, SERVED } from "#src/http/replies.ts";
import type { Route, RouteDeps } from "#src/http/route.ts";
import type { Logger } from "#src/logging/logger.ts";
import type { ImageContentRefusal, ImageJobs } from "#src/media/image-jobs.ts";

export const IMAGE_PATH_PATTERN = /^\/v1\/images\/(?:0x)?([0-9a-f]{64})(\/content)?$/;

export const IMAGE_CONTENT_STATUS: Readonly<Record<ImageContentRefusal, number>> = {
  TOKEN_MALFORMED: 401,
  TOKEN_SIGNATURE_INVALID: 401,
  TOKEN_EXPIRED: 401,
  PREIMAGE_MISMATCH: 401,
  TOKEN_REUSED: 401,
  TOKEN_JOB_MISMATCH: 401,
  JOB_UNKNOWN: 404,
  IMAGE_NOT_DELIVERED: 409,
};

export function imageRoutes(images: ImageJobs, deps: RouteDeps): Route {
  const { now, clientOf, screenPrompt } = deps;

  const createImage = async (request: IncomingMessage, logger: Logger): Promise<Reply> => {
    const body = await readBody(request);
    if (body === undefined) return bodyRefusal("BODY_TOO_LARGE");
    const imageRequest = parseChatRequest(body);
    if (typeof imageRequest === "string") return bodyRefusal(imageRequest);
    const aspectRatio = aspectRatioOf(body);
    if (aspectRatio === "BODY_INVALID") return bodyRefusal(aspectRatio);
    const header = request.headers["idempotency-key"];
    const idempotencyKey = header === undefined ? undefined : String(header);
    if (idempotencyKey !== undefined && !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      return bodyRefusal("IDEMPOTENCY_KEY_INVALID");
    }
    const refused = await screenPrompt(imageRequest.prompt, logger);
    if (refused !== undefined) return refused;
    const client = clientOf(request, logger);
    const result = await images.challenge({
      ...imageRequest,
      ...(aspectRatio === undefined ? {} : { aspectRatio }),
      bodyHash: createHash("sha256").update(body).digest("hex"),
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      ...(client === undefined ? {} : { client }),
    });
    return challengeReply(result, logger, true, now());
  };

  const sendImage = (
    request: IncomingMessage,
    response: ServerResponse,
    logger: Logger,
    paymentHashHex: string,
  ): void => {
    const result = images.content(request.headers.authorization ?? "", paymentHashHex);
    if ("refuse" in result) {
      logger.info("image refused", { paymentHash: paymentHashHex, code: result.refuse });
      sendJson(response, IMAGE_CONTENT_STATUS[result.refuse], { error: result.refuse });
      return;
    }
    response.writeHead(200, {
      "content-type": result.ok.mimeType,
      "cache-control": "no-store",
      ...(result.simulated === true ? { "x-simulated": "true" } : {}),
    });
    response.end(result.ok.bytes);
  };

  return ({ request, response, logger, path }) => {
    if (request.method === "POST" && path === "/v1/images") return createImage(request, logger);
    const [, paymentHash, content] =
      (request.method === "GET" ? IMAGE_PATH_PATTERN.exec(path) : null) ?? [];
    if (paymentHash === undefined) return undefined;
    if (content !== undefined) {
      sendImage(request, response, logger, paymentHash);
      return SERVED;
    }
    const view = images.status(paymentHash);
    return { status: view === undefined ? 404 : 200, body: view ?? { error: "JOB_UNKNOWN" } };
  };
}
