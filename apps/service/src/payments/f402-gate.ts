import {
  checkInvoiceWithinQuote,
  mintF402Token,
  verifyF402Authorization,
  F402_TOKEN_ID_BYTES,
  type F402Grant,
  type F402RefusalCode,
} from "@payasyouask/core";
import { isOutcomeUnknown, type CkbInvoiceStatus } from "@payasyouask/fiber";
import type { InvoiceNode } from "#src/payments/invoice-node.ts";
import { createPendingChallenges } from "#src/payments/pending-challenges.ts";
import type { QuoteBook } from "#src/pricing/quote-book.ts";
import type { Quote } from "#src/pricing/quote.ts";
import type { CapRefusalCode, UnpaidRefusalCode, UsageBudget } from "#src/usage/usage-ledger.ts";
import type { UsedTokenStore } from "#src/payments/used-tokens.ts";

export const INVOICE_EXPIRY_SEC = 600n;
// Past the invoice expiry plus the payment time: it bounds the retries, not the payment.
export const TOKEN_LIFETIME_MS = 3_600_000;
const PREIMAGE_BYTES = 32;
const MAX_PENDING_CHALLENGES = 10_000;

export type Challenge = {
  readonly token: string;
  readonly invoiceAddress: string;
  readonly paymentHashHex: string;
  readonly priceShannons: bigint;
  readonly feeShannons: bigint;
  readonly totalShannons: bigint;
  readonly validUntilMs: number;
};

export type ChallengeRefusalCode =
  | "MODEL_UNKNOWN"
  | "IDEMPOTENCY_KEY_REUSED"
  | "RATE_STALE"
  | "RATE_MISSING"
  | "INVOICE_ABOVE_QUOTE"
  | CapRefusalCode
  | UnpaidRefusalCode;
export type AuthorizeRefusalCode = F402RefusalCode | "TOKEN_MODEL_MISMATCH" | "INVOICE_NOT_PAID";
/** We can't confirm yet: the client retries the same request or token, never asks for another. */
export type WaitCode = "INVOICE_UNCONFIRMED" | "PAYMENT_UNCONFIRMED" | "SERVICE_BUSY";

export type ChallengeResult =
  | { readonly ok: Challenge }
  | { readonly refuse: ChallengeRefusalCode; readonly resumesAtMs?: number }
  | { readonly wait: WaitCode };

export type AuthorizeResult<T> =
  | { readonly ok: T; readonly grant: F402Grant }
  | { readonly refuse: AuthorizeRefusalCode }
  | { readonly wait: WaitCode };

export type F402Gate = {
  readonly challenge: (request: {
    readonly model: string;
    readonly bodyHash: string;
    readonly idempotencyKey?: string;
    /** The caller's address, to limit how many unpaid challenges one client holds. */
    readonly client?: string;
  }) => Promise<ChallengeResult>;
  /** Serves once per token; if `serve` throws, the token stays retryable and the error rethrows. */
  readonly authorize: <T>(
    request: { readonly authorization: string; readonly model: string },
    serve: (grant: F402Grant) => Promise<T>,
  ) => Promise<AuthorizeResult<T>>;
};

type Draft = {
  readonly quote: Quote;
  readonly preimage: Uint8Array;
  readonly tokenId: Uint8Array;
  readonly expiresAtMs: number;
  readonly client: string | undefined;
};

type Pending = {
  readonly bodyHash: string;
  // Kept only until the node confirms the invoice, so a lost reply is retried with the same hash.
  draft: Draft | undefined;
  attempt: Promise<ChallengeResult>;
};

const INVOICE_UNCONFIRMED: ChallengeResult = { wait: "INVOICE_UNCONFIRMED" };

type StatusDecision = "paid" | "PAYMENT_UNCONFIRMED" | "INVOICE_NOT_PAID";

