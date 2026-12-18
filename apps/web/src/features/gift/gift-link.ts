import { formatVoucherCode, parseVoucherCode, type VoucherRefusalCode } from "@payasyouask/core";
import { pendingVoucher, type PendingVoucher } from "#src/features/redeem/pending-voucher.ts";
import { subscribeToAddress } from "#src/shared/address.ts";
import { parseRoute, routeHref } from "#src/shared/routes.ts";

export type GiftFragmentRefusalCode = VoucherRefusalCode | "GIFT_CODE_MISSING";

export type GiftFragment = { readonly ok: string } | { readonly refuse: GiftFragmentRefusalCode };

type Address = Pick<Location, "pathname" | "hash">;

// The code goes after the "#": a browser never sends the fragment in a request or a Referer.
export function formatGiftLink(appOrigin: string, giftCode: string): string {
  return `${appOrigin}${routeHref("gift")}#${giftCode}`;
}

export function parseGiftAddress(address: Address): GiftFragment {
  return parseCodeAddress(address, "gift");
}

function parseCodeAddress({ pathname, hash }: Address, wanted: "gift" | "redeem"): GiftFragment {
  const raw = hash.replace(/^#/, "").split(/[/?]/)[0] ?? "";
  if (parseRoute(pathname) !== wanted || raw === "") return { refuse: "GIFT_CODE_MISSING" };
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

/** A reload to take the node here would drop the code held in memory; the link carries it over. */
export function pendingRedeemHref(
  pending: Pick<PendingVoucher, "peek"> = pendingVoucher,
): string | undefined {
  const code = pending.peek();
  return code === undefined ? undefined : `${routeHref("redeem")}#${encodeURIComponent(code)}`;
}

/** Clears the code from the address bar and the history entry. */
export function dropAddressFragment(): void {
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, "", `${pathname}${search}`);
}

/** The code of a printed QR (`/redeem#<code>`) leaves the address bar at once. */
export function listenForRedeemLinks(pending: {
  readonly set: (code: string) => void;
}): () => void {
  const readLink = (): void => {
    const fragment = parseCodeAddress(window.location, "redeem");
    if ("refuse" in fragment && fragment.refuse === "GIFT_CODE_MISSING") return;
    dropAddressFragment();
    if ("ok" in fragment) pending.set(fragment.ok);
  };
  readLink();
  return subscribeToAddress(readLink);
}
