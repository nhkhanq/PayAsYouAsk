import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createFakeVoucherWallet } from "#test/fixtures/fake-voucher-wallet.ts";
import { issueVouchers } from "#src/vouchers/issue-vouchers.ts";
import { createLogger } from "#src/logging/logger.ts";
import { createRedeemVoucher, reserveSendingInputs } from "#src/redeem/redeem-voucher.ts";
import {
  loadVoucherFile,
  openVoucherStore,
  type VoucherFileWriter,
} from "#src/vouchers/voucher-store.ts";
import { createTransferQueue } from "#src/wallet/voucher-wallet.ts";

const ISSUED_ID = "a1".repeat(32);
const SENDING_ID = "b2".repeat(32);
const GIFT_ID = "c3".repeat(32);
const GIFT = { voucherId: ISSUED_ID, createdAtMs: 1000, expiresAtMs: 9000 };

// The atomic writer flushes the directory, which some systems refuse; this test is about which
// records each save carries, not the flush.
const plainWrite: VoucherFileWriter = (path, body) => {
  writeFileSync(path, body);
  return Promise.resolve();
};

function fileWithGift(): string {
  const path = join(mkdtempSync(join(tmpdir(), "reseller-smoke-")), "vouchers.json");
  writeFileSync(
    path,
    JSON.stringify({
      version: 1,
      vouchers: {
        [ISSUED_ID]: { state: "issued", valueUsdCents: "10", issuedAtMs: 1000 },
        [SENDING_ID]: {
          state: "sending",
          valueUsdCents: "5",
          issuedAtMs: 1000,
          address: "ckt1qyqaddressa",
          amountShannons: "20000000000",
          txHash: `0x${"cd".repeat(32)}`,
          signedTx: "0xfeedaa",
        },
      },
      gifts: { [GIFT_ID]: GIFT },
    }),
  );
  return path;
}

describe("the smoke run's voucher store", () => {
  it("keeps the gifts already in the file through the smoke run's issue and redemption", async () => {
    const path = fileWithGift();
    const { store, file } = openVoucherStore({ path, write: plainWrite });
    const wallet = createFakeVoucherWallet();
    expect(await reserveSendingInputs(file.vouchers.values(), wallet)).toBe(1);
    expect(wallet.reserved).toEqual(["0xfeedaa"]);

    const issued = await issueVouchers({
      count: 1,
      valueUsdCents: 200n,
      randomBytes: (size) => new Uint8Array(randomBytes(size)),
      nowMs: 2000,
      store,
    });
    if (!("ok" in issued)) throw new Error(`voucher not issued: ${issued.refuse}`);
    expect(loadVoucherFile(path).gifts.get(GIFT_ID)).toEqual(GIFT);

    const redeem = createRedeemVoucher({
      store,
      wallet,
      queue: createTransferQueue(),
      rate: () => 100_000n,
      logger: createLogger({ secrets: [], write: () => undefined }),
      confirmWaitMs: 50,
      pollIntervalMs: 1,
      now: () => 3000,
    });
    const [voucher] = issued.ok;
    expect(await redeem({ code: voucher?.code ?? "", address: "ckt1qyqaddressb" })).toHaveProperty(
      "confirmed",
    );

    const after = loadVoucherFile(path);
    expect(after.gifts.get(GIFT_ID)).toEqual(GIFT);
    expect(after.vouchers.size).toBe(3);
    expect(after.vouchers.get(ISSUED_ID)?.state).toBe("issued");
    expect(openVoucherStore({ path, write: plainWrite }).store.getGift(GIFT_ID)).toEqual(GIFT);
  });

  it("opens a missing file as an empty store with no gifts", () => {
    const path = join(mkdtempSync(join(tmpdir(), "reseller-smoke-")), "vouchers.json");
    const { store, file } = openVoucherStore({ path, write: plainWrite });
    expect(file.gifts.size).toBe(0);
    expect(store.list()).toEqual([]);
  });

  it("refuses a file with a broken gift with VOUCHER_FILE_CORRUPT, as the run's start does", () => {
    const path = fileWithGift();
    writeFileSync(path, JSON.stringify({ version: 1, vouchers: {}, gifts: { [GIFT_ID]: GIFT } }));
    expect(() => openVoucherStore({ path, write: plainWrite })).toThrow(
      expect.objectContaining({ code: "VOUCHER_FILE_CORRUPT" }),
    );
  });
});
