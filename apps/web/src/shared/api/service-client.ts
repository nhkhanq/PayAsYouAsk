import { parseF402Challenge } from "@payasyouask/core";
import type { FetchFn } from "#src/shared/api/reseller-client.ts";

export type ChatQuote = {
  readonly model: string;
  readonly kind: "chat" | "image";
  /** Set for a video, sold on the image path: the length of the clip the price buys. */
  readonly videoSeconds?: number;
  readonly priceUsdMicros: bigint;
  readonly priceShannons: bigint;
  readonly feeShannons: bigint;
  readonly validUntilMs: number;
};

export const AUTO_MODEL = "auto";

/**
 * The service sells each chat model again under this suffix for a long document: a larger answer
 * cap, priced at that cap and bound in the token like any other.
 */
export const DOCUMENT_SUFFIX = ":doc";

export const isDocumentModel = (model: string): boolean => model.endsWith(DOCUMENT_SUFFIX);

/**
 * The service sells some chat models again under this suffix for building apps: a prompt that
 * carries the project's files and a larger answer cap, priced at both caps.
 */
export const APP_SUFFIX = ":app";

export const isAppModel = (model: string): boolean => model.endsWith(APP_SUFFIX);

/** The model a document or app use was sold as, so its spend counts against that model's limit. */
export const baseModelOf = (model: string): string => {
  if (isDocumentModel(model)) return model.slice(0, -DOCUMENT_SUFFIX.length);
  return isAppModel(model) ? model.slice(0, -APP_SUFFIX.length) : model;
};

export type QuoteBook = { readonly isSimulated: boolean; readonly quotes: readonly ChatQuote[] };

export type ServiceUnavailableCode = "SERVICE_UNAVAILABLE" | "ANSWER_UNAVAILABLE";

export type QuotesResult =
  { readonly ok: QuoteBook } | { readonly unavailable: "SERVICE_UNAVAILABLE" };

export type ChatChallenge = {
  readonly token: string;
  readonly invoice: string;
  readonly priceShannons: bigint;
  readonly feeShannons: bigint;
  readonly validUntilMs: number;
};

export type ChatLine =
  | { readonly delta: string }
  | {
      readonly done: true;
      readonly isSimulated: boolean;
      readonly model?: string;
      /** The answer stopped at the output cap: it is whole as paid for, but ends early. */
      readonly isCut?: true;
    }
  | { readonly interrupted: true };

export type ChatRequest = {
  readonly model: string;
  readonly prompt: string;
  readonly idempotencyKey: string;
  readonly authorization?: string;
};

export const CONTENT_CATEGORIES = [
  "sexual",
  "hate",
  "harassment",
  "self-harm",
  "violence",
  "illicit",
  "other",
] as const;
export type ContentCategory = (typeof CONTENT_CATEGORIES)[number];

export type ChatReply =
  | { readonly challenge: ChatChallenge }
  | { readonly stream: AsyncIterable<ChatLine> }
  | { readonly refuse: string }
  | { readonly contentRefused: ContentCategory }
  | { readonly unavailable: ServiceUnavailableCode };

const UNAVAILABLE = { unavailable: "SERVICE_UNAVAILABLE" } as const;
const INTERRUPTED: ChatLine = { interrupted: true };
const AMOUNT_PATTERN = /^\d{1,30}$/;
const CODE_PATTERN = /^[A-Z_]{1,64}$/;

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readAmount = (value: unknown): bigint | undefined =>
  typeof value === "string" && AMOUNT_PATTERN.test(value) ? BigInt(value) : undefined;

const isTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value);

export const FETCH_OPTIONS = {
  credentials: "omit",
  cache: "no-store",
  referrerPolicy: "no-referrer",
} as const satisfies RequestInit;

function readQuote(value: unknown): ChatQuote | undefined {
  if (!isRecord(value) || typeof value.model !== "string" || !isTime(value.validUntilMs)) {
    return undefined;
  }
  const priceUsdMicros = readAmount(value.priceUsdMicros);
  const priceShannons = readAmount(value.priceShannons);
  const feeShannons = readAmount(value.feeShannons);
  if (priceUsdMicros === undefined || priceShannons === undefined || feeShannons === undefined) {
    return undefined;
  }
  const { media, videoSeconds } = value;
  const isVideo =
    media === "video" &&
    typeof videoSeconds === "number" &&
    Number.isSafeInteger(videoSeconds) &&
    videoSeconds > 0;
  return {
    model: value.model,
    kind: value.kind === "image" ? "image" : "chat",
    ...(isVideo ? { videoSeconds } : {}),
    priceUsdMicros,
    priceShannons,
    feeShannons,
    validUntilMs: value.validUntilMs,
  };
}

