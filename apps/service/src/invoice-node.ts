import { createHash } from "node:crypto";
import type { FiberCurrency } from "@payasyouask/core";
import {
  FiberRpcError,
  isOutcomeUnknown,
  type CkbInvoiceStatus,
  type FiberRpcClient,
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

const toHex256 = (bytes: Uint8Array): string => `0x${Buffer.from(bytes).toString("hex")}`;

export function createFiberInvoiceNode(options: {
  readonly client: FiberRpcClient;
  readonly currency: FiberCurrency;
}): InvoiceNode {
  const { client, currency } = options;
  return {
    async createInvoice({ priceShannons, invoiceExpirySec, preimage }) {
      // sha256, so that sha256(preimage) = payment hash (invoice-protocol.mdx:53) and the L402
      // check can prove payment from the preimage alone.
      const paymentHashHex = `0x${createHash("sha256").update(preimage).digest("hex")}`;
      let created;
      try {
        created = await client.newInvoice({
          amount: priceShannons,
          currency,
          expiry: invoiceExpirySec,
          hash_algorithm: "sha256",
          payment_preimage: toHex256(preimage),
        });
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
    },
    async readInvoiceStatus(paymentHash) {
      return (await client.getInvoice(toHex256(paymentHash))).status;
    },
  };
}
