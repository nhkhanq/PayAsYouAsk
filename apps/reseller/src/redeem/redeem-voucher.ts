import {
  ONE_WAY_CHANNEL_RESERVE_SHANNONS,
  parseVoucherCode,
  redemptionAmountShannons,
  voucherRecordId,
  type VoucherRedeemRefusalCode,
} from "@payasyouask/core";
import { pollUntil } from "@payasyouask/fiber";
import type { Logger } from "#src/logging/logger.ts";
import type {
  GiftRecord,
  RedeemedRecord,
  SendingRecord,
  VoucherRecord,
  VoucherStore,
} from "#src/vouchers/voucher-store.ts";
import {
  toTransferObservation,
  type TransferQueue,
  type VoucherWallet,
} from "#src/wallet/voucher-wallet.ts";

export type RedeemedTransfer = {
  readonly txHash: string;
  readonly amountShannons: bigint;
  readonly reserveShannons: bigint;
  readonly valueUsdCents: bigint;
};

export type RedeemResult =
  | { readonly refuse: VoucherRedeemRefusalCode }
  /** Nothing was sent and the code is untouched: ask again later. */
  | { readonly unavailable: "RATE_UNAVAILABLE" | "TRANSFER_UNAVAILABLE" }
  | { readonly confirmed: RedeemedTransfer }
  /** "We can't confirm yet": retrying with the same code and address sends the same transaction. */
  | { readonly unconfirmed: RedeemedTransfer; readonly isRejected: boolean };

export type RedeemVoucher = (input: {
  readonly code: string;
  readonly address: string;
}) => Promise<RedeemResult>;

export type RedeemVoucherOptions = {
  readonly store: VoucherStore;
  readonly wallet: VoucherWallet;
  readonly queue: TransferQueue;
  readonly rate: () => bigint | undefined;
  readonly logger: Logger;
  readonly confirmWaitMs: number;
  readonly pollIntervalMs: number;
  readonly now: () => number;
};

export const voucherIdOf = (id: string): string => id.slice(0, 12);

export type ResolvedCode = { readonly id: string; readonly gift: GiftRecord | undefined };

// A gift code spends the voucher it was made from, so both codes share one single claim.
export function resolveVoucherCode(
  store: Pick<VoucherStore, "getGift">,
  codeBytes: Uint8Array,
): ResolvedCode {
  const codeId = voucherRecordId(codeBytes);
  const gift = store.getGift(codeId);
  return { id: gift?.voucherId ?? codeId, gift };
}

// Only an unclaimed voucher expires: a redemption begun in time still finishes after it.
export const isGiftExpired = (
  store: Pick<VoucherStore, "get">,
  { id, gift }: ResolvedCode,
  nowMs: number,
): boolean => gift !== undefined && store.get(id)?.state === "issued" && nowMs >= gift.expiresAtMs;

export type InFlight<T> = {
  readonly get: (id: string) => Promise<T> | undefined;
  readonly track: (id: string, work: Promise<T>) => Promise<T>;
};

// One redemption per code at a time; a second request for the same destination waits for it.
export function createInFlight<T>(): InFlight<T> {
  const running = new Map<string, Promise<T>>();
  return {
    get: (id) => running.get(id),
    track: (id, work) => {
      const tracked = work.finally(() => {
        if (running.get(id) === tracked) running.delete(id);
      });
      running.set(id, tracked);
      return tracked;
    },
  };
}

const transferOf = (record: SendingRecord | RedeemedRecord): RedeemedTransfer => ({
  txHash: record.txHash,
  amountShannons: record.amountShannons,
  reserveShannons: ONE_WAY_CHANNEL_RESERVE_SHANNONS,
  valueUsdCents: record.valueUsdCents,
});

// The CKB client forgets spent cells at a restart, so the inputs of transfers that may still be in
// the pool are reserved before any new transfer is built.
export async function reserveSendingInputs(
  records: Iterable<VoucherRecord>,
  wallet: Pick<VoucherWallet, "reserveInputs">,
): Promise<number> {
  const sending = [...records].filter((record) => record.state === "sending");
  for (const record of sending) await wallet.reserveInputs(record.signedTx);
  return sending.length;
}

