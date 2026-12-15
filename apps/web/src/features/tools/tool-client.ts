// The service's paid web tools, as the app calls them: listed with a price, asked once for an
// invoice, then asked again with the paid token. The token is bound to the tool's name; the request
// body is sent the same both times, since its idempotency key is bound to it.
import {
  FETCH_OPTIONS,
  isRecord,
  readChallenge,
  type ChatChallenge,
} from "#src/shared/api/service-client.ts";
import type { FetchFn } from "#src/shared/api/reseller-client.ts";

export const TOOL_NAMES = ["web-search", "fetch-page", "summarize-page", "ckb-price"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export type ToolQuote = {
  readonly name: ToolName;
  readonly priceUsdMicros: bigint;
  readonly priceShannons: bigint;
  readonly feeShannons: bigint;
  readonly validUntilMs: number;
};

export type ToolOutput = Readonly<Record<string, unknown>>;

export type ToolReply =
  | { readonly challenge: ChatChallenge }
  | { readonly output: ToolOutput; readonly paymentHash: string }
  /** Refused before any charge, or the paid token was refused. */
  | { readonly refuse: string; readonly message?: string }
  /** No reply, or paid and not run: the same request is sent again with the same token. */
  | { readonly unavailable: true };

const AMOUNT = /^\d{1,30}$/;
const CODE = /^[A-Z_]{1,64}$/;

const amountOf = (value: unknown): bigint | undefined =>
  typeof value === "string" && AMOUNT.test(value) ? BigInt(value) : undefined;

const isToolName = (value: unknown): value is ToolName =>
  typeof value === "string" && (TOOL_NAMES as readonly string[]).includes(value);

function readToolQuote(value: unknown): ToolQuote | undefined {
  if (!isRecord(value) || !isToolName(value.name)) return undefined;
  const priceUsdMicros = amountOf(value.priceUsdMicros);
  const priceShannons = amountOf(value.priceShannons);
  const feeShannons = amountOf(value.feeShannons);
  const { validUntilMs } = value;
  if (priceUsdMicros === undefined || priceShannons === undefined || feeShannons === undefined) {
    return undefined;
  }
  if (typeof validUntilMs !== "number" || !Number.isSafeInteger(validUntilMs)) return undefined;
  return { name: value.name, priceUsdMicros, priceShannons, feeShannons, validUntilMs };
}

/** The tools the service sells now, each with its price; empty when it offers none or is down. */
export async function fetchToolQuotes(
  fetchFn: FetchFn,
  baseUrl: string,
): Promise<readonly ToolQuote[]> {
  try {
    const response = await fetchFn(`${baseUrl}/v1/tools`, { method: "GET", ...FETCH_OPTIONS });
    if (!response.ok) return [];
    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body.tools)) return [];
    const listed: readonly unknown[] = body.tools;
    return listed.flatMap((tool) => readToolQuote(tool) ?? []);
  } catch {
    // No tools shown: nothing is paid without a price.
    return [];
  }
}

export async function callTool(
  fetchFn: FetchFn,
  baseUrl: string,
  request: {
    readonly name: ToolName;
    readonly body: string;
    readonly idempotencyKey: string;
    readonly authorization?: string;
  },
): Promise<ToolReply> {
  try {
    const response = await fetchFn(`${baseUrl}/v1/tools/${request.name}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": request.idempotencyKey,
        ...(request.authorization === undefined ? {} : { authorization: request.authorization }),
      },
      body: request.body,
      ...FETCH_OPTIONS,
    });
    const body: unknown = await response.json();
    if (response.status === 402) {
      const challenge = readChallenge(response.headers.get("www-authenticate"), body);
      return challenge === undefined ? { unavailable: true } : { challenge };
    }
    if (response.ok && isRecord(body) && isRecord(body.output)) {
      const paymentHash = typeof body.paymentHash === "string" ? body.paymentHash : "";
      return { output: body.output, paymentHash };
    }
    const code = isRecord(body) && typeof body.error === "string" ? body.error : undefined;
    if (response.status >= 500 || code === undefined || !CODE.test(code)) {
      return { unavailable: true };
    }
    const message = isRecord(body) && typeof body.message === "string" ? body.message : undefined;
    return { refuse: code, ...(message === undefined ? {} : { message }) };
  } catch {
    return { unavailable: true };
  }
}
