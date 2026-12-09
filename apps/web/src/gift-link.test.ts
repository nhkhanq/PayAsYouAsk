import { formatVoucherCode, VOUCHER_BYTES } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import { formatGiftLink, GIFT_ROUTE_HASH, parseGiftFragment } from "#src/gift-link.ts";

const ORIGIN = "https://app.example";
const CODE = formatVoucherCode(Uint8Array.from({ length: VOUCHER_BYTES }, (_, index) => index * 7));

function mistype(code: string): string {
  return `${code.slice(0, -1)}${code.at(-1) === "0" ? "1" : "0"}`;
}

describe("gift links", () => {
  it("round-trips a code through the link's fragment", () => {
    const link = new URL(formatGiftLink(ORIGIN, CODE));
    expect(parseGiftFragment(link.hash)).toEqual({ ok: CODE });
  });

  it("puts the code after the # only, never in the path or the query", () => {
    const link = new URL(formatGiftLink(ORIGIN, CODE));
    expect(link.origin).toBe(ORIGIN);
    expect(link.pathname).toBe("/");
    expect(link.search).toBe("");
    expect(`${link.origin}${link.pathname}${link.search}`).not.toContain(CODE.slice(5));
    expect(link.hash).toBe(`${GIFT_ROUTE_HASH}/${CODE}`);
  });

  it("accepts a code in lower case, without dashes or percent-encoded", () => {
    expect(parseGiftFragment(`#/gift/${CODE.toLowerCase()}`)).toEqual({ ok: CODE });
    expect(parseGiftFragment(`#/gift/${CODE.replaceAll("-", "")}/`)).toEqual({ ok: CODE });
    expect(parseGiftFragment(`#/gift/${CODE.replaceAll("-", "%20")}`)).toEqual({ ok: CODE });
  });

  it("refuses a code with one changed character with VOUCHER_CHECKSUM_INVALID", () => {
    expect(parseGiftFragment(`#/gift/${mistype(CODE)}`)).toEqual({
      refuse: "VOUCHER_CHECKSUM_INVALID",
    });
  });

  it.each(["#/gift/hello", "#/gift/PAYA-1234", "#/gift/%E0%A4%A"])(
    "refuses %s with VOUCHER_FORMAT_INVALID",
    (hash) => {
      expect(parseGiftFragment(hash)).toEqual({ refuse: "VOUCHER_FORMAT_INVALID" });
    },
  );

  it("reads the code as parseRoute reads the route, ignoring a query after it", () => {
    expect(parseGiftFragment(`#/gift/${CODE}?x=1`)).toEqual({ ok: CODE });
    expect(parseGiftFragment(`#gift/${CODE}`)).toEqual({ ok: CODE });
  });

  it.each(["#/gift", "#/gift/", "", "#/wallet", "#/gift?x=1", "#/gift/?x=1", "#/gifts/x"])(
    "refuses %j with GIFT_CODE_MISSING",
    (hash) => {
      expect(parseGiftFragment(hash)).toEqual({ refuse: "GIFT_CODE_MISSING" });
    },
  );
});