function readQuoteBook(body: unknown): QuoteBook | undefined {
  if (!isRecord(body) || typeof body.simulated !== "boolean" || !Array.isArray(body.quotes)) {
    return undefined;
  }
  const listed: readonly unknown[] = body.quotes;
  const quotes = listed.map(readQuote);
  if (quotes.length === 0 || quotes.some((quote) => quote === undefined)) return undefined;
  return { isSimulated: body.simulated, quotes: quotes.filter((quote) => quote !== undefined) };
}

export async function fetchQuotes(
  fetchFn: FetchFn,
  baseUrl: string,
  model?: string,
): Promise<QuotesResult> {
  const query = model === undefined ? "" : `?model=${encodeURIComponent(model)}`;
  try {
    const response = await fetchFn(`${baseUrl}/v1/quotes${query}`, {
      method: "GET",
      ...FETCH_OPTIONS,
    });
    if (!response.ok) return UNAVAILABLE;
    const book = readQuoteBook(await response.json());
    return book === undefined ? UNAVAILABLE : { ok: book };
  } catch {
    // A lost or unreadable reply only delays the price; nothing is paid without one.
    return UNAVAILABLE;
  }
}

export function readChallenge(header: string | null, body: unknown): ChatChallenge | undefined {
  const credentials = parseF402Challenge(header);
  if (credentials === undefined || !isRecord(body) || !isTime(body.validUntilMs)) return undefined;
  const priceShannons = readAmount(body.priceShannons);
  const feeShannons = readAmount(body.feeShannons);
  if (priceShannons === undefined || feeShannons === undefined) return undefined;
  return { ...credentials, priceShannons, feeShannons, validUntilMs: body.validUntilMs };
}

async function readReply(response: Response): Promise<ChatReply> {
  if (response.ok) {
    return response.body === null ? UNAVAILABLE : { stream: readChatLines(response.body) };
  }
  const body: unknown = await response.json();
  const code = isRecord(body) && typeof body.error === "string" ? body.error : undefined;
  if (response.status === 402) {
    const challenge = readChallenge(response.headers.get("www-authenticate"), body);
    return challenge === undefined ? UNAVAILABLE : { challenge };
  }
  if (code === "ANSWER_UNAVAILABLE") return { unavailable: code };
  if (code === "CONTENT_REFUSED" && isRecord(body)) {
    const category = CONTENT_CATEGORIES.find((known) => known === body.category);
    return { contentRefused: category ?? "other" };
  }
  if (response.status >= 500 || code === undefined || !CODE_PATTERN.test(code)) return UNAVAILABLE;
  return { refuse: code };
}

export async function requestChat(
  fetchFn: FetchFn,
  baseUrl: string,
  request: ChatRequest,
): Promise<ChatReply> {
  const { model, prompt, idempotencyKey, authorization } = request;
  try {
    const response = await fetchFn(`${baseUrl}/v1/chat`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": idempotencyKey,
        ...(authorization === undefined ? {} : { authorization }),
      },
      body: JSON.stringify({ model, prompt }),
      ...FETCH_OPTIONS,
    });
    return await readReply(response);
  } catch {
    // No reply, or one we cannot read: the caller asks again with the same key or the same payment.
    return UNAVAILABLE;
  }
}

function readLine(text: string): ChatLine {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // A broken line means the answer was cut; the caller asks for the answer again.
    return INTERRUPTED;
  }
  if (!isRecord(value)) return INTERRUPTED;
  if (typeof value.delta === "string") return { delta: value.delta };
  if (value.done === true) {
    // The model that answered: for Auto it is the one the service picked.
    const model = typeof value.model === "string" && value.model !== "" ? value.model : undefined;
    return {
      done: true,
      isSimulated: value.simulated === true,
      ...(model === undefined ? {} : { model }),
      ...(value.finishReason === "length" ? { isCut: true as const } : {}),
    };
  }
  return INTERRUPTED;
}

export async function* readChatLines(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<ChatLine, void, undefined> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  let isOpen = true;
  try {
    while (isOpen) {
      const { done: isDone, value } = await reader.read();
      isOpen = !isDone;
      buffered += isDone ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffered.split("\n");
      buffered = isOpen ? (lines.pop() ?? "") : "";
      for (const text of lines.filter((line) => line.trim() !== "")) {
        const line = readLine(text);
        yield line;
        if (!("delta" in line)) return;
      }
    }
  } catch {
    // The connection dropped mid-answer: the answer is asked again, never paid again.
  } finally {
    reader.releaseLock();
  }
  yield INTERRUPTED;
}