export function createRedeemVoucher(options: RedeemVoucherOptions): RedeemVoucher {
  const { store, wallet, queue, logger } = options;
  const inFlight = createInFlight<RedeemResult>();
  const track = inFlight.track;

  const confirm = async (id: string, record: SendingRecord): Promise<RedeemResult> => {
    const log = logger.child({ voucherId: voucherIdOf(id), txHash: record.txHash });
    const outcome = await pollUntil({
      read: () => wallet.readStatus(record.txHash),
      observe: toTransferObservation,
      intervalMs: options.pollIntervalMs,
      timeoutMs: options.confirmWaitMs,
      // Converted to an outcome: an RPC error while polling means we can't confirm yet.
      isTransientError: () => true,
    });
    if (outcome.outcome === "reached") {
      try {
        await store.markRedeemed(id, options.now());
      } catch (error) {
        // Recovered: the transfer is committed and the code stays used in memory.
        log.error("redeemed record not saved; it stays sending in the file", { error });
      }
      log.info("voucher redeemed", { amountShannons: record.amountShannons });
      return { confirmed: transferOf(record) };
    }
    const isRejected = outcome.outcome === "failed";
    if (isRejected) {
      log.error("transfer rejected by the node; the code stays used until the operator acts");
    } else {
      log.warn("transfer not confirmed yet", { lastStatus: outcome.lastObserved ?? "none" });
    }
    return { unconfirmed: transferOf(record), isRejected };
  };

  const broadcast = async (id: string, record: SendingRecord): Promise<void> => {
    const log = logger.child({ voucherId: voucherIdOf(id), txHash: record.txHash });
    try {
      const sentHash = await wallet.broadcast(record.signedTx);
      if (sentHash !== record.txHash) log.error("node returned another hash", { sentHash });
      log.info("transfer broadcast", {
        amountShannons: record.amountShannons,
        address: record.address,
      });
    } catch (error) {
      // Converted to an outcome: the transaction may have reached the node, so it is polled and
      // its inputs are kept from the next transfer, which would otherwise conflict with it.
      log.warn("broadcast failed; checking the chain", { error });
      await wallet.reserveInputs(record.signedTx).catch((reserveError: unknown) => {
        log.error("inputs not reserved; a later transfer may conflict", { error: reserveError });
      });
    }
  };

  const pay = async (id: string, address: string, valueUsdCents: bigint): Promise<RedeemResult> => {
    const log = logger.child({ voucherId: voucherIdOf(id) });
    const amount = redemptionAmountShannons({
      valueUsdCents,
      ckbRateMicroUsdCentsPerCkb: options.rate(),
    });
    if ("refuse" in amount) {
      store.release(id);
      if (amount.refuse === "VOUCHER_VALUE_TOO_SMALL") return { refuse: amount.refuse };
      log.warn("no rate for a redemption", { refusal: amount.refuse });
      return { unavailable: "RATE_UNAVAILABLE" };
    }
    const amountShannons = amount.ok;
    const sent = await queue.run(async (): Promise<SendingRecord | undefined> => {
      const prepared = await wallet
        .prepareTransfer({ toAddress: address, amountShannons })
        .catch((error: unknown) => {
          // Converted to an outcome: nothing was signed or sent, so the code is released.
          log.error("transfer not prepared", { error, amountShannons });
          return undefined;
        });
      if (prepared === undefined) {
        store.release(id);
        return undefined;
      }
      let record: SendingRecord;
      try {
        record = await store.markSending(id, { amountShannons, ...prepared });
      } catch (error) {
        // Converted to an outcome: without the saved transaction nothing is broadcast.
        store.release(id);
        log.error("sending record not saved; nothing broadcast", { error });
        return undefined;
      }
      await broadcast(id, record);
      return record;
    });
    if (sent === undefined) return { unavailable: "TRANSFER_UNAVAILABLE" };
    return confirm(id, sent);
  };

  return async ({ code, address }) => {
    const parsed = parseVoucherCode(code);
    if ("refuse" in parsed) return { refuse: parsed.refuse };
    const addressCheck = await wallet.checkAddress(address);
    if ("refuse" in addressCheck) return { refuse: addressCheck.refuse };
    const resolved = resolveVoucherCode(store, parsed.ok);
    const { id } = resolved;
    for (;;) {
      const running = inFlight.get(id);
      if (isGiftExpired(store, resolved, options.now())) {
        logger.info("redemption refused", {
          voucherId: voucherIdOf(id),
          refusal: "VOUCHER_EXPIRED",
        });
        return { refuse: "VOUCHER_EXPIRED" };
      }
      const claim = store.claim(id, address);
      if ("refuse" in claim) {
        logger.info("redemption refused", { voucherId: voucherIdOf(id), refusal: claim.refuse });
        return claim;
      }
      if ("claimed" in claim) {
        const paid = pay(id, address, claim.claimed.valueUsdCents).catch((error: unknown) => {
          // Adds recovery: a claim still not sending broadcast nothing, so the code is released.
          if (store.get(id)?.state === "claimed") store.release(id);
          throw error;
        });
        return track(id, paid);
      }
      if ("resume" in claim && claim.resume.state === "redeemed") {
        return { confirmed: transferOf(claim.resume) };
      }
      if (running !== undefined) {
        await Promise.allSettled([running]);
        continue;
      }
      if ("resume" in claim && claim.resume.state === "sending") {
        const record = claim.resume;
        return track(
          id,
          broadcast(id, record).then(() => confirm(id, record)),
        );
      }
      // Cannot happen: every claim is tracked until it settles.
      throw new Error("voucher claimed with no redemption running");
    }
  };
}
