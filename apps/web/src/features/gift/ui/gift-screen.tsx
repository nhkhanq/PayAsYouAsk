import { Button, Input } from "antd";
import { formatVoucherCode, parseVoucherCode } from "@payasyouask/core";
import { useCallback, useEffect, useState } from "react";
import type { JSX, SubmitEvent } from "react";
import { classNames } from "#src/shared/lib/class-names.ts";
import { Icon } from "#src/shared/ui/icon.tsx";
import {
  formatGiftLink,
  GIFT_ROUTE_HASH,
  parseGiftFragment,
} from "#src/features/gift/gift-link.ts";
import type { GiftFragment } from "#src/features/gift/gift-link.ts";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import { pendingVoucher as defaultPendingVoucher } from "#src/features/redeem/pending-voucher.ts";
import type { PendingVoucher } from "#src/features/redeem/pending-voucher.ts";
import { getPageGiftLinkStore } from "#src/features/gift/gift-link-store.ts";
import type { GiftLinkStore, SavedGiftLink } from "#src/features/gift/gift-link-store.ts";
import { checkGifts, createGift } from "#src/shared/api/reseller-client.ts";
import type { FetchFn, GiftReplyRefusalCode, GiftStatus } from "#src/shared/api/reseller-client.ts";
import { routeHref } from "#src/shared/routing/routes.ts";
import styles from "#src/features/gift/ui/gift-screen.module.css";
import { PageHeader } from "#src/shared/ui/page-header.tsx";

type GiftScreenProps = {
  readonly fetchFn?: FetchFn;
  readonly resellerUrl?: string | undefined;
  readonly appOrigin?: string;
  readonly pending?: PendingVoucher;
  readonly giftLinks?: GiftLinkStore;
};

type GiveState =
  | { readonly kind: "idle" }
  | { readonly kind: "sending" }
  | { readonly kind: "made"; readonly link: string; readonly expiresAtMs: number }
  | { readonly kind: "refused"; readonly code: GiftReplyRefusalCode; readonly expiresAtMs?: number }
  | { readonly kind: "unavailable" }
  | { readonly kind: "notConfigured" };

const browserFetch: FetchFn = (input, init) => fetch(input, init);

function configuredResellerUrl(): string | undefined {
  const env: Readonly<Record<string, unknown>> = import.meta.env;
  const url = env.VITE_RESELLER_URL;
  return typeof url === "string" && url !== "" ? url : undefined;
}

/** The fragment of a gift link, or nothing when the hash carries no code. */
function linkFragment(hash: string): GiftFragment | undefined {
  const fragment = parseGiftFragment(hash);
  return "refuse" in fragment && fragment.refuse === "GIFT_CODE_MISSING" ? undefined : fragment;
}

export function GiftScreen({
  fetchFn = browserFetch,
  resellerUrl = configuredResellerUrl(),
  appOrigin = window.location.origin,
  pending = defaultPendingVoucher,
  giftLinks = getPageGiftLinkStore(),
}: GiftScreenProps = {}): JSX.Element {
  const { t } = useI18n();
  // Kept in state, not derived from the hash: the hash goes back to #/gift once the code is read.
  const [received, setReceived] = useState(() => linkFragment(window.location.hash));

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("gift.title"), brand: BRAND_NAME });
  }, [t]);

  // Read at mount and at every later link, since the screen stays mounted while the route is
  // gift. Replacing the address clears the code from the address bar and the back/forward
  // entry; the browser's list of visited pages, and the app the link came through, may still
  // hold the full link.
  useEffect(() => {
    const readLink = (): void => {
      const fragment = linkFragment(window.location.hash);
      if (fragment === undefined) return;
      const { pathname, search } = window.location;
      window.history.replaceState(
        window.history.state,
        "",
        `${pathname}${search}${GIFT_ROUTE_HASH}`,
      );
      // A broken link that replaces a good one also drops the good one's code.
      if ("ok" in fragment) pending.set(fragment.ok);
      else pending.take();
      setReceived(fragment);
    };
    readLink();
    window.addEventListener("hashchange", readLink);
    return () => {
      window.removeEventListener("hashchange", readLink);
    };
  }, [pending]);

  return (
    <section className={styles.screen}>
      <PageHeader title={t("gift.title")} hasBackToWallet />
      {received !== undefined ? (
        <ReceiveGift fragment={received} />
      ) : (
        <GiveGift
          fetchFn={fetchFn}
          resellerUrl={resellerUrl}
          appOrigin={appOrigin}
          giftLinks={giftLinks}
        />
      )}
    </section>
  );
}

