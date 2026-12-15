import { checkInvoiceWithinQuote, isCreditAccountId, type RateQuote } from "@payasyouask/core";
import { isOutcomeUnknown, type CkbInvoiceStatus } from "@payasyouask/fiber";
import type { CreditLedger, TopUp, TopUpInvoice } from "#src/credit/credit-ledger.ts";
import type { InvoiceNode } from "#src/payments/invoice-node.ts";
import type { QuoteBook } from "#src/pricing/quote-book.ts";

export const TOPUP_INVOICE_EXPIRY_SEC = 600n;
// Past the invoice expiry plus the payment time; a top-up paid later is still credited.
export const TOPUP_HOLD_MS = Number(TOPUP_INVOICE_EXPIRY_SEC) * 1000 + 3_600_000;
const PREIMAGE_BYTES = 32;
const REDEMPTION_ID_PATTERN = /^[0-9a-f]{64}$/;
const PAYMENT_HASH_PATTERN = /^0x[0-9a-f]{64}$/;

export type TopUpRefusalCode =
  | "ACCOUNT_INVALID"
  | "CREDIT_VALUE_INVALID"
  | "CREDIT_CAP_REACHED"
  | "REDEMPTION_ID_INVALID"
  | "REDEMPTION_ID_REUSED"
  | "TOPUP_ALREADY_CREDITED"
  | "RATE_STALE"
  | "RATE_MISSING"
  | "INVOICE_ABOVE_QUOTE";
export type ConfirmRefusalCode = "TOPUP_UNKNOWN" | "TOPUP_NOT_PAID";
/** We can't confirm yet: the caller sends the same request again, never a new one. */
export type CreditWaitCode =
  "INVOICE_UNCONFIRMED" | "PAYMENT_UNCONFIRMED" | "CREDIT_UNSAVED" | "SERVICE_BUSY";

export type IssuedTopUp = TopUpInvoice & { readonly valueUsdCents: bigint };

export type IssueResult =
  | { readonly ok: IssuedTopUp }
  | { readonly refuse: TopUpRefusalCode }
  | { readonly refuse: "TOO_MANY_UNPAID"; readonly resumesAtMs: number }
  | { readonly wait: CreditWaitCode };

export type ConfirmResult =
  | { readonly ok: { readonly balanceUsdMicros: bigint } }
  | { readonly refuse: ConfirmRefusalCode }
  | { readonly wait: CreditWaitCode };

export type CreditTopUps = {
  readonly issue: (request: {
    readonly accountId: string;
    readonly valueUsdCents: bigint;
    readonly redemptionId: string;
    /** The caller's address, to limit the unpaid top-ups one caller holds. */
    readonly client?: string;
  }) => Promise<IssueResult>;
  readonly confirm: (paymentHashHex: string) => Promise<ConfirmResult>;
};

type Draft = {
  readonly preimage: Uint8Array;
  quote: RateQuote | undefined;
  attempt: Promise<IssueResult> | undefined;
};

type StatusDecision = "paid" | "PAYMENT_UNCONFIRMED" | "TOPUP_NOT_PAID";

// Only Paid credits; Received is a hold, not a payment (CkbInvoiceStatus, rpc README:1424-1435).
const STATUS_DECISION: Readonly<Record<CkbInvoiceStatus, StatusDecision>> = {
  Paid: "paid",
  Open: "PAYMENT_UNCONFIRMED",
  Received: "PAYMENT_UNCONFIRMED",
  Cancelled: "TOPUP_NOT_PAID",
  Expired: "TOPUP_NOT_PAID",
};

const issuedOf = (topUp: TopUp, invoice: TopUpInvoice): IssuedTopUp => ({
  ...invoice,
  valueUsdCents: topUp.valueUsdCents,
});

