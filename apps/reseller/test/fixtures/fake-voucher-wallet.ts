import type {
  AddressCheck,
  CkbTransactionStatus,
  PreparedTransfer,
  VoucherWallet,
} from "#src/wallet/voucher-wallet.ts";

// Assumes what the CCC wallet does: a ckt1 address is testnet, ckb1 is mainnet, a signed
// transaction's hash is fixed before broadcast and broadcasting it returns that hash.
export type FakeVoucherWallet = VoucherWallet & {
  readonly prepared: { readonly toAddress: string; readonly amountShannons: bigint }[];
  readonly broadcasts: string[];
  readonly reserved: string[];
  /** True if two prepare-to-broadcast sections of different transfers ever overlapped. */
  readonly hasOverlap: () => boolean;
  statuses: (CkbTransactionStatus | undefined)[];
  failPrepare: Error | undefined;
  failBroadcast: Error | undefined;
  failReadStatus: Error | undefined;
};

export function createFakeVoucherWallet(): FakeVoucherWallet {
  let open = 0;
  let isOverlapSeen = false;
  let statusIndex = 0;
  const wallet: FakeVoucherWallet = {
    prepared: [],
    broadcasts: [],
    reserved: [],
    statuses: ["committed"],
    failPrepare: undefined,
    failBroadcast: undefined,
    failReadStatus: undefined,
    hasOverlap: () => isOverlapSeen,
    checkAddress: (address): Promise<AddressCheck> => {
      if (/^ckb1[0-9a-z]+$/.test(address)) {
        return Promise.resolve({ refuse: "ADDRESS_NETWORK_MISMATCH" });
      }
      return Promise.resolve(
        /^ckt1[0-9a-z]+$/.test(address) ? { ok: true } : { refuse: "ADDRESS_INVALID" },
      );
    },
    prepareTransfer: async (input): Promise<PreparedTransfer> => {
      open += 1;
      if (open > 1) isOverlapSeen = true;
      await new Promise((resolve) => setTimeout(resolve, 1));
      if (wallet.failPrepare !== undefined) {
        open -= 1;
        throw wallet.failPrepare;
      }
      wallet.prepared.push(input);
      const index = String(wallet.prepared.length).padStart(2, "0");
      return { txHash: `0x${index.repeat(32)}`, signedTx: `0xfeed${index}` };
    },
    broadcast: async (signedTx) => {
      if (open > 0) open -= 1;
      wallet.broadcasts.push(signedTx);
      await new Promise((resolve) => setTimeout(resolve, 1));
      if (wallet.failBroadcast !== undefined) throw wallet.failBroadcast;
      const index = signedTx.slice("0xfeed".length);
      return `0x${index.repeat(32)}`;
    },
    reserveInputs: (signedTx) => {
      wallet.reserved.push(signedTx);
      return Promise.resolve();
    },
    readStatus: () => {
      if (wallet.failReadStatus !== undefined) return Promise.reject(wallet.failReadStatus);
      const status = wallet.statuses[Math.min(statusIndex, wallet.statuses.length - 1)];
      statusIndex += 1;
      return Promise.resolve(status);
    },
  };
  return wallet;
}
