import { checkCreditTopUp, USD_MICROS_PER_CENT } from "@payasyouask/core";

export const CREDIT_HISTORY_MAX_ENTRIES = 100;

export type CreditHistoryEntry = {
  readonly kind: "topup" | "use";
  readonly amountUsdMicros: bigint;
  readonly model?: string;
  readonly atMs: number;
  readonly balanceAfterUsdMicros: bigint;
};

export type CreditAccountState = {
  readonly balanceUsdMicros: bigint;
  readonly history: readonly CreditHistoryEntry[];
};

export type TopUpInvoice = {
  readonly paymentHashHex: string;
  readonly invoiceAddress: string;
  readonly amountShannons: bigint;
};

export type TopUpStatus = "pending" | "credited" | "notPaid";

export type TopUp = {
  readonly redemptionId: string;
  readonly accountId: string;
  readonly valueUsdCents: bigint;
  /** Counts against the cap until then; a later `Paid` is still credited. */
  readonly holdUntilMs: number;
  readonly status: TopUpStatus;
  /** Absent while the node has not confirmed the invoice; such a top-up is never saved. */
  readonly invoice?: TopUpInvoice;
};

export type CreditState = {
  readonly accounts: Readonly<Record<string, CreditAccountState>>;
  readonly topUps: readonly (TopUp & { readonly invoice: TopUpInvoice })[];
};

export type CreditView = {
  readonly balanceUsdMicros: bigint;
  readonly reservedUsdMicros: bigint;
  readonly pendingTopUpUsdMicros: bigint;
  readonly history: readonly CreditHistoryEntry[];
};

export type ReserveTopUp =
  | { readonly ok: TopUp }
  | { readonly existing: TopUp }
  | { readonly refuse: "CREDIT_CAP_REACHED" | "CREDIT_VALUE_INVALID" | "REDEMPTION_ID_REUSED" }
  | { readonly refuse: "TOO_MANY_UNPAID"; readonly resumesAtMs: number }
  | { readonly wait: "SERVICE_BUSY" };

/** Top-ups issued and not yet paid, held against the cap: per caller and over all callers. */
export type TopUpLimits = { readonly unpaidPerClient: number; readonly unpaidMax: number };

export type ReserveUse =
  { readonly ok: true } | { readonly refuse: "CREDIT_ACCOUNT_UNKNOWN" | "CREDIT_INSUFFICIENT" };

export type CreditTopUpResult =
  { readonly ok: bigint } | { readonly refuse: "TOPUP_UNKNOWN" | "TOPUP_NOT_PAID" };

export type CreditLedger = {
  readonly reserveTopUp: (
    request: {
      readonly redemptionId: string;
      readonly accountId: string;
      readonly valueUsdCents: bigint;
      readonly capUsdCents: bigint;
      readonly client?: string;
    },
    holdUntilMs: number,
    nowMs: number,
  ) => ReserveTopUp;
  readonly attachInvoice: (redemptionId: string, invoice: TopUpInvoice) => void;
  /** Only a top-up whose invoice was never handed out; an issued one is ended by `markNotPaid`. */
  readonly releaseTopUp: (redemptionId: string) => void;
  readonly findTopUp: (paymentHashHex: string) => TopUp | undefined;
  /** Idempotent per payment hash; never refused for the cap, since the value was paid. */
  readonly creditTopUp: (paymentHashHex: string, nowMs: number) => CreditTopUpResult;
  readonly markNotPaid: (paymentHashHex: string) => void;
  readonly balanceOf: (accountId: string) => bigint | undefined;
  readonly reserveUse: (accountId: string, useId: string, priceUsdMicros: bigint) => ReserveUse;
  readonly commitUse: (useId: string, model: string, nowMs: number) => void;
  readonly releaseUse: (useId: string) => void;
  readonly view: (accountId: string, nowMs: number) => CreditView | undefined;
  readonly exportState: () => CreditState;
};

type Account = { balanceUsdMicros: bigint; history: CreditHistoryEntry[] };
type Use = { readonly accountId: string; readonly priceUsdMicros: bigint };

