// Pays from the caller's own fnn node over its JSON-RPC. Fiber pushes no events, so the payment
// is polled until Success or Failed; a payment still in flight at the deadline is "unknown".
import { createFiberRpcClient, isOutcomeUnknown, type PaymentResult } from "@payasyouask/fiber";
import type { Payer, PayOutcome } from "#src/pay-per-ask.ts";

export type FnnPayerOptions = {
  readonly rpcUrl: string;
  readonly authToken?: string;
  /** Per thousand; a reseller's routing fee is its commission, so the fnn default of 5 is too low. */
  readonly maxFeeRatePerThousand: bigint;
  readonly waitMs: number;
  readonly pollMs: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
};

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export function outcomeOf(payment: PaymentResult): PayOutcome | undefined {
  if (payment.status === "Success" && payment.payment_preimage !== undefined) {
    return { paid: { preimageHex: payment.payment_preimage, feeShannons: payment.fee } };
  }
  if (payment.status === "Failed") return { failed: payment.failed_error ?? "The payment failed" };
  return undefined;
}

export function createFnnPayer(options: FnnPayerOptions): Payer {
  const client = createFiberRpcClient({
    url: options.rpcUrl,
    ...(options.authToken === undefined ? {} : { authToken: options.authToken }),
  });
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;

  const waitFor = async (paymentHash: string): Promise<PayOutcome> => {
    const deadline = now() + options.waitMs;
    while (now() < deadline) {
      try {
        const outcome = outcomeOf(await client.getPayment(paymentHash));
        if (outcome !== undefined) return outcome;
      } catch {
        // Recovered: a read that fails says nothing of the payment; poll again until the deadline.
      }
      await sleep(options.pollMs);
    }
    return { unknown: true };
  };

  return {
    async invoiceAmount(invoice) {
      try {
        return (await client.parseInvoice(invoice)).invoice.amount;
      } catch {
        // Converted to an outcome: an invoice the node cannot read is not paid.
        return undefined;
      }
    },
    async pay(invoice, paymentHash) {
      try {
        const sent = await client.sendPayment({
          invoice,
          max_fee_rate: options.maxFeeRatePerThousand,
        });
        const outcome = outcomeOf(sent);
        if (outcome !== undefined) return outcome;
      } catch (error) {
        // Refused before sending: nothing was paid. An unknown outcome is polled like a sent one.
        if (!isOutcomeUnknown(error)) {
          return { failed: error instanceof Error ? error.message : "The payment was refused" };
        }
      }
      return waitFor(paymentHash);
    },
    check: waitFor,
  };
}
