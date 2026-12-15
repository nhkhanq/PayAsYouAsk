import {
  isCreditAccountId,
  parseVoucherCode,
  type VoucherRedeemRefusalCode,
} from "@payasyouask/core";
import {
  FiberRpcError,
  type FiberRpcClient,
  type PaymentOutcome,
  type PayInput,
  type PayResult,
  type UserChannelOps,
} from "@payasyouask/fiber";
import type { Logger } from "#src/logging/logger.ts";
import {
  createInFlight,
  isGiftExpired,
  resolveVoucherCode,
  voucherIdOf,
} from "#src/redeem/redeem-voucher.ts";
import type { ServiceClient } from "#src/redeem/service-client.ts";
import {
  creditDestination,
  type CreditedRecord,
  type CreditingRecord,
  type VoucherStore,
} from "#src/vouchers/voucher-store.ts";

// The service is this node's direct peer, so no routing fee is due and none is accepted.
const MAX_FEE_RATE_PER_THOUSAND = 1n;
// fnn answers so for a payment hash it has no session for (same pattern as user-channel.ts).
const PAYMENT_NOT_FOUND_PATTERN = /not found/i;

export type RedeemCreditRefusalCode =
  | Exclude<
      VoucherRedeemRefusalCode,
      "ADDRESS_INVALID" | "ADDRESS_NETWORK_MISMATCH" | "VOUCHER_VALUE_TOO_SMALL"
    >
  | "ACCOUNT_INVALID"
  | "CREDIT_CAP_REACHED"
  | "CREDIT_VALUE_INVALID"
  | "CREDIT_PAYMENT_FAILED";

export type RedeemCreditResult =
  | { readonly refuse: RedeemCreditRefusalCode }
  /** Nothing was paid and the code is untouched: ask again later. */
  | { readonly unavailable: "SERVICE_UNAVAILABLE" | "PAYMENT_UNAVAILABLE" }
  | {
      readonly credited: { readonly valueUsdCents: bigint; readonly balanceUsdMicros: bigint };
    }
  /** "We can't confirm yet": the same code and account resume the same payment, never a new one. */
  | { readonly unconfirmed: { readonly valueUsdCents: bigint } };

export type RedeemCredit = (input: {
  readonly code: string;
  readonly accountId: string;
}) => Promise<RedeemCreditResult>;

export type CreditPayer = {
  readonly pay: (input: PayInput) => Promise<PayResult>;
  readonly waitForPayment: (paymentHash: string) => Promise<PaymentOutcome>;
  /** True only when the node says it has no payment for this hash: it was never sent. */
  readonly isNeverSent: (paymentHash: string) => Promise<boolean>;
};

export function createCreditPayer(
  client: Pick<FiberRpcClient, "getPayment">,
  ops: Pick<UserChannelOps, "pay" | "waitForPayment">,
): CreditPayer {
  return {
    pay: (input) => ops.pay(input),
    waitForPayment: (paymentHash) => ops.waitForPayment(paymentHash),
    async isNeverSent(paymentHash) {
      try {
        await client.getPayment(paymentHash);
        return false;
      } catch (error) {
        // Converted to an outcome: only a definite "not found" proves nothing was sent.
        return (
          error instanceof FiberRpcError &&
          error.code === "RPC_ERROR" &&
          PAYMENT_NOT_FOUND_PATTERN.test(error.message)
        );
      }
    },
  };
}

