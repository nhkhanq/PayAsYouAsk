import type { PollState } from "@payasyouask/fiber";

export type AddressRefusalCode = "ADDRESS_INVALID" | "ADDRESS_NETWORK_MISMATCH";
export type AddressCheck = { readonly ok: true } | { readonly refuse: AddressRefusalCode };

export type PreparedTransfer = {
  /** The hash of the signed transaction, final before it is broadcast. */
  readonly txHash: string;
  /** The signed transaction, serialised as hex, so the same one can be broadcast again. */
  readonly signedTx: string;
};

/** As CKB's `get_transaction` reports it; `undefined` when the node does not know the hash. */
export type CkbTransactionStatus =
  "sent" | "pending" | "proposed" | "committed" | "unknown" | "rejected";

export type VoucherWallet = {
  readonly checkAddress: (address: string) => Promise<AddressCheck>;
  /** Builds and signs a transfer from the voucher wallet; sends nothing. */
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

// CKB RPC get_transaction: `rejected` is recently removed from the pool, and `unknown` right after
// a broadcast can mean not seen yet, so only `committed` and `rejected` end the wait.
export function toTransferObservation(status: CkbTransactionStatus | undefined): PollState {
  if (status === "committed") return "reached";
  if (status === "rejected") return "failed";
  return "pending";
}

export type TransferQueue = {
  readonly run: <T>(task: () => Promise<T>) => Promise<T>;
};

// Two transfers prepared before either is broadcast could pick the same input cells, so the
// section from choosing inputs to broadcasting runs one at a time.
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
