import { CREDIT_HELD_BY } from "@payasyouask/core";
import { SERVICE_PROXY_PATH } from "#src/shared/api/service-config.ts";
import type { FetchFn } from "#src/shared/api/reseller-client.ts";

export type CreditEntry = {
  readonly kind: "topup" | "use";
  readonly amountUsdMicros: bigint;
  readonly model: string | undefined;
  readonly atMs: number;
  readonly balanceAfterUsdMicros: bigint;
};

export type CreditView = {
  readonly balanceUsdMicros: bigint;
  readonly reservedUsdMicros: bigint;
  readonly pendingTopUpUsdMicros: bigint;
  readonly capUsdCents: bigint;
  readonly history: readonly CreditEntry[];
  readonly isSimulated: boolean;
};

const SERVICE_UNAVAILABLE = { unavailable: "SERVICE_UNAVAILABLE" } as const;

export type GetCreditResult =
  | { readonly ok: CreditView }
  /** The account was never credited: no credit yet, not an error. */
  | { readonly noCredit: true }
  | typeof SERVICE_UNAVAILABLE;

export type CreditQuote = {
  readonly model: string;
  readonly kind: "chat" | "image" | "video";
  readonly priceUsdMicros: bigint;
};

export type GetQuotesResult = { readonly ok: readonly CreditQuote[] } | typeof SERVICE_UNAVAILABLE;

// Answers the service gives before anything is held: none of them is charged.
export const CREDIT_NOT_CHARGED_CODES = [
  "ANSWER_INTERRUPTED",
  "ANSWER_UNAVAILABLE",
  "CREDIT_INSUFFICIENT",
  "CREDIT_KEY_INVALID",
  "CREDIT_ACCOUNT_UNKNOWN",
  "MODEL_CAP_REACHED",
  "DAILY_CAP_REACHED",
  "SERVICE_PAUSED",
  "MODEL_UNKNOWN",
  "BODY_INVALID",
  "PROMPT_TOO_LONG",
  "CONTENT_REFUSED",
  "MODERATION_UNAVAILABLE",
  "IMAGE_NOT_DELIVERED",
] as const;
export type CreditNotChargedCode = (typeof CREDIT_NOT_CHARGED_CODES)[number];

export type CreditUseOutcome<Paid> =
  | { readonly paid: Paid }
  | { readonly notCharged: CreditNotChargedCode }
  /** We can't confirm yet whether this use was charged: never sent again by itself. */
  | { readonly unconfirmed: true };

export type CreditChatPaid = { readonly chargedUsdMicros: bigint; readonly isSimulated: boolean };
export type CreditImagePaid = CreditChatPaid & { readonly image: Blob };

const UNCONFIRMED = { unconfirmed: true } as const;
const UNSIGNED_INTEGER_PATTERN = /^\d{1,30}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readUsdCents(value: unknown): bigint | undefined {
  return typeof value === "string" && UNSIGNED_INTEGER_PATTERN.test(value)
    ? BigInt(value)
    : undefined;
}

function isNotChargedCode(value: unknown): value is CreditNotChargedCode {
  return (CREDIT_NOT_CHARGED_CODES as readonly unknown[]).includes(value);
}

const REQUEST_OPTIONS = {
  credentials: "omit",
  cache: "no-store",
  referrerPolicy: "no-referrer",
} as const satisfies RequestInit;

function creditHeaders(creditKey: string): Record<string, string> {
  return { authorization: `Credit ${creditKey}`, "content-type": "application/json" };
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    // An answer that is not JSON reads as no answer.
    return undefined;
  }
}

function readEntry(value: unknown): CreditEntry | undefined {
  if (!isRecord(value)) return undefined;
  const { kind, model, atMs } = value;
  const amountUsdMicros = readUsdCents(value.amountUsdMicros);
  const balanceAfterUsdMicros = readUsdCents(value.balanceAfterUsdMicros);
  if (kind !== "topup" && kind !== "use") return undefined;
  if (typeof atMs !== "number" || !Number.isSafeInteger(atMs)) return undefined;
  if (amountUsdMicros === undefined || balanceAfterUsdMicros === undefined) return undefined;
  const entryModel = typeof model === "string" ? model : undefined;
  return { kind, amountUsdMicros, model: entryModel, atMs, balanceAfterUsdMicros };
}

function readCreditView(body: unknown): CreditView | undefined {
  if (!isRecord(body) || body.heldBy !== CREDIT_HELD_BY || !Array.isArray(body.history)) {
    return undefined;
  }
  const balanceUsdMicros = readUsdCents(body.balanceUsdMicros);
  const reservedUsdMicros = readUsdCents(body.reservedUsdMicros);
  const pendingTopUpUsdMicros = readUsdCents(body.pendingTopUpUsdMicros);
  const capUsdCents = readUsdCents(body.capUsdCents);
  const history = body.history.map(readEntry);
  if (balanceUsdMicros === undefined || reservedUsdMicros === undefined) return undefined;
  if (pendingTopUpUsdMicros === undefined || capUsdCents === undefined) return undefined;
  if (history.some((entry) => entry === undefined)) return undefined;
  return {
    balanceUsdMicros,
    reservedUsdMicros,
    pendingTopUpUsdMicros,
    capUsdCents,
    history: history.filter((entry) => entry !== undefined),
    isSimulated: body.simulated === true,
  };
}

