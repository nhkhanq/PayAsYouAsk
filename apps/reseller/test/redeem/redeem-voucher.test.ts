import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  formatVoucherCode,
  parseVoucherCode,
  VOUCHER_BYTES,
  voucherRecordId,
} from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import {
  createFakeVoucherWallet,
  type FakeVoucherWallet,
} from "#test/fixtures/fake-voucher-wallet.ts";
import { createLogger } from "#src/logging/logger.ts";
import { GIFT_LINK_TTL_MS, makeGift } from "#src/gifts/make-gift.ts";
import {
  createRedeemVoucher,
  reserveSendingInputs,
  type RedeemResult,
} from "#src/redeem/redeem-voucher.ts";
import {
  createVoucherStore,
  loadVoucherRecords,
  type VoucherFileWriter,
  type VoucherStore,
} from "#src/vouchers/voucher-store.ts";
import { createTransferQueue } from "#src/wallet/voucher-wallet.ts";

const ADDRESS_A = "ckt1qyqaddressa";
const ADDRESS_B = "ckt1qyqaddressb";
const MAINNET_ADDRESS = "ckb1qyqaddressa";
const SIMULATED_RATE = 100_000n;
// Two dollars at the simulated rate: 2000 CKB, the deposit included, nothing added.
const TWO_DOLLARS_SHANNONS = 200_000_000_000n;

type Setup = {
  readonly wallet: FakeVoucherWallet;
  readonly store: VoucherStore;
  readonly path: string;
  readonly lines: string[];
  readonly redeem: ReturnType<typeof createRedeemVoucher>;
  readonly issue: (valueUsdCents?: bigint) => Promise<string>;
  readonly idOf: (code: string) => string;
};

function idOf(code: string): string {
  const parsed = parseVoucherCode(code);
  if (!("ok" in parsed)) throw new Error("test code does not parse");
  return voucherRecordId(parsed.ok);
}

function setup(
  options: {
    readonly rate?: bigint | undefined;
    readonly confirmWaitMs?: number;
    readonly write?: VoucherFileWriter;
    readonly path?: string;
    readonly wallet?: FakeVoucherWallet;
    readonly rateFn?: () => bigint | undefined;
    readonly now?: () => number;
  } = {},
): Setup {
  const path = options.path ?? join(mkdtempSync(join(tmpdir(), "reseller-redeem-")), "v.json");
  const store = createVoucherStore({
    path,
    records: loadVoucherRecords(path),
    ...(options.write === undefined ? {} : { write: options.write }),
  });
  const wallet = options.wallet ?? createFakeVoucherWallet();
  const lines: string[] = [];
  const rate = "rate" in options ? options.rate : SIMULATED_RATE;
  const redeem = createRedeemVoucher({
    store,
    wallet,
    queue: createTransferQueue(),
    rate: options.rateFn ?? (() => rate),
    logger: createLogger({ secrets: [], write: (line) => lines.push(line) }),
    confirmWaitMs: options.confirmWaitMs ?? 50,
    pollIntervalMs: 1,
    now: options.now ?? (() => 5000),
  });
  const issue = async (valueUsdCents = 200n): Promise<string> => {
    const code = formatVoucherCode(new Uint8Array(randomBytes(VOUCHER_BYTES)));
    await store.add([{ id: idOf(code), valueUsdCents, issuedAtMs: 1000 }]);
    return code;
  };
  return { wallet, store, path, lines, redeem, issue, idOf };
}

const txHashOf = (result: RedeemResult): string | undefined =>
  "confirmed" in result
    ? result.confirmed.txHash
    : "unconfirmed" in result
      ? result.unconfirmed.txHash
      : undefined;

function mistype(code: string): string {
  const last = code.at(-1) === "0" ? "1" : "0";
  return `${code.slice(0, -1)}${last}`;
}

