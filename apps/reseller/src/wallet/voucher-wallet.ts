import type { PollState } from "@payasyouask/fiber";

export type AddressRefusalCode = "ADDRESS_INVALID" | "ADDRESS_NETWORK_MISMATCH";
export type AddressCheck = { readonly ok: true } | { readonly refuse: AddressRefusalCode };

export type PreparedTransfer = {
  readonly txHash: string;
  /** Kept so the same transaction can be broadcast again. */
  readonly signedTx: string;
};

/** `undefined` when the node does not know the hash. */
export type CkbTransactionStatus =
  "sent" | "pending" | "proposed" | "committed" | "unknown" | "rejected";

export type VoucherWallet = {
  readonly checkAddress: (address: string) => Promise<AddressCheck>;
  /** Sends nothing. */
  readonly prepareTransfer: (input: {
    readonly toAddress: string;
    readonly amountShannons: bigint;
  }) => Promise<PreparedTransfer>;
  /** A throw is ambiguous: the transaction may still have reached the node. */
  readonly broadcast: (signedTx: string) => Promise<string>;
  /** Keeps the transaction's input cells out of later transfers made by this process. */
  readonly reserveInputs: (signedTx: string) => Promise<void>;
  readonly readStatus: (txHash: string) => Promise<CkbTransactionStatus | undefined>;
};

// `unknown` can mean not seen yet, so only `committed` and `rejected` end the wait.
export function toTransferObservation(status: CkbTransactionStatus | undefined): PollState {
  if (status === "committed") return "reached";
  if (status === "rejected") return "failed";
  return "pending";
}

export type TransferQueue = {
  readonly run: <T>(task: () => Promise<T>) => Promise<T>;
};

// Two transfers prepared at once could pick the same cells, so they run one at a time.
export function createTransferQueue(): TransferQueue {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    run: <T>(task: () => Promise<T>): Promise<T> => {
      const result = tail.then(task, task);
      tail = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
}
