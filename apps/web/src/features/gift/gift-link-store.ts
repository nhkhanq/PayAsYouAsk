// The gift links this person made, kept on this device only: the reseller stores just a hash of
// each code, so this is the one place a link can be found again.
import { parseVoucherCode } from "@payasyouask/core";

export const GIFT_LINKS_STORAGE_NAME = "payasyouask-gift-links";
export const GIFT_LINKS_VERSION = 1;
export const GIFT_LINKS_KEPT = 50;

export type SavedGiftLink = {
  readonly giftCode: string;
  /** The last characters of the voucher it came from, to tell links apart; never the code. */
  readonly voucherEnding: string;
  readonly madeAtMs: number;
  readonly expiresAtMs: number;
};

export type GiftLinkStore = {
  /** Newest first; empty when nothing is kept or the saved value is unreadable. */
  readonly load: () => readonly SavedGiftLink[];
  /** False when the browser refused to store it: the link is then only on screen. */
  readonly add: (link: SavedGiftLink) => boolean;
  readonly forget: (giftCode: string) => boolean;
};

const isTime = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value);

function readLink(value: unknown): SavedGiftLink | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { giftCode, voucherEnding, madeAtMs, expiresAtMs } = value as Record<string, unknown>;
  if (typeof giftCode !== "string" || !("ok" in parseVoucherCode(giftCode))) return undefined;
  if (typeof voucherEnding !== "string" || voucherEnding.length > 8) return undefined;
  if (!isTime(madeAtMs) || !isTime(expiresAtMs)) return undefined;
  return { giftCode, voucherEnding, madeAtMs, expiresAtMs };
}

export function createGiftLinkStore(storage: () => Storage): GiftLinkStore {
  const load = (): readonly SavedGiftLink[] => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(storage().getItem(GIFT_LINKS_STORAGE_NAME) ?? "null");
    } catch {
      // Recovered: an unreadable value keeps nothing, and the next link made replaces it.
      return [];
    }
    if (typeof parsed !== "object" || parsed === null) return [];
    const { version, links } = parsed as Record<string, unknown>;
    if (version !== GIFT_LINKS_VERSION || !Array.isArray(links)) return [];
    return links.map(readLink).filter((link) => link !== undefined);
  };
  const save = (links: readonly SavedGiftLink[]): boolean => {
    try {
      storage().setItem(
        GIFT_LINKS_STORAGE_NAME,
        JSON.stringify({ version: GIFT_LINKS_VERSION, links: links.slice(0, GIFT_LINKS_KEPT) }),
      );
      return true;
    } catch {
      // Converted to an outcome: storage full or turned off.
      return false;
    }
  };
  return {
    load,
    add: (link) => save([link, ...load().filter((kept) => kept.giftCode !== link.giftCode)]),
    forget: (giftCode) => save(load().filter((kept) => kept.giftCode !== giftCode)),
  };
}

let pageGiftLinkStore: GiftLinkStore | undefined;

export function getPageGiftLinkStore(): GiftLinkStore {
  pageGiftLinkStore ??= createGiftLinkStore(() => window.localStorage);
  return pageGiftLinkStore;
}