export function createCreditTopUps(options: {
  readonly ledger: CreditLedger;
  readonly node: InvoiceNode;
  readonly quotes: Pick<QuoteBook, "quoteUsdCents">;
  readonly capUsdCents: bigint;
  readonly now: () => number;
  readonly randomBytes: (size: number) => Uint8Array;
  /** Writes the credit file and waits for it; false when the write failed. */
  readonly save: () => Promise<boolean>;
}): CreditTopUps {
  const { ledger, node, quotes, capUsdCents, now, randomBytes, save } = options;
  // Kept only until the node confirms the invoice, so a lost reply is retried with the same hash.
  const drafts = new Map<string, Draft>();

  async function saved<T>(result: T): Promise<T | { readonly wait: "CREDIT_UNSAVED" }> {
    return (await save()) ? result : { wait: "CREDIT_UNSAVED" };
  }

  function end(redemptionId: string): void {
    drafts.delete(redemptionId);
    ledger.releaseTopUp(redemptionId);
  }

  async function createInvoice(topUp: TopUp, draft: Draft): Promise<IssueResult> {
    const { redemptionId } = topUp;
    if (draft.quote === undefined) {
      const quoted = quotes.quoteUsdCents(topUp.valueUsdCents);
      if ("refuse" in quoted) {
        end(redemptionId);
        return quoted;
      }
      draft.quote = quoted.ok;
    }
    const { quote } = draft;
    let created;
    try {
      created = await node.createInvoice({
        priceShannons: quote.priceShannons,
        invoiceExpirySec: TOPUP_INVOICE_EXPIRY_SEC,
        preimage: draft.preimage,
      });
    } catch (error) {
      if (isOutcomeUnknown(error)) return { wait: "INVOICE_UNCONFIRMED" };
      end(redemptionId);
      throw error;
    }
    const within = checkInvoiceWithinQuote({
      invoiceAmountShannons: created.amountShannons,
      quote,
    });
    if ("refuse" in within) {
      end(redemptionId);
      return within;
    }
    const invoice: TopUpInvoice = {
      paymentHashHex: created.paymentHashHex,
      invoiceAddress: created.invoiceAddress,
      amountShannons: within.ok,
    };
    ledger.attachInvoice(redemptionId, invoice);
    drafts.delete(redemptionId);
    // The invoice is handed out only once it is on disk, so a paid top-up is never forgotten.
    return saved({ ok: issuedOf(topUp, invoice) });
  }

  function attempt(topUp: TopUp): Promise<IssueResult> {
    const draft = drafts.get(topUp.redemptionId) ?? {
      preimage: randomBytes(PREIMAGE_BYTES),
      quote: undefined,
      attempt: undefined,
    };
    drafts.set(topUp.redemptionId, draft);
    if (draft.attempt !== undefined) return draft.attempt;
    const running = createInvoice(topUp, draft).finally(() => {
      draft.attempt = undefined;
    });
    draft.attempt = running;
    return running;
  }

  return {
    async issue({ accountId, valueUsdCents, redemptionId, client }) {
      if (!isCreditAccountId(accountId)) return { refuse: "ACCOUNT_INVALID" };
      if (!REDEMPTION_ID_PATTERN.test(redemptionId)) return { refuse: "REDEMPTION_ID_INVALID" };
      const nowMs = now();
      // Synchronous: two concurrent top-ups cannot both pass the cap.
      const reserved = ledger.reserveTopUp(
        {
          redemptionId,
          accountId,
          valueUsdCents,
          capUsdCents,
          ...(client === undefined ? {} : { client }),
        },
        nowMs + TOPUP_HOLD_MS,
        nowMs,
      );
      if ("refuse" in reserved || "wait" in reserved) return reserved;
      const topUp = "ok" in reserved ? reserved.ok : reserved.existing;
      if (topUp.status === "credited") return { refuse: "TOPUP_ALREADY_CREDITED" };
      const { invoice } = topUp;
      if (invoice !== undefined) return saved({ ok: issuedOf(topUp, invoice) });
      return attempt(topUp);
    },

    async confirm(paymentHashHex) {
      const topUp = PAYMENT_HASH_PATTERN.test(paymentHashHex)
        ? ledger.findTopUp(paymentHashHex)
        : undefined;
      if (topUp === undefined) return { refuse: "TOPUP_UNKNOWN" };
      if (topUp.status === "notPaid") return { refuse: "TOPUP_NOT_PAID" };
      if (topUp.status === "pending") {
        let status: CkbInvoiceStatus;
        try {
          status = await node.readInvoiceStatus(Buffer.from(paymentHashHex.slice(2), "hex"));
        } catch (error) {
          // Unknown is never a refusal: the top-up may be paid, so the same confirm is retried.
          if (isOutcomeUnknown(error)) return { wait: "PAYMENT_UNCONFIRMED" };
          throw error;
        }
        const decision = STATUS_DECISION[status];
        if (decision === "PAYMENT_UNCONFIRMED") return { wait: decision };
        if (decision === "TOPUP_NOT_PAID") {
          ledger.markNotPaid(paymentHashHex);
          return saved({ refuse: decision });
        }
      }
      const credited = ledger.creditTopUp(paymentHashHex, now());
      if ("refuse" in credited) return credited;
      return saved({ ok: { balanceUsdMicros: credited.ok } });
    },
  };
}