function ReceiveGift({ fragment }: { readonly fragment: GiftFragment }): JSX.Element {
  const { t } = useI18n();
  if ("refuse" in fragment) {
    const key =
      fragment.refuse === "VOUCHER_CHECKSUM_INVALID"
        ? "gift.invalid.VOUCHER_CHECKSUM_INVALID"
        : "gift.invalid.VOUCHER_FORMAT_INVALID";
    return (
      <div className={classNames(styles.result, styles.refused)} data-state="invalid" role="alert">
        <p className={styles.resultText}>{t(key)}</p>
      </div>
    );
  }
  return (
    <>
      <p className={styles.lead}>{t("gift.receive.lead")}</p>
      <div className={classNames(styles.result, styles.made)} data-state="ready" role="status">
        <p className={styles.resultText}>{t("gift.receive.ready")}</p>
        <Button type="primary" href={routeHref("redeem")}>
          {t("gift.receive.redeem")}
        </Button>
      </div>
      <p className={styles.note}>{t("gift.receive.note")}</p>
    </>
  );
}

type GiveGiftProps = {
  readonly fetchFn: FetchFn;
  readonly resellerUrl: string | undefined;
  readonly appOrigin: string;
  readonly giftLinks: GiftLinkStore;
};

/** Each saved link's state by its code; "unavailable" when the reseller did not answer. */
type LinkStates = ReadonlyMap<string, GiftStatus> | "unavailable" | undefined;

