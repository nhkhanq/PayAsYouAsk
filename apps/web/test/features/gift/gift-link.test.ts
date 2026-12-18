// @vitest-environment jsdom
import { formatVoucherCode, VOUCHER_BYTES } from "@payasyouask/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  formatGiftLink,
  listenForRedeemLinks,
  parseGiftAddress,
  pendingRedeemHref,
} from "#src/features/gift/gift-link.ts";
import { createPendingVoucher } from "#src/features/redeem/pending-voucher.ts";
import { navigate } from "#src/shared/address.ts";
import { addressBar, openAddress } from "#test/support/address.ts";

const ORIGIN = "https://app.example";
const CODE = formatVoucherCode(Uint8Array.from({ length: VOUCHER_BYTES }, (_, index) => index * 7));

function mistype(code: string): string {
  return `${code.slice(0, -1)}${code.at(-1) === "0" ? "1" : "0"}`;
}

const gift = (hash: string) => parseGiftAddress({ pathname: "/gift", hash });

describe("gift links", () => {
  it("round-trips a code through the link's fragment", () => {
    const link = new URL(formatGiftLink(ORIGIN, CODE));
    expect(parseGiftAddress(link)).toEqual({ ok: CODE });
  });

  it("puts the code after the # only, never in the path or the query", () => {
    const link = new URL(formatGiftLink(ORIGIN, CODE));
    expect(link.origin).toBe(ORIGIN);
    expect(link.pathname).toBe("/gift");
    expect(link.search).toBe("");
    expect(`${link.origin}${link.pathname}${link.search}`).not.toContain(CODE.slice(5));
    expect(link.hash).toBe(`#${CODE}`);
  });

  it("accepts a code in lower case, without dashes or percent-encoded", () => {
    expect(gift(`#${CODE.toLowerCase()}`)).toEqual({ ok: CODE });
    expect(gift(`#${CODE.replaceAll("-", "")}/`)).toEqual({ ok: CODE });
    expect(gift(`#${CODE.replaceAll("-", "%20")}`)).toEqual({ ok: CODE });
  });

  it("refuses a code with one changed character with VOUCHER_CHECKSUM_INVALID", () => {
    expect(gift(`#${mistype(CODE)}`)).toEqual({
      refuse: "VOUCHER_CHECKSUM_INVALID",
    });
  });

  it.each(["#hello", "#PAYA-1234", "#%E0%A4%A"])(
    "refuses %s with VOUCHER_FORMAT_INVALID",
    (hash) => {
      expect(gift(hash)).toEqual({ refuse: "VOUCHER_FORMAT_INVALID" });
    },
  );

  it("ignores a query after the code", () => {
    expect(gift(`#${CODE}?x=1`)).toEqual({ ok: CODE });
  });

  it.each([
    { pathname: "/gift", hash: "" },
    { pathname: "/gift", hash: "#" },
    { pathname: "/gift", hash: "#?x=1" },
    { pathname: "/wallet", hash: `#${CODE}` },
    { pathname: "/", hash: "" },
  ])("refuses %j with GIFT_CODE_MISSING", (address) => {
    expect(parseGiftAddress(address)).toEqual({ refuse: "GIFT_CODE_MISSING" });
  });
});

describe("redeem links from printed vouchers", () => {
  let stop: (() => void) | undefined;

  function listen(): string[] {
    const codes: string[] = [];
    stop = listenForRedeemLinks({ set: (code) => codes.push(code) });
    return codes;
  }

  afterEach(() => {
    stop?.();
    openAddress("/");
  });

  it("hands the code to the redeem screen and clears it from the address bar", () => {
    openAddress(`/redeem#${CODE.toLowerCase()}`);
    const codes = listen();
    expect(codes).toEqual([CODE]);
    expect(addressBar()).toBe("/redeem");
    navigate(`/redeem#${CODE}`);
    expect(codes).toEqual([CODE, CODE]);
    expect(addressBar()).toBe("/redeem");
  });

  it("clears a mistyped code without handing it on, and ignores other screens", () => {
    openAddress(`/redeem#${mistype(CODE)}`);
    const codes = listen();
    expect(addressBar()).toBe("/redeem");
    navigate(`/gift#${CODE}`);
    navigate("/redeem");
    expect(codes).toEqual([]);
  });
});

describe("a code kept across the reload that takes the node here", () => {
  it("turns the pending code into a redeem link the reloaded page reads again", () => {
    const pending = createPendingVoucher();
    pending.set(CODE);
    expect(pendingRedeemHref(pending)).toBe(`/redeem#${CODE}`);
    expect(pending.take()).toBe(CODE);
  });

  it("keeps the address as it is when no code waits", () => {
    expect(pendingRedeemHref(createPendingVoucher())).toBeUndefined();
  });
});
