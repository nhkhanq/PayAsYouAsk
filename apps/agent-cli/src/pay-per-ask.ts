// One paid question over L402: ask, check the price against the caller's ceiling, pay the
// invoice from the caller's own Fiber node, then ask again with the proof and read the answer.
// A payment that cannot be confirmed is never paid again: the caller resumes with its token.
import {
  formatL402Authorization,
  parseL402Challenge,
  readL402TokenPaymentHash,
} from "@payasyouask/core";

export type PayOutcome =
  | { readonly paid: { readonly preimageHex: string; readonly feeShannons: bigint } }
  | { readonly failed: string }
  | { readonly unknown: true };

export type Payer = {
  /** The invoice's amount as the caller's node reads it; undefined when it cannot be read. */
  readonly invoiceAmount: (invoice: string) => Promise<bigint | undefined>;
  readonly pay: (invoice: string, paymentHash: string) => Promise<PayOutcome>;
  /** Waits for a payment already sent, as `pay` does, without sending anything. */
  readonly check: (paymentHash: string) => Promise<PayOutcome>;
};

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

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const ANSWER_ATTEMPTS = 3;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => undefined);
  return isRecord(body) ? body : {};
}

const amountOf = (value: unknown): bigint | undefined =>
  typeof value === "string" && /^\d{1,30}$/.test(value) ? BigInt(value) : undefined;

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
  const url = `${input.serviceUrl.replace(/\/+$/, "")}/v1/chat`;
  const body = JSON.stringify({ model: input.model, prompt: input.prompt });
  const headers = { "content-type": "application/json", "idempotency-key": input.idempotencyKey };

  let token = input.resumeToken;
  let priceShannons = 0n;
  let quotedFeeShannons = 0n;
  if (token === undefined) {
    const challenge = await fetch(url, { method: "POST", headers, body });
    const json = await readJson(challenge);
    if (challenge.status !== 402) {
      const code = typeof json.error === "string" ? json.error : `HTTP_${String(challenge.status)}`;
      const message = typeof json.message === "string" ? json.message : "Not paid.";
      return { refused: code, message };
    }
    const parsed = parseL402Challenge(challenge.headers.get("www-authenticate"));
    const price = amountOf(json.priceShannons);
    const fee = amountOf(json.feeShannons);
    if (parsed === undefined || price === undefined || fee === undefined) {
      return {
        refused: "CHALLENGE_UNREADABLE",
        message: "The service's price could not be read. Not paid.",
      };
    }
    if (price + fee > input.maxTotalShannons) {
      return {
        refused: "ABOVE_MAX",
        message: `This question costs ${String(price + fee)} shannons with the fee, above your maximum. Not paid.`,
      };
    }
    // The node's own reading of the invoice, not the service's word, decides what is paid.
    const amount = await payer.invoiceAmount(parsed.invoice);
    if (amount === undefined || amount > price) {
      return {
        refused: "INVOICE_ABOVE_QUOTE",
        message: "The invoice asks more than the quote. Not paid.",
      };
    }
    token = parsed.token;
    priceShannons = price;
    quotedFeeShannons = fee;
    const paymentHash = readL402TokenPaymentHash(token);
    if (paymentHash === undefined) {
      return {
        refused: "TOKEN_MALFORMED",
        message: "The service's token could not be read. Not paid.",
      };
    }
    const outcome = await payer.pay(parsed.invoice, paymentHash);
    if ("failed" in outcome)
      return { refused: "PAYMENT_FAILED", message: `${outcome.failed}. Not paid.` };
    if ("unknown" in outcome) return { unconfirmed: { token, paymentHash } };
    return answerWith(outcome.paid.preimageHex, outcome.paid.feeShannons);
  }

  const paymentHash = readL402TokenPaymentHash(token);
  if (paymentHash === undefined) {
    return {
      refused: "TOKEN_MALFORMED",
      message: "This token could not be read. Nothing was paid now.",
    };
  }
  const outcome = await payer.check(paymentHash);
  if ("failed" in outcome)
    return { refused: "PAYMENT_FAILED", message: `${outcome.failed}. Not paid.` };
  if ("unknown" in outcome) return { unconfirmed: { token, paymentHash } };
  return answerWith(outcome.paid.preimageHex, outcome.paid.feeShannons);

  async function answerWith(preimageHex: string, feeShannons: bigint): Promise<AskResult> {
    const proof = token ?? "";
    const hash = readL402TokenPaymentHash(proof) ?? "";
    const authorization = formatL402Authorization({ token: proof, preimageHex });
    for (let attempt = 1; attempt <= ANSWER_ATTEMPTS; attempt += 1) {
      const response = await fetch(url, {
        method: "POST",
        headers: { ...headers, authorization },
        body,
      });
      if (response.status === 200) {
        const read = await readAnswer(response);
        if (read !== undefined) {
          return {
            ok: {
              answer: read.answer,
              receipt: {
                model: read.model,
                priceShannons,
                feeShannons: feeShannons > 0n ? feeShannons : quotedFeeShannons,
                paymentHash: hash,
              },
            },
          };
        }
      } else if (response.status !== 503) {
        await response.body?.cancel();
        break;
      } else {
        await response.body?.cancel();
      }
    }
    return { unanswered: { token: proof, paymentHash: hash } };
  }
}