function GiveGift({ fetchFn, resellerUrl, appOrigin, giftLinks }: GiveGiftProps): JSX.Element {
  const { t, locale } = useI18n();
  const [state, setState] = useState<GiveState>({ kind: "idle" });
  const [copiedLink, setCopiedLink] = useState<string | undefined>(undefined);
  const [links, setLinks] = useState(() => giftLinks.load());
  const [linkStates, setLinkStates] = useState<LinkStates>(undefined);
  const formatTime = (atMs: number): string =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(atMs);

  const hasReseller = resellerUrl !== undefined && resellerUrl !== "";
  const [isChecking, setIsChecking] = useState(() => hasReseller && links.length > 0);

  const applyCheck = useCallback(
    (codes: readonly string[], result: Awaited<ReturnType<typeof checkGifts>>): void => {
      setIsChecking(false);
      if ("unavailable" in result) {
        setLinkStates("unavailable");
        return;
      }
      setLinkStates(
        new Map(codes.map((code, index) => [code, result.ok[index] ?? { state: "unknown" }])),
      );
    },
    [],
  );

  // Once on opening; afterwards only on request, so the screen never polls.
  useEffect(() => {
    const codes = giftLinks.load().map((link) => link.giftCode);
    if (codes.length === 0 || resellerUrl === undefined || resellerUrl === "") return undefined;
    let isActive = true;
    void checkGifts(fetchFn, resellerUrl, codes).then((result) => {
      if (isActive) applyCheck(codes, result);
    });
    return () => {
      isActive = false;
    };
  }, [applyCheck, fetchFn, giftLinks, resellerUrl]);

  async function checkAgain(): Promise<void> {
    const codes = links.map((link) => link.giftCode);
    if (codes.length === 0 || resellerUrl === undefined || resellerUrl === "") return;
    setIsChecking(true);
    applyCheck(codes, await checkGifts(fetchFn, resellerUrl, codes));
  }

  async function submit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const entered = new FormData(event.currentTarget).get("code");
    // Checked here first, so a mistyped code never leaves the page.
    const parsed = parseVoucherCode(typeof entered === "string" ? entered : "");
    if ("refuse" in parsed) {
      setState({ kind: "refused", code: parsed.refuse });
      return;
    }
    if (resellerUrl === undefined || resellerUrl === "") {
      setState({ kind: "notConfigured" });
      return;
    }
    setCopiedLink(undefined);
    setState({ kind: "sending" });
    const voucherCode = formatVoucherCode(parsed.ok);
    const result = await createGift(fetchFn, resellerUrl, voucherCode);
    if ("ok" in result) {
      const { giftCode, expiresAtMs } = result.ok;
      const link = formatGiftLink(appOrigin, giftCode);
      giftLinks.add({
        giftCode,
        voucherEnding: voucherCode.slice(-4),
        madeAtMs: Date.now(),
        expiresAtMs,
      });
      setLinks(giftLinks.load());
      setLinkStates((previous) =>
        new Map(typeof previous === "object" ? previous : []).set(giftCode, {
          state: "waiting",
          expiresAtMs,
        }),
      );
      setState({ kind: "made", link, expiresAtMs });
    } else if ("refuse" in result) {
      setState({
        kind: "refused",
        code: result.refuse,
        ...(result.expiresAtMs === undefined ? {} : { expiresAtMs: result.expiresAtMs }),
      });
    } else {
      setState({ kind: "unavailable" });
    }
  }

  async function copy(link: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(link);
      setCopiedLink(link);
    } catch {
      // Recovered: the link stays selectable in the field to copy by hand.
      setCopiedLink(undefined);
    }
  }

  function forget(giftCode: string): void {
    giftLinks.forget(giftCode);
    setLinks(giftLinks.load());
  }

  return (
    <>
      <p className={styles.lead}>{t("gift.give.lead")}</p>
      <form
        className={styles.form}
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <label className={styles.label} htmlFor="gift-voucher-code">
          {t("gift.give.codeLabel")}
        </label>
        <input
          className={styles.code}
          id="gift-voucher-code"
          name="code"
          autoComplete="off"
          spellCheck={false}
          translate="no"
          required
        />
        <Button type="primary" htmlType="submit" disabled={state.kind === "sending"}>
          {t("gift.give.submit")}
        </Button>
      </form>
      {state.kind === "sending" && (
        <div
          className={classNames(styles.result, styles.pending)}
          data-state="sending"
          role="status"
        >
          <p className={styles.resultText}>{t("gift.give.sending")}</p>
        </div>
      )}
      {state.kind === "made" && (
        <div className={classNames(styles.result, styles.made)} data-state="made" role="status">
          <p className={styles.resultText}>{t("gift.give.made")}</p>
          <label className={styles.label} htmlFor="gift-link">
            {t("gift.give.linkLabel")}
          </label>
          <div className={styles.linkRow}>
            <Input
              id="gift-link"
              readOnly
              translate="no"
              value={state.link}
              onFocus={(event) => {
                event.currentTarget.select();
              }}
            />
            <CopyButton
              isCopied={copiedLink === state.link}
              onCopy={() => {
                void copy(state.link);
              }}
            />
          </div>
          <p className={styles.expires}>
            {t("gift.give.expires", { date: formatTime(state.expiresAtMs) })}
          </p>
          <p className={styles.note}>{t("gift.give.bearer")}</p>
        </div>
      )}
      {/* Its own region, so the change from Copy to Copied is announced. */}
      <p className={styles.visuallyHidden} aria-live="polite" data-copy-announcement>
        {copiedLink === undefined ? null : t("gift.give.copiedNotice")}
      </p>
      {state.kind === "refused" && (
        <div
          className={classNames(styles.result, styles.refused)}
          data-state="refused"
          data-code={state.code}
          role="alert"
        >
          <p className={styles.resultText}>
            {state.code === "GIFT_ALREADY_MADE"
              ? state.expiresAtMs === undefined
                ? t("gift.give.GIFT_ALREADY_MADE.noDate")
                : t("gift.give.GIFT_ALREADY_MADE", { date: formatTime(state.expiresAtMs) })
              : t(`gift.give.${state.code}`)}
          </p>
        </div>
      )}
      {state.kind === "unavailable" && (
        <div
          className={classNames(styles.result, styles.unknown)}
          data-state="unavailable"
          role="alert"
        >
          <p className={styles.resultText}>{t("gift.give.unavailable")}</p>
        </div>
      )}
      {state.kind === "notConfigured" && (
        <div
          className={classNames(styles.result, styles.unknown)}
          data-state="not-configured"
          role="alert"
        >
          <p className={styles.resultText}>{t("gift.give.notConfigured")}</p>
        </div>
      )}
      <MadeGiftLinks
        links={links}
        appOrigin={appOrigin}
        states={linkStates}
        isChecking={isChecking}
        copiedLink={copiedLink}
        formatTime={formatTime}
        onCopy={(link) => {
          void copy(link);
        }}
        onForget={forget}
        onCheck={() => {
          void checkAgain();
        }}
      />
    </>
  );
}