describe("redeeming a voucher", () => {
  it("pays value, reserve and change cell once to the address, recorded redeemed", async () => {
    const { wallet, store, redeem, issue } = setup();
    const code = await issue();
    const result = await redeem({ code, address: ADDRESS_A });
    expect(result).toEqual({
      confirmed: {
        txHash: `0x${"01".repeat(32)}`,
        amountShannons: TWO_DOLLARS_SHANNONS,
        reserveShannons: 10_000_000_000n,
        valueUsdCents: 200n,
      },
    });
    expect(wallet.prepared).toEqual([
      { toAddress: ADDRESS_A, amountShannons: TWO_DOLLARS_SHANNONS },
    ]);
    expect(wallet.broadcasts).toHaveLength(1);
    expect(store.get(idOf(code))?.state).toBe("redeemed");
  });

  it("refuses a used code for another address with VOUCHER_USED, sending nothing", async () => {
    const { wallet, redeem, issue } = setup();
    const code = await issue();
    await redeem({ code, address: ADDRESS_A });
    expect(await redeem({ code, address: ADDRESS_B })).toEqual({ refuse: "VOUCHER_USED" });
    expect(wallet.prepared).toHaveLength(1);
    expect(wallet.broadcasts).toHaveLength(1);
  });

  it("answers the same address again with the confirmed transfer, sending nothing", async () => {
    const { wallet, redeem, issue } = setup();
    const code = await issue();
    const first = await redeem({ code, address: ADDRESS_A });
    expect(await redeem({ code, address: ADDRESS_A })).toEqual(first);
    expect(wallet.broadcasts).toHaveLength(1);
  });

  it("refuses an unknown, a mistyped and a malformed code each with its own code", async () => {
    const { wallet, redeem, issue } = setup();
    const code = await issue();
    const unknown = formatVoucherCode(new Uint8Array(VOUCHER_BYTES));
    expect(await redeem({ code: unknown, address: ADDRESS_A })).toEqual({
      refuse: "VOUCHER_UNKNOWN",
    });
    expect(await redeem({ code: mistype(code), address: ADDRESS_A })).toEqual({
      refuse: "VOUCHER_CHECKSUM_INVALID",
    });
    expect(await redeem({ code: "PAYA-1234", address: ADDRESS_A })).toEqual({
      refuse: "VOUCHER_FORMAT_INVALID",
    });
    expect(wallet.prepared).toHaveLength(0);
  });

  it("refuses 1,000 random well-formed codes with VOUCHER_UNKNOWN, changing nothing", async () => {
    const { wallet, store, redeem, issue } = setup();
    const code = await issue();
    const before = structuredClone(store.list());
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      const guess = formatVoucherCode(new Uint8Array(randomBytes(VOUCHER_BYTES)));
      expect(await redeem({ code: guess, address: ADDRESS_A })).toEqual({
        refuse: "VOUCHER_UNKNOWN",
      });
    }
    expect(wallet.prepared).toHaveLength(0);
    expect(wallet.broadcasts).toHaveLength(0);
    expect(store.list()).toEqual(before);
    expect(await redeem({ code, address: ADDRESS_A })).toHaveProperty("confirmed");
    expect(await redeem({ code, address: ADDRESS_B })).toEqual({ refuse: "VOUCHER_USED" });
  });

  it("refuses a mainnet or malformed address without using the code", async () => {
    const { redeem, issue } = setup();
    const code = await issue();
    expect(await redeem({ code, address: MAINNET_ADDRESS })).toEqual({
      refuse: "ADDRESS_NETWORK_MISMATCH",
    });
    expect(await redeem({ code, address: "not an address" })).toEqual({
      refuse: "ADDRESS_INVALID",
    });
    expect(await redeem({ code, address: ADDRESS_A })).toHaveProperty("confirmed");
  });

  it("logs the voucher id and never the code", async () => {
    const { lines, redeem, issue } = setup();
    const code = await issue();
    await redeem({ code, address: ADDRESS_A });
    await redeem({ code, address: ADDRESS_B });
    const logged = lines.join("\n");
    expect(logged).toContain(idOf(code).slice(0, 12));
    expect(logged).not.toContain(code);
    expect(logged).not.toContain(code.replaceAll("-", ""));
  });
});

