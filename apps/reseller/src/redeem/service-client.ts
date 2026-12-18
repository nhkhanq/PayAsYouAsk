import { CREDIT_HELD_BY } from "@payasyouask/core";

export const SERVICE_TOPUP_REFUSAL_CODES = [
  "CREDIT_CAP_REACHED",
  "CREDIT_VALUE_INVALID",
  "ACCOUNT_INVALID",
  "REDEMPTION_ID_REUSED",
  "TOPUP_ALREADY_CREDITED",
] as const;
export type ServiceTopUpRefusalCode = (typeof SERVICE_TOPUP_REFUSAL_CODES)[number];

export const SERVICE_CONFIRM_REFUSAL_CODES = ["TOPUP_UNKNOWN", "TOPUP_NOT_PAID"] as const;
export type ServiceConfirmRefusalCode = (typeof SERVICE_CONFIRM_REFUSAL_CODES)[number];

export type ServiceTopUp = {
  readonly paymentHashHex: string;
  readonly invoice: string;
  readonly amountShannons: bigint;
  readonly valueUsdCents: bigint;
};

/** `unknown`: no answer, a wait or an unexpected one; never a refusal, since it may have worked. */
export type TopUpReply =
  | { readonly ok: ServiceTopUp }
  | { readonly refuse: ServiceTopUpRefusalCode }
  | { readonly unknown: string };

export type ConfirmReply =
  | { readonly ok: { readonly balanceUsdMicros: bigint } }
  | { readonly refuse: ServiceConfirmRefusalCode }
  | { readonly unknown: string };

export type ServiceClient = {
  readonly requestTopUp: (input: {
    readonly accountId: string;
    readonly valueUsdCents: bigint;
    readonly redemptionId: string;
  }) => Promise<TopUpReply>;
  readonly confirmTopUp: (paymentHashHex: string) => Promise<ConfirmReply>;
};

const PAYMENT_HASH_PATTERN = /^0x[0-9a-f]{64}$/;
const AMOUNT_PATTERN = /^\d{1,30}$/;

type Answer = { readonly status: number; readonly body: Record<string, unknown> };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const amountOf = (value: unknown): bigint | undefined =>
  typeof value === "string" && AMOUNT_PATTERN.test(value) ? BigInt(value) : undefined;
const refusalOf = <T extends string>(codes: readonly T[], body: Record<string, unknown>) =>
  codes.find((code) => code === body.error);

function parseTopUp(body: Record<string, unknown>): ServiceTopUp | undefined {
  const { paymentHash, invoice, heldBy } = body;
  const amountShannons = amountOf(body.amountShannons);
  const valueUsdCents = amountOf(body.valueUsdCents);
  const isValid =
    typeof paymentHash === "string" &&
    PAYMENT_HASH_PATTERN.test(paymentHash) &&
    typeof invoice === "string" &&
    invoice !== "" &&
    heldBy === CREDIT_HELD_BY &&
    amountShannons !== undefined &&
    valueUsdCents !== undefined;
  return isValid
    ? { paymentHashHex: paymentHash, invoice, amountShannons, valueUsdCents }
    : undefined;
}

export function createServiceClient(options: {
  readonly serviceUrl: string;
  readonly fetch: typeof fetch;
  readonly timeoutMs: number;
}): ServiceClient {
  const { serviceUrl, timeoutMs } = options;

  async function post(path: string, body: unknown): Promise<Answer | { readonly unknown: string }> {
    let response: Response;
    let parsed: unknown;
    try {
      response = await options.fetch(`${serviceUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      parsed = await response.json();
    } catch (error) {
      // Converted to an outcome: no readable answer, so the request may or may not have worked.
      return { unknown: error instanceof Error ? error.name : "SERVICE_UNREACHABLE" };
    }
    return isRecord(parsed)
      ? { status: response.status, body: parsed }
      : { unknown: "BODY_INVALID" };
  }

  const unknownOf = (answer: Answer): { readonly unknown: string } => ({
    unknown:
      typeof answer.body.error === "string" ? answer.body.error : `HTTP_${String(answer.status)}`,
  });

  return {
    async requestTopUp({ accountId, valueUsdCents, redemptionId }) {
      const answer = await post("/v1/credit/topups", {
        accountId,
        valueUsdCents: String(valueUsdCents),
        redemptionId,
      });
      if ("unknown" in answer) return answer;
      const topUp = answer.status === 201 ? parseTopUp(answer.body) : undefined;
      if (topUp !== undefined) return { ok: topUp };
      const refuse = refusalOf(SERVICE_TOPUP_REFUSAL_CODES, answer.body);
      return refuse === undefined || answer.status >= 500 ? unknownOf(answer) : { refuse };
    },

    async confirmTopUp(paymentHashHex) {
      const answer = await post(`/v1/credit/topups/${paymentHashHex}/confirm`, {});
      if ("unknown" in answer) return answer;
      const balanceUsdMicros = amountOf(answer.body.balanceUsdMicros);
      const isCredited =
        answer.status === 200 &&
        answer.body.status === "credited" &&
        balanceUsdMicros !== undefined;
      if (isCredited) return { ok: { balanceUsdMicros } };
      const refuse = refusalOf(SERVICE_CONFIRM_REFUSAL_CODES, answer.body);
      return refuse === undefined || answer.status >= 500 ? unknownOf(answer) : { refuse };
    },
  };
}
