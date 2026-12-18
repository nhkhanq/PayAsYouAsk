import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Reply } from "#src/http/replies.ts";
import type { Route } from "#src/http/route.ts";

export const OPERATOR_DAYS = { min: 1, max: 31, fallback: 7 };

export type OperatorOptions = {
  readonly token: string;
  readonly view: (nowMs: number, days: number) => unknown;
};

export function operatorRoute(operator: OperatorOptions, now: () => number): Route {
  const operatorReply = (request: IncomingMessage, query: string): Reply => {
    const header = request.headers.authorization ?? "";
    const given = createHash("sha256").update(header).digest();
    const expected = createHash("sha256").update(`Bearer ${operator.token}`).digest();
    if (!timingSafeEqual(given, expected)) {
      return { status: 401, body: { error: "OPERATOR_TOKEN_INVALID" } };
    }
    const rawDays = new URLSearchParams(query).get("days");
    const days =
      rawDays === null ? OPERATOR_DAYS.fallback : /^\d{1,2}$/.test(rawDays) ? Number(rawDays) : 0;
    if (days < OPERATOR_DAYS.min || days > OPERATOR_DAYS.max) {
      return { status: 400, body: { error: "DAYS_INVALID" } };
    }
    return { status: 200, body: operator.view(now(), days) };
  };

  return ({ request, path, query }) =>
    request.method === "GET" && path === "/operator/spending"
      ? operatorReply(request, query)
      : undefined;
}