export function createCreditLedger(options: {
  readonly state?: CreditState;
  /** Saves after each change; without it the credit lives in memory only. */
  readonly persistence?: { readonly request: () => void };
  readonly limits?: TopUpLimits;
}): CreditLedger {
  const { persistence, limits } = options;
  const accounts = new Map<string, Account>(
    Object.entries(options.state?.accounts ?? {}).map(([id, account]) => [
      id,
      { balanceUsdMicros: account.balanceUsdMicros, history: [...account.history] },
    ]),
  );
  const byHash = new Map<string, TopUp>();
  const byRedemption = new Map<string, TopUp>();
  for (const topUp of options.state?.topUps ?? []) {
    byHash.set(topUp.invoice.paymentHashHex, topUp);
    byRedemption.set(topUp.redemptionId, topUp);
  }
  const uses = new Map<string, Use>();
  // In memory only: the caller's address is not written to the credit file.
  const clients = new Map<string, string>();

  const save = (): void => {
    persistence?.request();
  };

  // An old top-up the redemption has replaced is updated by its hash only, never put back.
  function store(previous: TopUp, topUp: TopUp): void {
    const current = byRedemption.get(topUp.redemptionId);
    if (current === undefined || current === previous) byRedemption.set(topUp.redemptionId, topUp);
    if (topUp.invoice !== undefined) byHash.set(topUp.invoice.paymentHashHex, topUp);
  }

  const heldUnpaid = (nowMs: number): TopUp[] =>
    [...byRedemption.values()].filter(
      (topUp) => topUp.status === "pending" && topUp.holdUntilMs > nowMs,
    );

  function checkLimits(client: string | undefined, nowMs: number): ReserveTopUp | undefined {
    if (limits === undefined) return undefined;
    const held = heldUnpaid(nowMs);
    if (held.length >= limits.unpaidMax) return { wait: "SERVICE_BUSY" };
    const byClient = held.filter((topUp) => clients.get(topUp.redemptionId) === client);
    if (client === undefined || byClient.length < limits.unpaidPerClient) return undefined;
    const resumesAtMs = Math.min(...byClient.map((topUp) => topUp.holdUntilMs));
    return { refuse: "TOO_MANY_UNPAID", resumesAtMs };
  }

  function pendingOf(accountId: string, nowMs: number): bigint {
    let pendingUsdMicros = 0n;
    for (const topUp of byRedemption.values()) {
      const isHeld = topUp.status === "pending" && topUp.holdUntilMs > nowMs;
      if (isHeld && topUp.accountId === accountId)
        pendingUsdMicros += topUp.valueUsdCents * USD_MICROS_PER_CENT;
    }
    return pendingUsdMicros;
  }

  function reservedOf(accountId: string): bigint {
    let reservedUsdMicros = 0n;
    for (const use of uses.values()) {
      if (use.accountId === accountId) reservedUsdMicros += use.priceUsdMicros;
    }
    return reservedUsdMicros;
  }

  function record(account: Account, entry: CreditHistoryEntry): void {
    account.history.push(entry);
    if (account.history.length > CREDIT_HISTORY_MAX_ENTRIES) {
      account.history.splice(0, account.history.length - CREDIT_HISTORY_MAX_ENTRIES);
    }
  }

  return {
    reserveTopUp(request, holdUntilMs, nowMs) {
      const { redemptionId, accountId, valueUsdCents, capUsdCents, client } = request;
      const known = byRedemption.get(redemptionId);
      // A lapsed issued top-up stays findable by its hash; the redemption gets a new invoice.
      const isReplaceable =
        known !== undefined &&
        known.status !== "credited" &&
        known.invoice !== undefined &&
        known.holdUntilMs <= nowMs;
      if (known !== undefined && !isReplaceable) {
        const isSame = known.accountId === accountId && known.valueUsdCents === valueUsdCents;
        return isSame ? { existing: known } : { refuse: "REDEMPTION_ID_REUSED" };
      }
      const limited = checkLimits(client, nowMs);
      if (limited !== undefined) return limited;
      const checked = checkCreditTopUp({
        balanceUsdMicros: accounts.get(accountId)?.balanceUsdMicros ?? 0n,
        pendingUsdMicros: pendingOf(accountId, nowMs),
        valueUsdMicros: valueUsdCents * USD_MICROS_PER_CENT,
        capUsdMicros: capUsdCents * USD_MICROS_PER_CENT,
      });
      if ("refuse" in checked) return checked;
      const topUp: TopUp = {
        redemptionId,
        accountId,
        valueUsdCents,
        holdUntilMs,
        status: "pending",
      };
      byRedemption.set(redemptionId, topUp);
      if (client === undefined) clients.delete(redemptionId);
      else clients.set(redemptionId, client);
      return { ok: topUp };
    },

    attachInvoice(redemptionId, invoice) {
      const topUp = byRedemption.get(redemptionId);
      if (topUp === undefined || topUp.invoice !== undefined) return;
      store(topUp, { ...topUp, invoice });
      save();
    },

    releaseTopUp(redemptionId) {
      if (byRedemption.get(redemptionId)?.invoice !== undefined) return;
      byRedemption.delete(redemptionId);
      clients.delete(redemptionId);
    },

    findTopUp: (paymentHashHex) => byHash.get(paymentHashHex),

    creditTopUp(paymentHashHex, nowMs) {
      const topUp = byHash.get(paymentHashHex);
      if (topUp === undefined) return { refuse: "TOPUP_UNKNOWN" };
      const account = accounts.get(topUp.accountId) ?? { balanceUsdMicros: 0n, history: [] };
      if (topUp.status === "credited") return { ok: account.balanceUsdMicros };
      account.balanceUsdMicros += topUp.valueUsdCents * USD_MICROS_PER_CENT;
      record(account, {
        kind: "topup",
        amountUsdMicros: topUp.valueUsdCents * USD_MICROS_PER_CENT,
        atMs: nowMs,
        balanceAfterUsdMicros: account.balanceUsdMicros,
      });
      accounts.set(topUp.accountId, account);
      store(topUp, { ...topUp, status: "credited" });
      save();
      return { ok: account.balanceUsdMicros };
    },

    markNotPaid(paymentHashHex) {
      const topUp = byHash.get(paymentHashHex);
      if (topUp?.status !== "pending") return;
      store(topUp, { ...topUp, status: "notPaid" });
      save();
    },

    balanceOf: (accountId) => accounts.get(accountId)?.balanceUsdMicros,

    // Synchronous, and counts every held use, so concurrent uses can never overdraw the credit.
    reserveUse(accountId, useId, priceUsdMicros) {
      const account = accounts.get(accountId);
      if (account === undefined) return { refuse: "CREDIT_ACCOUNT_UNKNOWN" };
      if (uses.has(useId)) return { ok: true };
      if (account.balanceUsdMicros - reservedOf(accountId) < priceUsdMicros) {
        return { refuse: "CREDIT_INSUFFICIENT" };
      }
      uses.set(useId, { accountId, priceUsdMicros });
      return { ok: true };
    },

    commitUse(useId, model, nowMs) {
      const use = uses.get(useId);
      const account = use === undefined ? undefined : accounts.get(use.accountId);
      if (use === undefined || account === undefined) return;
      uses.delete(useId);
      account.balanceUsdMicros -= use.priceUsdMicros;
      record(account, {
        kind: "use",
        amountUsdMicros: use.priceUsdMicros,
        model,
        atMs: nowMs,
        balanceAfterUsdMicros: account.balanceUsdMicros,
      });
      save();
    },

    releaseUse(useId) {
      uses.delete(useId);
    },

    view(accountId, nowMs) {
      const account = accounts.get(accountId);
      if (account === undefined) return undefined;
      return {
        balanceUsdMicros: account.balanceUsdMicros,
        reservedUsdMicros: reservedOf(accountId),
        pendingTopUpUsdMicros: pendingOf(accountId, nowMs),
        history: [...account.history],
      };
    },

    exportState() {
      const topUps: (TopUp & { readonly invoice: TopUpInvoice })[] = [];
      for (const topUp of byHash.values()) {
        if (topUp.invoice !== undefined) topUps.push({ ...topUp, invoice: topUp.invoice });
      }
      return {
        accounts: Object.fromEntries(
          [...accounts].map(([id, account]) => [
            id,
            { balanceUsdMicros: account.balanceUsdMicros, history: [...account.history] },
          ]),
        ),
        topUps,
      };
    },
  };
}