describe("concurrent redemptions of one code", () => {
  it("pays once for two requests from the same address; both get the same hash", async () => {
    const { wallet, redeem, issue } = setup();
    const code = await issue();
    const [first, second] = await Promise.all([
      redeem({ code, address: ADDRESS_A }),
      redeem({ code, address: ADDRESS_A }),
    ]);
    expect(wallet.prepared).toHaveLength(1);
    expect(wallet.broadcasts).toHaveLength(1);
    expect(txHashOf(first)).toBe(`0x${"01".repeat(32)}`);
    expect(txHashOf(second)).toBe(`0x${"01".repeat(32)}`);
  });

  it("pays once for two requests from different addresses; the other is VOUCHER_USED", async () => {
    const { wallet, redeem, issue } = setup();
    const code = await issue();
    const results = await Promise.all([
      redeem({ code, address: ADDRESS_A }),
      redeem({ code, address: ADDRESS_B }),
    ]);
    expect(wallet.prepared).toHaveLength(1);
    expect(wallet.broadcasts).toHaveLength(1);
    expect(results.filter((result) => "confirmed" in result)).toHaveLength(1);
    expect(results).toContainEqual({ refuse: "VOUCHER_USED" });
  });

  it("pays exactly once for 20 parallel attempts", async () => {
    const { wallet, redeem, issue } = setup();
    const code = await issue();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        redeem({ code, address: index % 2 === 0 ? ADDRESS_A : `${ADDRESS_B}${String(index)}` }),
      ),
    );
    expect(wallet.prepared).toHaveLength(1);
    expect(wallet.broadcasts).toHaveLength(1);
    expect(results.filter((result) => "refuse" in result)).toHaveLength(10);
  });

  it("pays two different codes in parallel without overlapping their transfers", async () => {
    const { wallet, redeem, issue } = setup();
    const [first, second] = [await issue(), await issue(250n)];
    const results = await Promise.all([
      redeem({ code: first, address: ADDRESS_A }),
      redeem({ code: second, address: ADDRESS_B }),
    ]);
    expect(results.every((result) => "confirmed" in result)).toBe(true);
    expect(wallet.prepared).toHaveLength(2);
    expect(wallet.hasOverlap()).toBe(false);
  });
});

describe("a transfer that cannot be confirmed", () => {
  it("is unconfirmed at the deadline, never confirmed or failed; code stays used", async () => {
    const wallet = createFakeVoucherWallet();
    wallet.statuses = ["pending", "proposed", "unknown"];
    const { store, redeem, issue } = setup({ wallet, confirmWaitMs: 20 });
    const code = await issue();
    const result = await redeem({ code, address: ADDRESS_A });
    expect(result).toMatchObject({
      unconfirmed: { txHash: `0x${"01".repeat(32)}` },
      isRejected: false,
    });
    expect(store.get(idOf(code))?.state).toBe("sending");
    expect(await redeem({ code, address: ADDRESS_B })).toEqual({ refuse: "VOUCHER_USED" });
  });

  it("answers unconfirmed when an RPC error repeats until the deadline", async () => {
    const wallet = createFakeVoucherWallet();
    wallet.failReadStatus = new Error("rpc down");
    const { redeem, issue } = setup({ wallet, confirmWaitMs: 20 });
    const code = await issue();
    expect(await redeem({ code, address: ADDRESS_A })).toHaveProperty("unconfirmed");
  });

  it("answers a rejected transfer unconfirmed and never prepares a second one", async () => {
    const wallet = createFakeVoucherWallet();
    wallet.statuses = ["rejected"];
    const { store, redeem, issue } = setup({ wallet });
    const code = await issue();
    expect(await redeem({ code, address: ADDRESS_A })).toMatchObject({ isRejected: true });
    await redeem({ code, address: ADDRESS_A });
    expect(wallet.prepared).toHaveLength(1);
    expect(store.get(idOf(code))?.state).toBe("sending");
  });

  it("re-broadcasts the same signed transaction on a retry, then confirms it", async () => {
    const wallet = createFakeVoucherWallet();
    wallet.statuses = ["pending"];
    const { redeem, issue } = setup({ wallet, confirmWaitMs: 10 });
    const code = await issue();
    const first = await redeem({ code, address: ADDRESS_A });
    expect(first).toHaveProperty("unconfirmed");
    wallet.statuses = ["committed"];
    const second = await redeem({ code, address: ADDRESS_A });
    expect(second).toHaveProperty("confirmed");
    expect(txHashOf(second)).toBe(txHashOf(first));
    expect(wallet.prepared).toHaveLength(1);
    expect(wallet.broadcasts).toEqual(["0xfeed01", "0xfeed01"]);
  });

  it("reserves a transfer's inputs when its broadcast throws", async () => {
    const wallet = createFakeVoucherWallet();
    wallet.failBroadcast = new Error("connection reset");
    wallet.statuses = ["unknown"];
    const { redeem, issue } = setup({ wallet, confirmWaitMs: 10 });
    await redeem({ code: await issue(), address: ADDRESS_A });
    expect(wallet.reserved).toEqual(["0xfeed01"]);
  });

  it("reserves nothing after a broadcast that succeeds", async () => {
    const { wallet, redeem, issue } = setup();
    await redeem({ code: await issue(), address: ADDRESS_A });
    expect(wallet.reserved).toEqual([]);
  });

  it("keeps polling after a broadcast that throws, and keeps the code used", async () => {
    const wallet = createFakeVoucherWallet();
    wallet.failBroadcast = new Error("connection reset");
    wallet.statuses = ["unknown"];
    const { store, redeem, issue } = setup({ wallet, confirmWaitMs: 10 });
    const code = await issue();
    expect(await redeem({ code, address: ADDRESS_A })).toHaveProperty("unconfirmed");
    expect(store.get(idOf(code))?.state).toBe("sending");
    expect(await redeem({ code, address: ADDRESS_B })).toEqual({ refuse: "VOUCHER_USED" });
  });
});