// Only Paid is paid; Received is a hold, not a payment (CkbInvoiceStatus, rpc README:1424-1435).
const STATUS_DECISION: Readonly<Record<CkbInvoiceStatus, StatusDecision>> = {
  Paid: "paid",
  Open: "PAYMENT_UNCONFIRMED",
  Received: "PAYMENT_UNCONFIRMED",
  Cancelled: "INVOICE_NOT_PAID",
  Expired: "INVOICE_NOT_PAID",
};

export function createF402Gate(options: {
  readonly f402RootKey: Uint8Array;
  readonly node: InvoiceNode;
  readonly usedTokens: UsedTokenStore;
  readonly quotes: QuoteBook;
  readonly now: () => number;
  readonly randomBytes: (size: number) => Uint8Array;
  /** Caps: a unit is reserved before the invoice, so a paid request is never refused later. */
  readonly budget?: UsageBudget;
}): F402Gate {
  const { f402RootKey, node, usedTokens, quotes, now, randomBytes, budget } = options;
  const pending = createPendingChallenges<Pending>({ maxEntries: MAX_PENDING_CHALLENGES });

  async function issue(draft: Draft): Promise<ChallengeResult> {
    const { quote, preimage, tokenId, expiresAtMs } = draft;
    let invoice;
    try {
      invoice = await node.createInvoice({
        priceShannons: quote.priceShannons,
        invoiceExpirySec: INVOICE_EXPIRY_SEC,
        preimage,
      });
    } catch (error) {
      if (isOutcomeUnknown(error)) return INVOICE_UNCONFIRMED;
      throw error;
    }
    // The node's own report: an invoice above the quote is never handed to the user.
    if (
      "refuse" in checkInvoiceWithinQuote({ invoiceAmountShannons: invoice.amountShannons, quote })
    ) {
      return { refuse: "INVOICE_ABOVE_QUOTE" };
    }
    // The invoice exists only now, perhaps minutes after the first reservation when a retry issued
    // it: hold the unit for as long as this invoice can be paid. If the unit had lapsed and the cap
    // or the client's limit is reached by now, the invoice is never handed out.
    const issuedAtMs = now();
    const held = budget?.extend(
      quote.model,
      tokenIdHex(draft),
      issuedAtMs + Number(INVOICE_EXPIRY_SEC) * 1000,
      issuedAtMs,
      draft.client,
    );
    if (held !== undefined && "refuse" in held) return held;
    const token = mintF402Token({
      tokenId,
      f402RootKey,
      paymentHash: new Uint8Array(Buffer.from(invoice.paymentHashHex.slice(2), "hex")),
      model: quote.model,
      outputCapTokens: quote.outputCapTokens,
      priceShannons: quote.priceShannons,
      expiresAtMs,
    });
    const { invoiceAddress, paymentHashHex } = invoice;
    return {
      ok: {
        token,
        invoiceAddress,
        paymentHashHex,
        priceShannons: quote.priceShannons,
        feeShannons: quote.feeShannons,
        totalShannons: quote.totalShannons,
        validUntilMs: quote.validUntilMs,
      },
    };
  }

  const tokenIdHex = (draft: Draft): string => Buffer.from(draft.tokenId).toString("hex");

  async function issuePending(key: string, entry: Pending, draft: Draft): Promise<ChallengeResult> {
    try {
      const result = await issue(draft);
      if ("ok" in result) entry.draft = undefined;
      // A refused invoice was never handed out: its unit must not hold the cap.
      if ("refuse" in result) budget?.release(tokenIdHex(draft));
      return result;
    } catch (error) {
      pending.delete(key);
      budget?.release(tokenIdHex(draft));
      throw error;
    }
  }

  // The unit stays reserved while a retry of the same key may still issue the invoice.
  async function issueReserved(draft: Draft): Promise<ChallengeResult> {
    try {
      const result = await issue(draft);
      if (!("ok" in result)) budget?.release(tokenIdHex(draft));
      return result;
    } catch (error) {
      budget?.release(tokenIdHex(draft));
      throw error;
    }
  }

  async function settle(key: string, entry: Pending): Promise<ChallengeResult> {
    const seen = entry.attempt;
    const result = await seen;
    if (!("wait" in result) || entry.draft === undefined) return result;
    if (entry.attempt === seen) entry.attempt = issuePending(key, entry, entry.draft);
    return entry.attempt;
  }

  return {
    async challenge({ model, bodyHash, idempotencyKey, client }) {
      const nowMs = now();
      // A retry keeps the invoice and quote it was first issued with, even if the rate has gone stale.
      const known =
        idempotencyKey === undefined ? undefined : pending.get(idempotencyKey, nowMs)?.value;
      if (idempotencyKey !== undefined && known !== undefined) {
        return known.bodyHash === bodyHash
          ? settle(idempotencyKey, known)
          : { refuse: "IDEMPOTENCY_KEY_REUSED" };
      }
      const quoted = quotes.quote(model);
      if ("refuse" in quoted) return quoted;
      const draft: Draft = {
        quote: quoted.ok,
        preimage: randomBytes(PREIMAGE_BYTES),
        tokenId: randomBytes(F402_TOKEN_ID_BYTES),
        expiresAtMs: nowMs + TOKEN_LIFETIME_MS,
        client,
      };
      // Before any invoice: a refused request costs nothing and never meets a payment.
      const reserved = budget?.reserve(
        quoted.ok.model,
        tokenIdHex(draft),
        // Held only while the invoice can be paid, not for the token's lifetime, so an unpaid
        // challenge frees its unit soon. A use paid after the unit lapsed is still served and counted.
        nowMs + Number(INVOICE_EXPIRY_SEC) * 1000,
        nowMs,
        client,
      );
      if (reserved !== undefined && "refuse" in reserved) return reserved;
      if (idempotencyKey === undefined) return issueReserved(draft);
      const entry: Pending = { bodyHash, draft, attempt: Promise.resolve(INVOICE_UNCONFIRMED) };
      const isStored = pending.set(
        idempotencyKey,
        { expiresAtMs: draft.expiresAtMs, value: entry },
        nowMs,
      );
      if (!isStored) budget?.release(tokenIdHex(draft));
      return isStored ? settle(idempotencyKey, entry) : { wait: "SERVICE_BUSY" };
    },

    async authorize({ authorization, model }, serve) {
      const check = verifyF402Authorization({
        authorization,
        f402RootKey,
        nowMs: now(),
        isTokenUsed: usedTokens.isUsed,
      });
      if ("refuse" in check) return check;
      const grant = check.ok;
      // A token priced by another table (an image) must not buy a chat use.
      if (grant.model !== model || !quotes.has(grant.model)) {
        return { refuse: "TOKEN_MODEL_MISMATCH" };
      }
      let status: CkbInvoiceStatus;
      try {
        status = await node.readInvoiceStatus(grant.paymentHash);
      } catch (error) {
        if (isOutcomeUnknown(error)) return { wait: "PAYMENT_UNCONFIRMED" };
        throw error;
      }
      const decision = STATUS_DECISION[status];
      if (decision === "PAYMENT_UNCONFIRMED") return { wait: decision };
      if (decision !== "paid") return { refuse: decision };
      // Rechecked after the await: the token may have expired during the status read.
      const nowMs = now();
      if (nowMs >= grant.expiresAtMs) return { refuse: "TOKEN_EXPIRED" };
      // Synchronous after the await, so two concurrent retries cannot both claim.
      if (!usedTokens.claim(grant.tokenId, grant.expiresAtMs, nowMs)) {
        return { refuse: "TOKEN_REUSED" };
      }
      // Paid: even if serving fails and the token stays retryable, it is no longer an open challenge.
      budget?.markPaid(grant.tokenId);
      try {
        const served = await serve(grant);
        usedTokens.markServed(grant.tokenId);
        budget?.commit(grant.tokenId, grant.model, now());
        return { ok: served, grant };
      } catch (error) {
        usedTokens.release(grant.tokenId);
        throw error;
      }
    },
  };
}
