import { creditAccountId, parseCreditKey } from "@payasyouask/core";
import type { CreditLedger } from "#src/credit/credit-ledger.ts";
import type { QuoteTable } from "#src/pricing/quote.ts";
import type { CapRefusalCode, UnpaidRefusalCode, UsageBudget } from "#src/usage/usage-ledger.ts";

const USE_ID_BYTES = 16;

export type SpendRefusalCode =
  | "CREDIT_KEY_INVALID"
  | "CREDIT_ACCOUNT_UNKNOWN"
  | "CREDIT_INSUFFICIENT"
  | "MODEL_UNKNOWN"
  | CapRefusalCode
  | UnpaidRefusalCode;

export type CreditUse = {
  readonly accountId: string;
  readonly model: string;
  readonly priceUsdMicros: bigint;
  readonly outputCapTokens: number;
};

/** `release`: the use was not delivered (a refused image), so nothing is charged. */
export type Served<T> = { readonly charge: T } | { readonly release: T };

export type SpendResult<T> =
  | { readonly ok: T; readonly use: CreditUse; readonly chargedUsdMicros: bigint }
  | { readonly refuse: SpendRefusalCode; readonly resumesAtMs?: number };

export type CreditSpender = {
  /** Charges only a use served to the end; a throw or a release charges nothing and rethrows. */
  readonly spend: <T>(
    request: { readonly creditKey: string; readonly model: string; readonly client?: string },
    serve: (use: CreditUse) => Promise<Served<T>>,
  ) => Promise<SpendResult<T>>;
};

export function createCreditSpender(options: {
  readonly ledger: CreditLedger;
  readonly prices: QuoteTable;
  readonly budget?: UsageBudget;
  /** How long a use holds its cap unit; a use served later is still counted. */
  readonly holdMs: number;
  readonly now: () => number;
  readonly randomBytes: (size: number) => Uint8Array;
}): CreditSpender {
  const { ledger, prices, budget, holdMs, now, randomBytes } = options;

  return {
    async spend<T>(
      { creditKey, model, client }: Parameters<CreditSpender["spend"]>[0],
      serve: (use: CreditUse) => Promise<Served<T>>,
    ): Promise<SpendResult<T>> {
      const key = parseCreditKey(creditKey);
      if ("refuse" in key) return key;
      const entry = prices.get(model);
      if (entry === undefined) return { refuse: "MODEL_UNKNOWN" };
      const accountId = creditAccountId(key.ok);
      const useId = Buffer.from(randomBytes(USE_ID_BYTES)).toString("hex");
      const nowMs = now();
      const capped = budget?.reserve(model, useId, nowMs + holdMs, nowMs, client);
      if (capped !== undefined && "refuse" in capped) return capped;
      // Credit is held only after every refusal that costs nothing, and before any provider call.
      const held = ledger.reserveUse(accountId, useId, entry.priceUsdMicros);
      if ("refuse" in held) {
        budget?.release(useId);
        return held;
      }
      budget?.markPaid(useId);
      const use: CreditUse = {
        accountId,
        model,
        priceUsdMicros: entry.priceUsdMicros,
        outputCapTokens: entry.outputCapTokens,
      };
      let served: Served<T>;
      try {
        served = await serve(use);
      } catch (error) {
        // Never charged: a failed or interrupted use gives its credit and cap unit back.
        ledger.releaseUse(useId);
        budget?.release(useId);
        throw error;
      }
      if ("release" in served) {
        ledger.releaseUse(useId);
        budget?.release(useId);
        return { ok: served.release, use, chargedUsdMicros: 0n };
      }
      const committedAtMs = now();
      ledger.commitUse(useId, model, committedAtMs);
      budget?.commit(useId, model, committedAtMs);
      return { ok: served.charge, use, chargedUsdMicros: entry.priceUsdMicros };
    },
  };
}