describe("a transfer that was never sent", () => {
  it("answers TRANSFER_UNAVAILABLE when preparing fails; the code works next time", async () => {
    const wallet = createFakeVoucherWallet();
    wallet.failPrepare = new Error("Insufficient CKB");
    const { redeem, issue } = setup({ wallet });
    const code = await issue();
    expect(await redeem({ code, address: ADDRESS_A })).toEqual({
      unavailable: "TRANSFER_UNAVAILABLE",
    });
    expect(wallet.broadcasts).toHaveLength(0);
    wallet.failPrepare = undefined;
    expect(await redeem({ code, address: ADDRESS_B })).toHaveProperty("confirmed");
  });

  it("broadcasts nothing when the sending record cannot be saved", async () => {
    let shouldFail = false;
    const write: VoucherFileWriter = () =>
      shouldFail ? Promise.reject(new Error("disk full")) : Promise.resolve();
    const { wallet, store, redeem, issue } = setup({ write });
    const code = await issue();
    shouldFail = true;
    expect(await redeem({ code, address: ADDRESS_A })).toEqual({
      unavailable: "TRANSFER_UNAVAILABLE",
    });
    expect(wallet.broadcasts).toHaveLength(0);
    expect(store.get(idOf(code))?.state).toBe("issued");
  });

  it("answers RATE_UNAVAILABLE without the wallet; the code stays redeemable", async () => {
    const { wallet, store, redeem, issue } = setup({ rate: undefined });
    const code = await issue();
    expect(await redeem({ code, address: ADDRESS_A })).toEqual({ unavailable: "RATE_UNAVAILABLE" });
    expect(wallet.prepared).toHaveLength(0);
    expect(store.get(idOf(code))?.state).toBe("issued");
  });

  it("refuses a voucher worth less than five deposits, sending nothing; the code stays", async () => {
    const { wallet, store, redeem, issue } = setup();
    const code = await issue(80n);
    expect(await redeem({ code, address: ADDRESS_A })).toEqual({
      refuse: "VOUCHER_VALUE_TOO_SMALL",
    });
    expect(wallet.prepared).toHaveLength(0);
    expect(store.get(idOf(code))?.state).toBe("issued");
  });
});

describe("an unexpected failure before any broadcast", () => {
  it("releases the claim, so the same address can redeem without a restart", async () => {
    let shouldThrow = true;
    const rateFn = (): bigint => {
      if (shouldThrow) throw new Error("rate source broke");
      return SIMULATED_RATE;
    };
    const { wallet, store, redeem, issue } = setup({ rateFn });
    const code = await issue();
    await expect(redeem({ code, address: ADDRESS_A })).rejects.toThrow("rate source broke");
    expect(store.get(idOf(code))?.state).toBe("issued");
    shouldThrow = false;
    expect(await redeem({ code, address: ADDRESS_A })).toHaveProperty("confirmed");
    expect(wallet.prepared).toHaveLength(1);
  });
});

