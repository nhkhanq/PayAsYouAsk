// One paid use over L402, whatever is bought: ask, check the price against the caller's ceiling,
// pay the invoice from the caller's own Fiber node, then ask again with the proof and read what was
// bought. A payment that cannot be confirmed is never paid again: the caller resumes with its token.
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

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type UseRequest = {
  readonly url: string;
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
  /** The most this one use may cost, price and routing fee. */
  readonly maxTotalShannons: bigint;
  /** A token from an earlier run whose payment could not be confirmed. */
  readonly resumeToken?: string | undefined;
};

export type UseReceipt = {
  /** 0 on a resume: the price was read when the payment was first made. */
  readonly priceShannons: bigint;
  /** What the caller's node paid in routing fees, not the service's estimate. */
  readonly feeShannons: bigint;
  readonly paymentHash: string;
};

export type UseResult<T> =
  | { readonly ok: { readonly served: T; readonly receipt: UseReceipt } }
  /** Nothing was paid. */
  | { readonly refused: string; readonly message: string }
  /** Paid or maybe paid; run again with this token to finish without paying twice. */
  | { readonly unconfirmed: { readonly token: string; readonly paymentHash: string } }
  /** Paid; the service did not serve it after several tries. Run again with the token. */
  | { readonly unanswered: { readonly token: string; readonly paymentHash: string } };

const SERVE_ATTEMPTS = 3;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export async function readJson(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => undefined);
  return isRecord(body) ? body : {};
}

export const amountOf = (value: unknown): bigint | undefined =>
  typeof value === "string" && /^\d{1,30}$/.test(value) ? BigInt(value) : undefined;

/** `read` returns undefined for a 200 it cannot read: that use is asked again with the same proof. */
export async function payPerUse<T>(
  request: UseRequest,
  payer: Payer,
  fetch: FetchLike,
  read: (response: Response) => Promise<T | undefined>,
): Promise<UseResult<T>> {
  const { url, body, headers } = request;
  let token = request.resumeToken;
  let priceShannons = 0n;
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
    if (price + fee > request.maxTotalShannons) {
      return {
        refused: "ABOVE_MAX",
        message: `This use costs ${String(price + fee)} shannons with the fee, above your maximum. Not paid.`,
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
    const paymentHash = readL402TokenPaymentHash(token);
    if (paymentHash === undefined) {
      return {
        refused: "TOKEN_MALFORMED",
        message: "The service's token could not be read. Not paid.",
      };
    }
    const outcome = await payer.pay(parsed.invoice, paymentHash);
    if ("failed" in outcome) {
      return { refused: "PAYMENT_FAILED", message: `${outcome.failed}. Not paid.` };
    }
    if ("unknown" in outcome) return { unconfirmed: { token, paymentHash } };
    return serveWith(token, outcome.paid.preimageHex, outcome.paid.feeShannons);
  }

  const paymentHash = readL402TokenPaymentHash(token);
  if (paymentHash === undefined) {
    return {
      refused: "TOKEN_MALFORMED",
      message: "This token could not be read. Nothing was paid now.",
    };
  }
  const outcome = await payer.check(paymentHash);
  if ("failed" in outcome) {
    return { refused: "PAYMENT_FAILED", message: `${outcome.failed}. Not paid.` };
  }
  if ("unknown" in outcome) return { unconfirmed: { token, paymentHash } };
  return serveWith(token, outcome.paid.preimageHex, outcome.paid.feeShannons);

  async function serveWith(
    proof: string,
    preimageHex: string,
    feeShannons: bigint,
  ): Promise<UseResult<T>> {
    const hash = readL402TokenPaymentHash(proof) ?? "";
    const authorization = formatL402Authorization({ token: proof, preimageHex });
    for (let attempt = 1; attempt <= SERVE_ATTEMPTS; attempt += 1) {
      const response = await fetch(url, {
        method: "POST",
        headers: { ...headers, authorization },
        body,
      });
      if (response.status === 200) {
        const served = await read(response);
        if (served !== undefined) {
          return { ok: { served, receipt: { priceShannons, feeShannons, paymentHash: hash } } };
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
