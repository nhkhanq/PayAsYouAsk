import { formatVoucherCode, parseVoucherCode, type VoucherRefusalCode } from "@payasyouask/core";
import { pendingVoucher, type PendingVoucher } from "#src/features/redeem/pending-voucher.ts";
import { routeHref } from "#src/shared/routes.ts";

export const GIFT_ROUTE_HASH = routeHref("gift");

export type GiftFragmentRefusalCode = VoucherRefusalCode | "GIFT_CODE_MISSING";

export type GiftFragment = { readonly ok: string } | { readonly refuse: GiftFragmentRefusalCode };

// The code goes after the "#": a browser never sends the fragment in a request or a Referer.
export function formatGiftLink(appOrigin: string, giftCode: string): string {
  return `${appOrigin}/${GIFT_ROUTE_HASH}/${giftCode}`;
}

export function parseGiftFragment(hash: string): GiftFragment {
  return parseCodeFragment(hash, "gift");
}

function parseCodeFragment(hash: string, wanted: "gift" | "redeem"): GiftFragment {
  // The code is only the path segment after "#/gift/".
  const [route, raw = ""] = (hash.replace(/^#\/?/, "").split("?")[0] ?? "").split("/");
  if (route !== wanted || raw === "") return { refuse: "GIFT_CODE_MISSING" };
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

const REDEEM_ROUTE_HASH = routeHref("redeem");

/** A reload to take the node here would drop the code held in memory; the link carries it over. */
export function pendingRedeemHash(
  pending: Pick<PendingVoucher, "peek"> = pendingVoucher,
): string | undefined {
  const code = pending.peek();
  return code === undefined ? undefined : `${REDEEM_ROUTE_HASH}/${encodeURIComponent(code)}`;
}

type LinkWindow = Pick<Window, "location" | "history" | "addEventListener">;

/** The code of a printed QR (`#/redeem/<code>`) leaves the address bar at once. */
export function listenForRedeemLinks(
  target: LinkWindow,
  pending: { readonly set: (code: string) => void },
): void {
  const readLink = (): void => {
    const fragment = parseCodeFragment(target.location.hash, "redeem");
    if ("refuse" in fragment && fragment.refuse === "GIFT_CODE_MISSING") return;
    const { pathname, search } = target.location;
    target.history.replaceState(
      target.history.state,
      "",
      `${pathname}${search}${REDEEM_ROUTE_HASH}`,
    );
    if ("ok" in fragment) pending.set(fragment.ok);
  };
  readLink();
  target.addEventListener("hashchange", readLink);
}
