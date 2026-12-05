import { createHash } from "node:crypto";
import type { FiberCurrency } from "@payasyouask/core";
import {
  FiberRpcError,
  isOutcomeUnknown,
  type CkbInvoiceStatus,
  type FiberRpcClient,
  type NewInvoiceParams,
} from "@payasyouask/fiber";

export type IssuedInvoice = {
  readonly invoiceAddress: string;
  readonly paymentHashHex: string;
  readonly amountShannons: bigint | undefined;
};

export type InvoiceNode = {
  /** Throws `FiberRpcError`; when `isOutcomeUnknown`, retry with the same preimage only. */
  readonly createInvoice: (input: {
    readonly priceShannons: bigint;
    readonly invoiceExpirySec: bigint;
    readonly preimage: Uint8Array;
  }) => Promise<IssuedInvoice>;
  readonly readInvoiceStatus: (paymentHash: Uint8Array) => Promise<CkbInvoiceStatus>;
};

export type HoldInvoiceNode = Pick<InvoiceNode, "readInvoiceStatus"> & {
  /** Throws `FiberRpcError`; when `isOutcomeUnknown`, retry with the same payment hash only. */
  readonly createHoldInvoice: (input: {
    readonly priceShannons: bigint;
    readonly invoiceExpirySec: bigint;
    readonly finalExpiryDeltaMs: bigint;
    readonly paymentHash: Uint8Array;
  }) => Promise<IssuedInvoice>;
  readonly settleHold: (input: {
    readonly paymentHash: Uint8Array;
    readonly preimage: Uint8Array;
  }) => Promise<void>;
  readonly cancelHold: (paymentHash: Uint8Array) => Promise<CkbInvoiceStatus>;
};

const toHex256 = (bytes: Uint8Array): string => `0x${Buffer.from(bytes).toString("hex")}`;

export function createFiberInvoiceNode(options: {
  readonly client: FiberRpcClient;
  readonly currency: FiberCurrency;
}): InvoiceNode & HoldInvoiceNode {
  const { client, currency } = options;

  async function createOrFind(params: NewInvoiceParams, paymentHashHex: string) {
    let created;
    try {
      created = await client.newInvoice(params);
    } catch (error) {
      // A lost reply, or "invoice already exists" on its retry: the invoice may exist. Only this
      // service knows the preimage, so an invoice under its hash is the one asked for.
      const canExist =
        isOutcomeUnknown(error) || (error instanceof FiberRpcError && error.code === "RPC_ERROR");
      if (!canExist) throw error;
      // A lost lookup leaves the outcome unknown, so it must not surface as the definite error.
      created = await client.getInvoice(paymentHashHex).catch((lookupError: unknown) => {
        throw isOutcomeUnknown(lookupError) ? lookupError : error;
      });
    }
    return {
      invoiceAddress: created.invoice_address,
      paymentHashHex: created.invoice.data.payment_hash,
      amountShannons: created.invoice.amount,
    };
  }

  return {
    createInvoice({ priceShannons, invoiceExpirySec, preimage }) {
      // sha256, so that sha256(preimage) = payment hash (invoice-protocol.mdx:53) and the L402
      // check can prove payment from the preimage alone.
      const paymentHashHex = `0x${createHash("sha256").update(preimage).digest("hex")}`;
      const params: NewInvoiceParams = {
        amount: priceShannons,
        currency,
        expiry: invoiceExpirySec,
        hash_algorithm: "sha256",
        payment_preimage: toHex256(preimage),
      };
      return createOrFind(params, paymentHashHex);
    },
    createHoldInvoice({ priceShannons, invoiceExpirySec, finalExpiryDeltaMs, paymentHash }) {
      // A hash without a preimage makes a hold invoice (rpc README:687-690).
      const paymentHashHex = toHex256(paymentHash);
      const params: NewInvoiceParams = {
        amount: priceShannons,
        currency,
        expiry: invoiceExpirySec,
        final_expiry_delta: finalExpiryDeltaMs,
        hash_algorithm: "sha256",
        payment_hash: paymentHashHex,
      };
      return createOrFind(params, paymentHashHex);
    },
    async settleHold({ paymentHash, preimage }) {
      await client.settleInvoice({
        payment_hash: toHex256(paymentHash),
        payment_preimage: toHex256(preimage),
      });
    },
    async cancelHold(paymentHash) {
      return (await client.cancelInvoice(toHex256(paymentHash))).status;
    },
    async readInvoiceStatus(paymentHash) {
      return (await client.getInvoice(toHex256(paymentHash))).status;
    },
  };
}
