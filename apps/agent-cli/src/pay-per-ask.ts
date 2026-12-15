// One paid question over F402: the use is a chat answer, streamed as JSON lines.
import { isRecord, payPerUse, type FetchLike, type Payer } from "#src/pay-per-use.ts";

export type { Payer, PayOutcome } from "#src/pay-per-use.ts";

export type AskInput = {
  readonly serviceUrl: string;
  readonly model: string;
  readonly prompt: string;
  /** The most this one question may cost, price and routing fee. */
  readonly maxTotalShannons: bigint;
  readonly idempotencyKey: string;
  /** A token from an earlier run whose payment could not be confirmed. */
  readonly resumeToken?: string;
};

export type AskReceipt = {
  readonly model: string;
  readonly priceShannons: bigint;
  readonly feeShannons: bigint;
  readonly paymentHash: string;
};

export type AskResult =
  | { readonly ok: { readonly answer: string; readonly receipt: AskReceipt } }
  /** Nothing was paid. */
  | { readonly refused: string; readonly message: string }
  /** Paid or maybe paid; run again with this token to finish without paying twice. */
  | { readonly unconfirmed: { readonly token: string; readonly paymentHash: string } }
  /** Paid; the service did not answer after several tries. Run again with the token. */
  | { readonly unanswered: { readonly token: string; readonly paymentHash: string } };

async function readAnswer(
  response: Response,
): Promise<{ readonly answer: string; readonly model: string } | undefined> {
  const text = await response.text();
  let answer = "";
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      // Converted to an outcome: a broken line means a cut answer, asked again.
      return undefined;
    }
    if (!isRecord(value)) return undefined;
    if (typeof value.delta === "string") answer += value.delta;
    else if (value.done === true) {
      return { answer, model: typeof value.model === "string" ? value.model : "" };
    } else return undefined;
  }
  return undefined;
}

export async function payPerAsk(
  input: AskInput,
  payer: Payer,
  fetch: FetchLike,
): Promise<AskResult> {
  const result = await payPerUse(
    {
      url: `${input.serviceUrl.replace(/\/+$/, "")}/v1/chat`,
      body: JSON.stringify({ model: input.model, prompt: input.prompt }),
      headers: { "content-type": "application/json", "idempotency-key": input.idempotencyKey },
      maxTotalShannons: input.maxTotalShannons,
      resumeToken: input.resumeToken,
    },
    payer,
    fetch,
    readAnswer,
  );
  if (!("ok" in result)) return result;
  const { served, receipt } = result.ok;
  return { ok: { answer: served.answer, receipt: { model: served.model, ...receipt } } };
}
