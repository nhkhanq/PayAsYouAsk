// Limits a user sets on their own spending, checked before each payment. They never move money.
export const SPENDING_LIMIT_REFUSAL_CODES = ["DAILY_LIMIT_REACHED", "MODEL_LIMIT_REACHED"] as const;
export type SpendingLimitRefusalCode = (typeof SPENDING_LIMIT_REFUSAL_CODES)[number];

export type SpendingLimits = {
  /** The most all uses may cost in one local day, price plus fee. Absent: no daily limit. */
  readonly dailyShannons?: bigint;
  /** The most each listed model may cost in one local day, price plus fee. */
  readonly perModelShannons: ReadonlyMap<string, bigint>;
};

export type Spend = {
  readonly id: string;
  readonly model: string;
  /** Price plus routing fee: what the user's node sent, or may have sent. */
  readonly totalShannons: bigint;
  readonly atMs: number;
  /** False while the payment is not confirmed; it counts as spent all the same. */
  readonly isConfirmed: boolean;
};

export type SpendingCheck = { readonly ok: true } | { readonly refuse: SpendingLimitRefusalCode };

export const NO_SPENDING_LIMITS: SpendingLimits = { perModelShannons: new Map() };

export function hasSpendingLimit(limits: SpendingLimits): boolean {
  return limits.dailyShannons !== undefined || limits.perModelShannons.size > 0;
}

export function startOfLocalDayMs(nowMs: number): number {
  return new Date(nowMs).setHours(0, 0, 0, 0);
}

export function spentTodayShannons(
  spends: readonly Spend[],
  nowMs: number,
  model?: string,
): bigint {
  const dayStartMs = startOfLocalDayMs(nowMs);
  return spends
    .filter((spend) => spend.atMs >= dayStartMs && (model === undefined || spend.model === model))
    .reduce((sum, spend) => sum + spend.totalShannons, 0n);
}

// Every spend counts, confirmed or not: an unconfirmed payment may still have gone out.
export function checkSpendingLimits(input: {
  readonly limits: SpendingLimits;
  readonly spends: readonly Spend[];
  readonly model: string;
  readonly nextShannons: bigint;
  readonly nowMs: number;
}): SpendingCheck {
  const { limits, spends, model, nextShannons, nowMs } = input;
  const daily = limits.dailyShannons;
  if (daily !== undefined && spentTodayShannons(spends, nowMs) + nextShannons > daily) {
    return { refuse: "DAILY_LIMIT_REACHED" };
  }
  const perModel = limits.perModelShannons.get(model);
  if (
    perModel !== undefined &&
    spentTodayShannons(spends, nowMs, model) + nextShannons > perModel
  ) {
    return { refuse: "MODEL_LIMIT_REACHED" };
  }
  return { ok: true };
}
