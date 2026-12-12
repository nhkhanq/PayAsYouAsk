import { formatVoucherCode, parseVoucherCode } from "@payasyouask/core";
import { useEffect, useState } from "react";
import type { JSX, SubmitEvent } from "react";
import { classNames } from "#src/class-names.ts";
import { Icon } from "#src/components/icon.tsx";
import { formatGiftLink, GIFT_ROUTE_HASH, parseGiftFragment } from "#src/gift-link.ts";
import type { GiftFragment } from "#src/gift-link.ts";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import { pendingVoucher as defaultPendingVoucher } from "#src/pending-voucher.ts";
import type { PendingVoucher } from "#src/pending-voucher.ts";
import { createGift } from "#src/reseller-client.ts";
import type { FetchFn, GiftReplyRefusalCode } from "#src/reseller-client.ts";
import { routeHref } from "#src/routes.ts";
import styles from "#src/screens/gift-screen.module.css";

type GiftScreenProps = {
  readonly fetchFn?: FetchFn;
  readonly resellerUrl?: string | undefined;
  readonly appOrigin?: string;
  readonly pending?: PendingVoucher;
};

type GiveState =
  | { readonly kind: "idle" }
  | { readonly kind: "sending" }
  | { readonly kind: "made"; readonly link: string; readonly expiresAtMs: number }
  | { readonly kind: "refused"; readonly code: GiftReplyRefusalCode }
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
      <div className={styles.head}>
        <span className={styles.art} aria-hidden="true">
          <Icon name="gift" size={30} />
        </span>
        <h1 className={styles.title} tabIndex={-1}>
          {t("gift.title")}
        </h1>
      </div>
      {received !== undefined ? (
        <ReceiveGift fragment={received} />
      ) : (
        <GiveGift fetchFn={fetchFn} resellerUrl={resellerUrl} appOrigin={appOrigin} />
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
        <a className={styles.button} href={routeHref("redeem")}>
          {t("gift.receive.redeem")}
        </a>
      </div>
      <p className={styles.note}>{t("gift.receive.note")}</p>
    </>
  );
}

type GiveGiftProps = {
  readonly fetchFn: FetchFn;
  readonly resellerUrl: string | undefined;
  readonly appOrigin: string;
};

function GiveGift({ fetchFn, resellerUrl, appOrigin }: GiveGiftProps): JSX.Element {
  const { t, locale } = useI18n();
  const [state, setState] = useState<GiveState>({ kind: "idle" });
  const [isCopied, setIsCopied] = useState(false);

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
    setIsCopied(false);
    setState({ kind: "sending" });
    const result = await createGift(fetchFn, resellerUrl, formatVoucherCode(parsed.ok));
    if ("ok" in result) {
      const link = formatGiftLink(appOrigin, result.ok.giftCode);
      setState({ kind: "made", link, expiresAtMs: result.ok.expiresAtMs });
    } else if ("refuse" in result) {
      setState({ kind: "refused", code: result.refuse });
    } else {
      setState({ kind: "unavailable" });
    }
  }

  async function copy(link: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(link);
      setIsCopied(true);
    } catch {
      // Recovered: the link stays selectable in the field to copy by hand.
      setIsCopied(false);
    }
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
        <button className={styles.button} type="submit" disabled={state.kind === "sending"}>
          {t("gift.give.submit")}
        </button>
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
            <input
              className={styles.input}
              id="gift-link"
              readOnly
              translate="no"
              value={state.link}
              onFocus={(event) => {
                event.currentTarget.select();
              }}
            />
            <button
              className={classNames(styles.copy, isCopied && styles.copied)}
              type="button"
              onClick={() => {
                void copy(state.link);
              }}
            >
              <Icon name={isCopied ? "check" : "copy"} size={18} />
              {t(isCopied ? "gift.give.copied" : "gift.give.copy")}
            </button>
          </div>
          <p className={styles.expires}>
            {t("gift.give.expires", {
              date: new Intl.DateTimeFormat(locale, {
                dateStyle: "medium",
                timeStyle: "short",
              }).format(state.expiresAtMs),
            })}
          </p>
          <p className={styles.note}>{t("gift.give.bearer")}</p>
        </div>
      )}
      {/* Its own region, so the change from Copy to Copied is announced. */}
      <p className={styles.visuallyHidden} aria-live="polite" data-copy-announcement>
        {isCopied ? t("gift.give.copiedNotice") : null}
      </p>
      {state.kind === "refused" && (
        <div
          className={classNames(styles.result, styles.refused)}
          data-state="refused"
          data-code={state.code}
          role="alert"
        >
          <p className={styles.resultText}>{t(`gift.give.${state.code}`)}</p>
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
    </>
  );
}
