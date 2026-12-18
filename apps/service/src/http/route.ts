import type { IncomingMessage, ServerResponse } from "node:http";
import type { ClientOf } from "#src/http/client-of.ts";
import type { Reply, Sent } from "#src/http/replies.ts";
import type { ScreenPrompt } from "#src/http/screen-prompt.ts";
import type { Logger } from "#src/logging/logger.ts";

export type RouteContext = {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly logger: Logger;
  readonly path: string;
  readonly query: string;
};

/** Answers the requests it knows; `undefined` leaves the request to the next route. */
export type Route = (
  context: RouteContext,
) => Reply | Sent | undefined | Promise<Reply | Sent | undefined>;

export type RouteDeps = {
  readonly now: () => number;
  readonly clientOf: ClientOf;
  readonly screenPrompt: ScreenPrompt;
};