export async function getCredit(fetchFn: FetchFn, creditKey: string): Promise<GetCreditResult> {
  let response: Response;
  try {
    response = await fetchFn(`${SERVICE_PROXY_PATH}/v1/credit`, {
      headers: { authorization: `Credit ${creditKey}` },
      ...REQUEST_OPTIONS,
    });
  } catch {
    // Converted to an outcome: no answer.
    return SERVICE_UNAVAILABLE;
  }
  const body = await readJson(response);
  if (response.status === 401 && isRecord(body) && body.error === "CREDIT_ACCOUNT_UNKNOWN") {
    return { noCredit: true };
  }
  const view = response.status === 200 ? readCreditView(body) : undefined;
  return view === undefined ? SERVICE_UNAVAILABLE : { ok: view };
}

function readQuote(value: unknown): CreditQuote | undefined {
  if (!isRecord(value) || typeof value.model !== "string") return undefined;
  const priceUsdMicros = readUsdCents(value.priceUsdMicros);
  if (priceUsdMicros === undefined) return undefined;
  // A video is sold on the image path; credit images are pictures only, so it is told apart.
  const kind = value.media === "video" ? "video" : value.kind === "image" ? "image" : "chat";
  return { model: value.model, kind, priceUsdMicros };
}

export async function getCreditQuotes(fetchFn: FetchFn): Promise<GetQuotesResult> {
  let response: Response;
  try {
    response = await fetchFn(`${SERVICE_PROXY_PATH}/v1/quotes`, REQUEST_OPTIONS);
  } catch {
    // Converted to an outcome: no answer.
    return SERVICE_UNAVAILABLE;
  }
  const body = await readJson(response);
  if (response.status !== 200 || !isRecord(body) || !Array.isArray(body.quotes)) {
    return SERVICE_UNAVAILABLE;
  }
  const quotes = body.quotes.map(readQuote);
  if (quotes.some((quote) => quote === undefined)) return SERVICE_UNAVAILABLE;
  return { ok: quotes.filter((quote) => quote !== undefined) };
}

async function notChargedOrUnconfirmed(
  response: Response,
): Promise<{ notCharged: CreditNotChargedCode } | typeof UNCONFIRMED> {
  const body = await readJson(response);
  return isRecord(body) && isNotChargedCode(body.error) ? { notCharged: body.error } : UNCONFIRMED;
}

function readChatLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    // A line that is not JSON is not a last line.
    return undefined;
  }
}

function lastLineOutcome(line: unknown): CreditUseOutcome<CreditChatPaid> | undefined {
  if (!isRecord(line)) return undefined;
  if (line.error === "ANSWER_INTERRUPTED" && line.notCharged === true) {
    return { notCharged: "ANSWER_INTERRUPTED" };
  }
  const chargedUsdMicros = readUsdCents(line.chargedUsdMicros);
  if (line.done !== true || line.heldBy !== CREDIT_HELD_BY || chargedUsdMicros === undefined) {
    return undefined;
  }
  return { paid: { chargedUsdMicros, isSimulated: line.simulated === true } };
}

export async function sendCreditChat(
  fetchFn: FetchFn,
  creditKey: string,
  input: { readonly model: string; readonly prompt: string },
  onDelta: (text: string) => void,
): Promise<CreditUseOutcome<CreditChatPaid>> {
  let response: Response;
  try {
    response = await fetchFn(`${SERVICE_PROXY_PATH}/v1/chat`, {
      method: "POST",
      headers: creditHeaders(creditKey),
      body: JSON.stringify({ model: input.model, prompt: input.prompt }),
      ...REQUEST_OPTIONS,
    });
  } catch {
    // The request may have reached the service: unknown, never a failure.
    return UNCONFIRMED;
  }
  if (response.status !== 200) return notChargedOrUnconfirmed(response);
  if (response.body === null) return UNCONFIRMED;
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = "";
  try {
    for (;;) {
      const { done: isDone, value } = await reader.read();
      if (isDone) break;
      buffered += value;
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines.map(readChatLine)) {
        if (isRecord(line) && typeof line.delta === "string") onDelta(line.delta);
        const outcome = lastLineOutcome(line);
        if (outcome !== undefined) return outcome;
      }
    }
  } catch {
    // The stream was cut after the request left: unknown, never a failure.
    return UNCONFIRMED;
  }
  return lastLineOutcome(readChatLine(buffered)) ?? UNCONFIRMED;
}

export async function makeCreditImage(
  fetchFn: FetchFn,
  creditKey: string,
  request: { readonly model: string; readonly prompt: string },
): Promise<CreditUseOutcome<CreditImagePaid>> {
  let response: Response;
  let image: Blob;
  try {
    response = await fetchFn(`${SERVICE_PROXY_PATH}/v1/images`, {
      method: "POST",
      headers: creditHeaders(creditKey),
      body: JSON.stringify({ model: request.model, prompt: request.prompt }),
      ...REQUEST_OPTIONS,
    });
    if (response.status !== 200) return await notChargedOrUnconfirmed(response);
    image = await response.blob();
  } catch {
    // The request may have reached the service, or the image was cut: unknown.
    return UNCONFIRMED;
  }
  const chargedUsdMicros = readUsdCents(response.headers.get("x-credit-charged-usd-micros"));
  if (chargedUsdMicros === undefined) return UNCONFIRMED;
  const isSimulated = response.headers.get("x-simulated") === "true";
  return { paid: { chargedUsdMicros, isSimulated, image } };
}
