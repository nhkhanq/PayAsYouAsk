import { formatVoucherCode, VOUCHER_BYTES } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import { createGift, type FetchFn } from "#src/reseller-client.ts";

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
  it("posts the code in the JSON body only, to the gifts route, without credentials or referrer", async () => {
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
});