export function createRedeemCredit(options: {
  readonly store: VoucherStore;
  readonly service: ServiceClient;
  readonly payer: CreditPayer;
  /** The service node's key: an invoice from any other payee is refused before paying. */
  readonly servicePubkey: string;
  readonly logger: Logger;
  readonly now: () => number;
}): RedeemCredit {
  const { store, service, payer, logger } = options;
  const inFlight = createInFlight<RedeemCreditResult>();

  const unconfirmed = (record: { readonly valueUsdCents: bigint }): RedeemCreditResult => ({
    unconfirmed: { valueUsdCents: record.valueUsdCents },
  });

  const confirm = async (
    id: string,
    record: CreditingRecord | CreditedRecord,
  ): Promise<RedeemCreditResult> => {
    const log = logger.child({ voucherId: voucherIdOf(id), paymentHash: record.paymentHashHex });
    const confirmed = await service.confirmTopUp(record.paymentHashHex);
    if ("unknown" in confirmed) {
      log.warn("top-up paid, credit not confirmed yet", { reason: confirmed.unknown });
      return unconfirmed(record);
    }
    if ("refuse" in confirmed) {
      // Our node reports Success yet the service disagrees: the code stays used for the operator.
      log.error("top-up paid but the service refused it", { code: confirmed.refuse });
      return unconfirmed(record);
    }
    try {
      await store.markCredited(id, options.now());
    } catch (error) {
      // Recovered: the account is credited; the file says crediting, and a resume confirms again.
      log.error("credited record not saved; it stays crediting in the file", { error });
    }
    log.info("voucher redeemed to credit", { valueUsdCents: record.valueUsdCents });
    const { valueUsdCents } = record;
    return { credited: { valueUsdCents, balanceUsdMicros: confirmed.ok.balanceUsdMicros } };
  };

  const settle = async (
    id: string,
    record: CreditingRecord,
    outcome: Pick<PaymentOutcome, "outcome" | "lastObserved">,
  ): Promise<RedeemCreditResult> => {
    const log = logger.child({ voucherId: voucherIdOf(id), paymentHash: record.paymentHashHex });
    if (outcome.outcome === "reached") return confirm(id, record);
    if (outcome.outcome === "timeout") {
      log.warn("top-up payment not confirmed yet", {
        lastStatus: outcome.lastObserved?.status ?? "none",
      });
      return unconfirmed(record);
    }
    // Failed is terminal: the payment session ended and nothing was paid (rpc README:1634-1645).
    try {
      await store.releaseCrediting(id);
    } catch (error) {
      // Recovered: still crediting in the file, so a resume polls the same failed payment again.
      log.error("failed top-up not released; the code stays used until a retry", { error });
      return unconfirmed(record);
    }
    log.warn("top-up payment failed; the code is redeemable again");
    return { refuse: "CREDIT_PAYMENT_FAILED" };
  };

  const pay = async (id: string, record: CreditingRecord): Promise<RedeemCreditResult> => {
    const log = logger.child({ voucherId: voucherIdOf(id), paymentHash: record.paymentHashHex });
    let paid: PayResult;
    try {
      paid = await payer.pay({
        invoice: record.invoice,
        quote: {
          amountShannons: record.amountShannons,
          payeePublicKey: options.servicePubkey,
          currency: "Fibt",
          routingFeeShannons: 0n,
        },
        maxFeeRatePerThousand: MAX_FEE_RATE_PER_THOUSAND,
      });
    } catch (error) {
      // Converted to an outcome: the payment may have been sent, so the record stays crediting.
      log.warn("top-up payment outcome unknown", { error });
      return unconfirmed(record);
    }
    if ("wait" in paid) return unconfirmed(record);
    if ("refuse" in paid) {
      // Refused before send_payment: nothing was paid, so the code goes back to issued.
      log.error("top-up invoice refused before paying", { code: paid.refuse });
      return settle(id, record, { outcome: "failed", lastObserved: undefined });
    }
    return settle(id, record, paid);
  };

  const credit = async (
    id: string,
    accountId: string,
    valueUsdCents: bigint,
  ): Promise<RedeemCreditResult> => {
    const log = logger.child({ voucherId: voucherIdOf(id), account: accountId.slice(0, 12) });
    const topUp = await service.requestTopUp({ accountId, valueUsdCents, redemptionId: id });
    if ("unknown" in topUp) {
      store.release(id);
      log.warn("service did not issue a top-up", { reason: topUp.unknown });
      return { unavailable: "SERVICE_UNAVAILABLE" };
    }
    if ("refuse" in topUp) {
      store.release(id);
      log.info("redemption to credit refused", { refusal: topUp.refuse });
      const isConflict =
        topUp.refuse === "REDEMPTION_ID_REUSED" || topUp.refuse === "TOPUP_ALREADY_CREDITED";
      if (isConflict) log.error("the service already knows this voucher", { code: topUp.refuse });
      return { refuse: isConflict ? "VOUCHER_USED" : topUp.refuse };
    }
    let record: CreditingRecord;
    try {
      record = await store.markCrediting(id, {
        paymentHashHex: topUp.ok.paymentHashHex,
        invoice: topUp.ok.invoice,
        amountShannons: topUp.ok.amountShannons,
      });
    } catch (error) {
      // Converted to an outcome: without the saved payment hash nothing is paid.
      store.release(id);
      log.error("crediting record not saved; nothing paid", { error });
      return { unavailable: "PAYMENT_UNAVAILABLE" };
    }
    return pay(id, record);
  };

  // A crash may have come before or after send_payment: poll first, send only if never sent.
  const resume = async (id: string, record: CreditingRecord): Promise<RedeemCreditResult> =>
    (await payer.isNeverSent(record.paymentHashHex))
      ? pay(id, record)
      : settle(id, record, await payer.waitForPayment(record.paymentHashHex));

  return async ({ code, accountId }) => {
    const parsed = parseVoucherCode(code);
    if ("refuse" in parsed) return { refuse: parsed.refuse };
    if (!isCreditAccountId(accountId)) return { refuse: "ACCOUNT_INVALID" };
    const resolved = resolveVoucherCode(store, parsed.ok);
    const { id } = resolved;
    const destination = creditDestination(accountId);
    for (;;) {
      const running = inFlight.get(id);
      if (isGiftExpired(store, resolved, options.now())) return { refuse: "VOUCHER_EXPIRED" };
      const claim = store.claim(id, destination);
      if ("refuse" in claim) {
        logger.info("redemption to credit refused", {
          voucherId: voucherIdOf(id),
          refusal: claim.refuse,
        });
        return claim;
      }
      if ("claimed" in claim) {
        const work = credit(id, accountId, claim.claimed.valueUsdCents).catch((error: unknown) => {
          // Adds recovery: a claim not yet crediting paid nothing, so the code is released.
          if (store.get(id)?.state === "claimed") store.release(id);
          throw error;
        });
        return inFlight.track(id, work);
      }
      if (running !== undefined) {
        await Promise.allSettled([running]);
        continue;
      }
      const record = "resume" in claim ? claim.resume : undefined;
      if (record?.state === "credited") return inFlight.track(id, confirm(id, record));
      if (record?.state === "crediting") return inFlight.track(id, resume(id, record));
      // Cannot happen: a claim for credit only ever becomes crediting or credited.
      throw new Error("voucher claimed for credit with no redemption running");
    }
  };
}
