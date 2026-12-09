import { formatVoucherCode, parseVoucherCode, type VoucherRefusalCode } from "@payasyouask/core";
import { routeHref } from "#src/routes.ts";

export const GIFT_ROUTE_HASH = routeHref("gift");

export type GiftFragmentRefusalCode = VoucherRefusalCode | "GIFT_CODE_MISSING";

export type GiftFragment = { readonly ok: string } | { readonly refuse: GiftFragmentRefusalCode };

// The code goes after the "#": a browser never sends the fragment in a request or a Referer.
export function formatGiftLink(appOrigin: string, giftCode: string): string {
  return `${appOrigin}/${GIFT_ROUTE_HASH}/${giftCode}`;
}

/** Returns the code in its canonical form, checked locally; nothing is sent anywhere. */
export function parseGiftFragment(hash: string): GiftFragment {
  // Split as parseRoute splits: the code is only the path segment after "#/gift/", and a query
  // or anything after it is not part of the code.
  const [route, raw = ""] = (hash.replace(/^#\/?/, "").split("?")[0] ?? "").split("/");
  if (route !== "gift" || raw === "") return { refuse: "GIFT_CODE_MISSING" };
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // Converted to an outcome: a broken escape is not a code.
    return { refuse: "VOUCHER_FORMAT_INVALID" };
  }
  const parsed = parseVoucherCode(decoded);
  if ("refuse" in parsed) return { refuse: parsed.refuse };
  return { ok: formatVoucherCode(parsed.ok) };
}