describe("after a restart", () => {
  it("reserves the inputs of every loaded sending record and nothing else", async () => {
    const wallet = createFakeVoucherWallet();
    wallet.statuses = ["pending"];
    const before = setup({ wallet, confirmWaitMs: 10 });
    const sending = await before.issue();
    const redeemed = await before.issue();
    await before.issue();
    await before.redeem({ code: sending, address: ADDRESS_A });
    wallet.statuses = ["committed"];
    await before.redeem({ code: redeemed, address: ADDRESS_B });

    const after = createFakeVoucherWallet();
    const count = await reserveSendingInputs(loadVoucherRecords(before.path).values(), after);
    expect(count).toBe(1);
    expect(after.reserved).toEqual(["0xfeed01"]);
  });

  it("refuses another address and resumes the same address without preparing again", async () => {
    const wallet = createFakeVoucherWallet();
    wallet.statuses = ["pending"];
    const before = setup({ wallet, confirmWaitMs: 10 });
    const code = await before.issue();
    expect(await before.redeem({ code, address: ADDRESS_A })).toHaveProperty("unconfirmed");

    wallet.statuses = ["committed"];
    const after = setup({ wallet, path: before.path });
    expect(await after.redeem({ code, address: ADDRESS_B })).toEqual({ refuse: "VOUCHER_USED" });
    const resumed = await after.redeem({ code, address: ADDRESS_A });
    expect(resumed).toHaveProperty("confirmed");
    expect(wallet.prepared).toHaveLength(1);
    expect(wallet.broadcasts).toEqual(["0xfeed01", "0xfeed01"]);
  });
});

