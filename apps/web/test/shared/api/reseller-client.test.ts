import { formatVoucherCode, VOUCHER_BYTES } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import {
  checkGifts,
  createGift,
  redeemToCredit,
  redeemVoucher,
  type FetchFn,
} from "#src/shared/api/reseller-client.ts";

const RESELLER_URL = "https://reseller.example/";
const CODE = formatVoucherCode(Uint8Array.from({ length: VOUCHER_BYTES }, (_, index) => index));
const GIFT_CODE = formatVoucherCode(
  Uint8Array.from({ length: VOUCHER_BYTES }, (_, index) => 99 - index),
);

type Call = { readonly url: string; readonly init: RequestInit };

function answering(status: number, body: unknown): { fetchFn: FetchFn; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn: FetchFn = (url, init) => {
    calls.push({ url, init });
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return Promise.resolve(new Response(text, { status }));
  };
  return { fetchFn, calls };
}

describe("createGift", () => {
  it("posts the code in the gifts route's body only, with no credentials or referrer", async () => {
    const { fetchFn, calls } = answering(201, { giftCode: GIFT_CODE, expiresAtMs: 5 });
    expect(await createGift(fetchFn, RESELLER_URL, CODE)).toEqual({
      ok: { giftCode: GIFT_CODE, expiresAtMs: 5 },
    });
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe("https://reseller.example/v1/gifts");
    expect(call?.url).not.toContain(CODE.slice(5));
    expect(call?.init).toMatchObject({
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    expect(JSON.parse(typeof call?.init.body === "string" ? call.init.body : "")).toEqual({
      code: CODE,
    });
  });

  it.each([
    [409, "VOUCHER_USED"],
    [409, "GIFT_NOT_REGIFTABLE"],
    [404, "VOUCHER_UNKNOWN"],
    [400, "VOUCHER_CHECKSUM_INVALID"],
  ])("passes on a %i refusal as %s", async (status, error) => {
    const { fetchFn } = answering(status, { error, message: "words" });
    expect(await createGift(fetchFn, RESELLER_URL, CODE)).toEqual({ refuse: error });
  });

  it.each([
    ["a 503", 503, { error: "INTERNAL_ERROR" }],
    ["a 410, which the gifts route never sends", 410, { error: "VOUCHER_EXPIRED" }],
    ["a 400 with an unknown code", 400, { error: "BODY_INVALID" }],
    ["a body that is not JSON", 201, "<html>"],
    ["a 201 without a gift code", 201, { expiresAtMs: 5 }],
    ["a 201 with a broken gift code", 201, { giftCode: "PAYA-1234", expiresAtMs: 5 }],
    ["a 201 with a fractional expiry", 201, { giftCode: GIFT_CODE, expiresAtMs: 1.5 }],
  ])("answers unavailable to %s", async (_case, status, body) => {
    const { fetchFn } = answering(status, body);
    expect(await createGift(fetchFn, RESELLER_URL, CODE)).toEqual({
      unavailable: "RESELLER_UNAVAILABLE",
    });
  });

  it("answers unavailable when the request fails", async () => {
    const fetchFn: FetchFn = () => Promise.reject(new TypeError("Failed to fetch"));
    expect(await createGift(fetchFn, RESELLER_URL, CODE)).toEqual({
      unavailable: "RESELLER_UNAVAILABLE",
    });
  });

  it("passes on when the voucher's live gift link expires", async () => {
    const { fetchFn } = answering(409, { error: "GIFT_ALREADY_MADE", expiresAtMs: 9 });
    expect(await createGift(fetchFn, RESELLER_URL, CODE)).toEqual({
      refuse: "GIFT_ALREADY_MADE",
      expiresAtMs: 9,
    });
  });
});

describe("checkGifts", () => {
  it("posts the codes in the body only and reads each state in order", async () => {
    const { fetchFn, calls } = answering(200, {
      gifts: [
        { state: "waiting", expiresAtMs: 7 },
        { state: "unknown", expiresAtMs: null },
      ],
    });
    expect(await checkGifts(fetchFn, RESELLER_URL, [GIFT_CODE, CODE])).toEqual({
      ok: [{ state: "waiting", expiresAtMs: 7 }, { state: "unknown" }],
    });
    const [call] = calls;
    expect(call?.url).toBe("https://reseller.example/v1/gifts/status");
    expect(call?.url).not.toContain(GIFT_CODE.slice(5));
    expect(call?.init).toMatchObject({ method: "POST", credentials: "omit", cache: "no-store" });
    expect(JSON.parse(typeof call?.init.body === "string" ? call.init.body : "")).toEqual({
      codes: [GIFT_CODE, CODE],
    });
  });

  it.each([
    ["a 500", 500, { error: "INTERNAL_ERROR" }],
    ["a count that does not match", 200, { gifts: [] }],
    ["a state it does not know", 200, { gifts: [{ state: "lost", expiresAtMs: 1 }] }],
    ["a known state with no expiry", 200, { gifts: [{ state: "used", expiresAtMs: null }] }],
  ])("answers unavailable to %s", async (_case, status, body) => {
    const { fetchFn } = answering(status, body);
    expect(await checkGifts(fetchFn, RESELLER_URL, [GIFT_CODE])).toEqual({
      unavailable: "RESELLER_UNAVAILABLE",
    });
  });
});

describe("redeemVoucher", () => {
  const ADDRESS = "ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqexample";
  const TX_HASH = `0x${"ab".repeat(32)}`;
  const TRANSFER = {
    txHash: TX_HASH,
    amountShannons: "15000000000",
    reserveShannons: "10000000000",
    valueUsdCents: "100",
    rateSimulated: true,
  };
  const REDEEMED = {
    txHash: TX_HASH,
    amountShannons: 15_000_000_000n,
    reserveShannons: 10_000_000_000n,
    valueUsdCents: 100n,
    isRateSimulated: true,
  };

  it("posts the code and address in the JSON body only, to the redeem route", async () => {
    const { fetchFn, calls } = answering(200, { status: "confirmed", ...TRANSFER });
    expect(await redeemVoucher(fetchFn, RESELLER_URL, { code: CODE, address: ADDRESS })).toEqual({
      confirmed: REDEEMED,
    });
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe("https://reseller.example/v1/redeem");
    expect(call?.url).not.toContain(CODE.slice(5));
    expect(call?.init).toMatchObject({
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    expect(JSON.parse(typeof call?.init.body === "string" ? call.init.body : "")).toEqual({
      code: CODE,
      address: ADDRESS,
    });
  });

  it("keeps amounts as bigint and passes on an unconfirmed transfer", async () => {
    const { fetchFn } = answering(202, { status: "unconfirmed", ...TRANSFER });
    const result = await redeemVoucher(fetchFn, RESELLER_URL, { code: CODE, address: ADDRESS });
    expect(result).toEqual({ unconfirmed: REDEEMED, isRejected: false });
    expect("unconfirmed" in result && typeof result.unconfirmed.amountShannons).toBe("bigint");
  });

  it("marks an unconfirmed transfer the node dropped as rejected", async () => {
    const { fetchFn } = answering(202, {
      status: "unconfirmed",
      error: "TRANSFER_NOT_CONFIRMED",
      ...TRANSFER,
    });
    expect(await redeemVoucher(fetchFn, RESELLER_URL, { code: CODE, address: ADDRESS })).toEqual({
      unconfirmed: REDEEMED,
      isRejected: true,
    });
  });

  it.each([
    [409, "VOUCHER_USED"],
    [404, "VOUCHER_UNKNOWN"],
    [410, "VOUCHER_EXPIRED"],
    [400, "VOUCHER_FORMAT_INVALID"],
    [400, "VOUCHER_CHECKSUM_INVALID"],
    [400, "ADDRESS_INVALID"],
    [400, "ADDRESS_NETWORK_MISMATCH"],
  ])("passes on a %i refusal as %s", async (status, error) => {
    const { fetchFn } = answering(status, { error, message: "words" });
    expect(await redeemVoucher(fetchFn, RESELLER_URL, { code: CODE, address: ADDRESS })).toEqual({
      refuse: error,
    });
  });

  it.each(["RATE_UNAVAILABLE", "TRANSFER_UNAVAILABLE"])(
    "passes on a 503 %s as nothing sent",
    async (error) => {
      const { fetchFn } = answering(503, { error, message: "Nothing was sent." });
      expect(await redeemVoucher(fetchFn, RESELLER_URL, { code: CODE, address: ADDRESS })).toEqual({
        unavailable: error,
      });
    },
  );

  it.each([
    ["a body that is not JSON", 200, "<html>"],
    ["a 200 with a malformed tx hash", 200, { status: "confirmed", ...TRANSFER, txHash: "0x12" }],
    [
      "a 200 with a fractional amount",
      200,
      { status: "confirmed", ...TRANSFER, amountShannons: "1.5" },
    ],
    [
      "a 200 with a negative amount",
      200,
      { status: "confirmed", ...TRANSFER, amountShannons: "-1" },
    ],
    [
      "a 200 with a number amount",
      200,
      { status: "confirmed", ...TRANSFER, amountShannons: 15_000_000_000 },
    ],
    ["a 200 with an unknown status", 200, { ...TRANSFER, status: "done" }],
    ["a 400 with an unknown code", 400, { error: "BODY_INVALID" }],
    ["a 500", 500, { error: "INTERNAL_ERROR" }],
  ])("answers unavailable to %s", async (_case, status, body) => {
    const { fetchFn } = answering(status, body);
    expect(await redeemVoucher(fetchFn, RESELLER_URL, { code: CODE, address: ADDRESS })).toEqual({
      unavailable: "RESELLER_UNAVAILABLE",
    });
  });

  it("answers unavailable when the request fails", async () => {
    const fetchFn: FetchFn = () => Promise.reject(new TypeError("Failed to fetch"));
    expect(await redeemVoucher(fetchFn, RESELLER_URL, { code: CODE, address: ADDRESS })).toEqual({
      unavailable: "RESELLER_UNAVAILABLE",
    });
  });
});

describe("redeemToCredit", () => {
  const ACCOUNT_ID = "ab".repeat(32);
  const redeem = (fetchFn: FetchFn) =>
    redeemToCredit(fetchFn, RESELLER_URL, { code: CODE, accountId: ACCOUNT_ID });

  it("credits the account and sends code and account in the body only", async () => {
    const { fetchFn, calls } = answering(200, {
      status: "credited",
      valueUsdCents: "500",
      balanceUsdMicros: "700",
      heldBy: "PayAsYouAsk",
    });
    expect(await redeem(fetchFn)).toEqual({
      credited: { valueUsdCents: 500n, balanceUsdMicros: 700n },
    });
    const [call] = calls;
    expect(call?.url).toBe("https://reseller.example/v1/redeem-credit");
    expect(JSON.parse(typeof call?.init.body === "string" ? call.init.body : "")).toEqual({
      code: CODE,
      accountId: ACCOUNT_ID,
    });
    expect(call?.init.credentials).toBe("omit");
  });

  it("answers unconfirmed to a 202, never a refusal", async () => {
    const { fetchFn } = answering(202, {
      status: "unconfirmed",
      valueUsdCents: "500",
      heldBy: "PayAsYouAsk",
    });
    expect(await redeem(fetchFn)).toEqual({ unconfirmed: { valueUsdCents: 500n } });
  });

  it.each(["VOUCHER_USED", "CREDIT_CAP_REACHED"])("passes on the refusal %s", async (code) => {
    const { fetchFn } = answering(409, { error: code });
    expect(await redeem(fetchFn)).toEqual({ refuse: code });
  });

  it.each([
    ["a 200 held by someone else", 200, { status: "credited", valueUsdCents: "5", heldBy: "X" }],
    ["a 503", 503, { error: "PAYMENT_UNAVAILABLE" }],
    ["a body that is not JSON", 200, "<html>"],
  ])("answers unavailable to %s", async (_case, status, body) => {
    const { fetchFn } = answering(status, body);
    expect(await redeem(fetchFn)).toEqual({ unavailable: "RESELLER_UNAVAILABLE" });
  });

  it("answers unavailable when the request fails", async () => {
    const fetchFn: FetchFn = () => Promise.reject(new TypeError("Failed to fetch"));
    expect(await redeem(fetchFn)).toEqual({ unavailable: "RESELLER_UNAVAILABLE" });
  });
});
