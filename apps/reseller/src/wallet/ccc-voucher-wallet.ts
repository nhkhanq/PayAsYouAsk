// Written against @ckb-ccc/core 1.23.0: client ownership, signing and serialising checked there.
import { ccc } from "@ckb-ccc/core";
import type { AddressCheck, VoucherWallet } from "#src/wallet/voucher-wallet.ts";

export type VoucherWalletErrorCode = "FLOAT_TOO_LOW";

export class VoucherWalletError extends Error {
  override readonly name = "VoucherWalletError";
  readonly code: VoucherWalletErrorCode;
  readonly shortfallShannons: bigint;

  constructor(code: VoucherWalletErrorCode, shortfallShannons: bigint, options?: ErrorOptions) {
    super(`the voucher wallet needs ${String(shortfallShannons)} more shannons`, options);
    this.code = code;
    this.shortfallShannons = shortfallShannons;
  }
}

const MAINNET_PREFIX = "ckb1";

// In 1.23.0 TransactionLike rejects CCC's own Transaction under exactOptionalPropertyTypes; at run
// time Transaction.from returns a Transaction unchanged, so nothing is converted.
const asTransactionLike = (tx: ccc.Transaction): ccc.TransactionLike =>
  tx as unknown as ccc.TransactionLike;

export function openTestnetClient(ckbRpcUrl: string | undefined): ccc.Owner<ccc.Client> {
  return ckbRpcUrl === undefined
    ? ccc.ClientPublicTestnet.open()
    : ccc.ClientPublicTestnet.open({ urls: [ckbRpcUrl] });
}

export async function checkTestnetAddress(
  client: ccc.Client,
  address: string,
): Promise<AddressCheck> {
  if (address.toLowerCase().startsWith(MAINNET_PREFIX)) {
    return { refuse: "ADDRESS_NETWORK_MISMATCH" };
  }
  try {
    await ccc.Address.fromString(address, client);
    return { ok: true };
  } catch {
    // Converted to an outcome: CCC throws on a bad checksum, payload or prefix.
    return { refuse: "ADDRESS_INVALID" };
  }
}

export function serialiseTransaction(tx: ccc.Transaction): string {
  return ccc.hexFrom(tx.toBytes());
}

export function deserialiseTransaction(signedTx: string): ccc.Transaction {
  return ccc.Transaction.fromBytes(signedTx);
}

export function voucherWalletAddress(
  client: ccc.Client,
  voucherWalletKey: string,
): Promise<string> {
  return new ccc.SignerCkbPrivateKey(client, voucherWalletKey).getRecommendedAddress();
}

export function createCccVoucherWallet(input: {
  readonly client: ccc.Client;
  readonly voucherWalletKey: string;
}): VoucherWallet {
  const { client } = input;
  const signer = new ccc.SignerCkbPrivateKey(client, input.voucherWalletKey);
  return {
    checkAddress: (address) => checkTestnetAddress(client, address),
    prepareTransfer: async ({ toAddress, amountShannons }) => {
      const { script: lock } = await ccc.Address.fromString(toAddress, client);
      const tx = ccc.Transaction.from({ outputs: [{ capacity: amountShannons, lock }] });
      try {
        await tx.completeInputsByCapacity(signer);
        await tx.completeFeeBy(signer);
      } catch (error) {
        if (error instanceof ccc.ErrorTransactionInsufficientCapacity) {
          throw new VoucherWalletError("FLOAT_TOO_LOW", error.amount, { cause: error });
        }
        throw error;
      }
      // signTransaction adds cell deps and witnesses before signing, so the hash is taken after.
      const signed = await signer.signTransaction(asTransactionLike(tx));
      return { txHash: signed.hash(), signedTx: serialiseTransaction(signed) };
    },
    // client.sendTransaction, not signer.sendTransaction, which would prepare and sign again.
    broadcast: (signedTx) =>
      client.sendTransaction(asTransactionLike(deserialiseTransaction(signedTx))),
    // markUnusable, not markTransactions: the change output may never exist if the node never
    // got the transaction.
    reserveInputs: (signedTx) =>
      client.cache.markUnusable(
        ...deserialiseTransaction(signedTx).inputs.map((input) => input.previousOutput),
      ),
    readStatus: async (txHash) => (await client.getTransaction(txHash))?.status,
  };
}