function CopyButton({
  isCopied,
  onCopy,
}: {
  readonly isCopied: boolean;
  readonly onCopy: () => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <button
      className={classNames(styles.copy, isCopied && styles.copied)}
      type="button"
      onClick={onCopy}
    >
      <Icon name={isCopied ? "check" : "copy"} size={18} />
      {t(isCopied ? "gift.give.copied" : "gift.give.copy")}
    </button>
  );
}

type MadeGiftLinksProps = {
  readonly links: readonly SavedGiftLink[];
  readonly appOrigin: string;
  readonly states: LinkStates;
  readonly isChecking: boolean;
  readonly copiedLink: string | undefined;
  readonly formatTime: (atMs: number) => string;
  readonly onCopy: (link: string) => void;
  readonly onForget: (giftCode: string) => void;
  readonly onCheck: () => void;
};

/** The links made on this device, each with where it stands at the reseller. */
function MadeGiftLinks({
  links,
  appOrigin,
  states,
  isChecking,
  copiedLink,
  formatTime,
  onCopy,
  onForget,
  onCheck,
}: MadeGiftLinksProps): JSX.Element | null {
  const { t } = useI18n();
  if (links.length === 0) return null;
  return (
    <section className={styles.madeLinks} aria-labelledby="made-gift-links">
      <div className={styles.madeLinksHead}>
        <h2 className={styles.madeLinksTitle} id="made-gift-links">
          {t("gift.links.title")}
        </h2>
        <button
          className={styles.quietButton}
          type="button"
          onClick={onCheck}
          disabled={isChecking}
        >
          <Icon name="refresh" size={16} />
          {t(isChecking ? "gift.links.checking" : "gift.links.check")}
        </button>
      </div>
      <p className={styles.note}>{t("gift.links.lead")}</p>
      {states === "unavailable" && (
        <p className={styles.note} role="status">
          {t("gift.links.unavailable")}
        </p>
      )}
      <ul className={styles.linkList}>
        {links.map((saved) => {
          const link = formatGiftLink(appOrigin, saved.giftCode);
          const status = typeof states === "object" ? states.get(saved.giftCode) : undefined;
          const shown = status?.state ?? "unchecked";
          return (
            <li key={saved.giftCode} className={styles.linkItem} data-gift-state={shown}>
              <div className={styles.linkItemHead}>
                <span className={classNames(styles.linkState, styles[`state_${shown}`])}>
                  {t(`gift.links.state.${shown}`)}
                </span>
                <span className={styles.linkFrom} translate="no">
                  {t("gift.links.from", { ending: saved.voucherEnding })}
                </span>
              </div>
              <div className={styles.linkRow}>
                <Input
                  aria-label={t("gift.give.linkLabel")}
                  readOnly
                  translate="no"
                  value={link}
                  onFocus={(event) => {
                    event.currentTarget.select();
                  }}
                />
                <CopyButton
                  isCopied={copiedLink === link}
                  onCopy={() => {
                    onCopy(link);
                  }}
                />
              </div>
              <div className={styles.linkItemFoot}>
                <span className={styles.note}>
                  {t("gift.links.dates", {
                    made: formatTime(saved.madeAtMs),
                    expires: formatTime(saved.expiresAtMs),
                  })}
                </span>
                <button
                  className={styles.forget}
                  type="button"
                  data-forget-gift=""
                  onClick={() => {
                    onForget(saved.giftCode);
                  }}
                >
                  <Icon name="trash" size={16} />
                  {t("gift.links.forget")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