describe("redeeming a gift code", () => {
  const MADE_AT_MS = 10_000;
  const EXPIRES_AT_MS = MADE_AT_MS + GIFT_LINK_TTL_MS;
  // The atomic writer flushes the directory, which some systems refuse; these tests are about
  // gifts, not the flush.
  const plainWrite: VoucherFileWriter = (path, body) => {
    writeFileSync(path, body);
    return Promise.resolve();
  };

  async function giftSetup(
    options: { readonly wallet?: FakeVoucherWallet; readonly confirmWaitMs?: number } = {},
  ) {
    let nowMs = MADE_AT_MS;
    const kit = setup({ ...options, write: plainWrite, now: () => nowMs });
    const code = await kit.issue();
    const made = await makeGift({
      code,
      randomBytes: (size) => new Uint8Array(randomBytes(size)),
      nowMs: MADE_AT_MS,
      store: kit.store,
    });
    if (!("ok" in made)) throw new Error(`gift refused: ${made.refuse}`);
    const setNow = (ms: number): void => {
      nowMs = ms;
    };
    return { ...kit, code, giftCode: made.ok.giftCode, setNow };
  }

  it("pays the voucher's value plus the reserve once, and the voucher is redeemed", async () => {
    const { wallet, store, redeem, code, giftCode } = await giftSetup();
    expect(await redeem({ code: giftCode, address: ADDRESS_A })).toMatchObject({
      confirmed: { amountShannons: TWO_DOLLARS_SHANNONS, valueUsdCents: 200n },
    });
    expect(wallet.prepared).toEqual([
      { toAddress: ADDRESS_A, amountShannons: TWO_DOLLARS_SHANNONS },
    ]);
    expect(store.get(idOf(code))?.state).toBe("redeemed");
  });

  it("refuses a second use of the gift, and the original code, with VOUCHER_USED", async () => {
    const { wallet, redeem, code, giftCode } = await giftSetup();
    await redeem({ code: giftCode, address: ADDRESS_A });
    expect(await redeem({ code: giftCode, address: ADDRESS_B })).toEqual({
      refuse: "VOUCHER_USED",
    });
    expect(await redeem({ code, address: ADDRESS_B })).toEqual({ refuse: "VOUCHER_USED" });
    expect(wallet.prepared).toHaveLength(1);
  });

  it("refuses the gift with VOUCHER_USED once the giver redeemed the original", async () => {
    const { wallet, redeem, code, giftCode } = await giftSetup();
    await redeem({ code, address: ADDRESS_A });
    expect(await redeem({ code: giftCode, address: ADDRESS_B })).toEqual({
      refuse: "VOUCHER_USED",
    });
    expect(wallet.prepared).toHaveLength(1);
  });

  it("refuses an expired gift with VOUCHER_EXPIRED, sends nothing, leaves it issued", async () => {
    const { wallet, store, redeem, code, giftCode, setNow } = await giftSetup();
    setNow(EXPIRES_AT_MS);
    expect(await redeem({ code: giftCode, address: ADDRESS_A })).toEqual({
      refuse: "VOUCHER_EXPIRED",
    });
    expect(wallet.prepared).toHaveLength(0);
    expect(store.get(idOf(code))?.state).toBe("issued");
  });

  it("lets the giver redeem the original after the gift expired, so no value is lost", async () => {
    const { redeem, code, giftCode, setNow } = await giftSetup();
    setNow(EXPIRES_AT_MS + 1);
    expect(await redeem({ code: giftCode, address: ADDRESS_A })).toEqual({
      refuse: "VOUCHER_EXPIRED",
    });
    expect(await redeem({ code, address: ADDRESS_B })).toHaveProperty("confirmed");
  });

  it("is still good one millisecond before its expiry and expired at it", async () => {
    const before = await giftSetup();
    before.setNow(EXPIRES_AT_MS - 1);
    expect(await before.redeem({ code: before.giftCode, address: ADDRESS_A })).toHaveProperty(
      "confirmed",
    );
    const at = await giftSetup();
    at.setNow(EXPIRES_AT_MS);
    expect(await at.redeem({ code: at.giftCode, address: ADDRESS_A })).toEqual({
      refuse: "VOUCHER_EXPIRED",
    });
  });

  it("resumes the same transfer for the same address after expiry, never refusing it", async () => {
    const wallet = createFakeVoucherWallet();
    wallet.statuses = ["pending"];
    const { redeem, giftCode, setNow } = await giftSetup({ wallet, confirmWaitMs: 10 });
    const first = await redeem({ code: giftCode, address: ADDRESS_A });
    expect(first).toHaveProperty("unconfirmed");
    setNow(EXPIRES_AT_MS + 1);
    wallet.statuses = ["committed"];
    const second = await redeem({ code: giftCode, address: ADDRESS_A });
    expect(second).toHaveProperty("confirmed");
    expect(txHashOf(second)).toBe(txHashOf(first));
    expect(wallet.prepared).toHaveLength(1);
    expect(await redeem({ code: giftCode, address: ADDRESS_B })).toEqual({
      refuse: "VOUCHER_USED",
    });
  });

  it("pays exactly once for 20 parallel attempts on one gift code", async () => {
    const { wallet, redeem, giftCode } = await giftSetup();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        redeem({ code: giftCode, address: `${ADDRESS_B}${String(index)}` }),
      ),
    );
    expect(wallet.prepared).toHaveLength(1);
    expect(wallet.broadcasts).toHaveLength(1);
    expect(results.filter((result) => "confirmed" in result)).toHaveLength(1);
    expect(results.filter((result) => "refuse" in result)).toHaveLength(19);
  });

  it("pays once when the gift and the original are redeemed at the same time", async () => {
    const { wallet, redeem, code, giftCode } = await giftSetup();
    const results = await Promise.all([
      redeem({ code: giftCode, address: ADDRESS_A }),
      redeem({ code, address: ADDRESS_B }),
    ]);
    expect(wallet.prepared).toHaveLength(1);
    expect(results).toContainEqual({ refuse: "VOUCHER_USED" });
  });

  it("logs the voucher id and never either code", async () => {
    const { lines, redeem, code, giftCode, setNow } = await giftSetup();
    setNow(EXPIRES_AT_MS);
    await redeem({ code: giftCode, address: ADDRESS_A });
    setNow(MADE_AT_MS);
    await redeem({ code: giftCode, address: ADDRESS_A });
    await redeem({ code: giftCode, address: ADDRESS_B });
    const logged = lines.join("\n");
    expect(logged).toContain(idOf(code).slice(0, 12));
    expect(logged).toContain("VOUCHER_EXPIRED");
    for (const secret of [code, giftCode]) {
      expect(logged).not.toContain(secret);
      expect(logged).not.toContain(secret.replaceAll("-", ""));
    }
    expect(logged).not.toContain(idOf(giftCode).slice(0, 12));
  });
});
