import { Button } from "antd";
import { useEffect, useState } from "react";
import type { JSX, ReactNode } from "react";
import { classNames } from "#src/shared/lib/class-names.ts";
import {
  getCreditQuotes,
  type CreditNotChargedCode,
  type GetQuotesResult,
} from "#src/features/credit/credit-client.ts";
import {
  getPageCreditKeyStore,
  type CreditKeyStore,
} from "#src/features/credit/credit-key-store.ts";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import { pendingVoucher, type PendingVoucher } from "#src/features/redeem/pending-voucher.ts";
import { configuredResellerUrl } from "#src/shared/api/reseller-node.ts";
import type { FetchFn } from "#src/shared/api/reseller-client.ts";
import { routeHref } from "#src/shared/routing/routes.ts";
import styles from "#src/features/credit/ui/credit-screen.module.css";
import { Icon } from "#src/shared/ui/icon.tsx";
import { PageHeader } from "#src/shared/ui/page-header.tsx";

export type CreditServices = {
  readonly fetchFn: FetchFn;
  readonly keyStore: CreditKeyStore;
  readonly resellerUrl: string | undefined;
  readonly pending: PendingVoucher;
};

let pageCreditServices: CreditServices | undefined;

// One object per page: effects depend on it, so a new one each render would rerun them.
export function pageServices(): CreditServices {
  pageCreditServices ??= {
    fetchFn: (input, init) => fetch(input, init),
    keyStore: getPageCreditKeyStore(),
    resellerUrl: configuredResellerUrl(),
    pending: pendingVoucher,
  };
  return pageCreditServices;
}

export function useDocumentTitle(titleKey: MessageKey): void {
  const { t } = useI18n();
  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t(titleKey), brand: BRAND_NAME });
  }, [t, titleKey]);
}

export type Tone = "paid" | "refused" | "unknown" | "pending";

const TONE_CLASSES: Readonly<Record<Tone, string | undefined>> = {
  paid: styles.made,
  refused: styles.refused,
  unknown: styles.unknown,
  pending: styles.pending,
};

export function Result(props: {
  readonly tone: Tone;
  readonly "data-state": string;
  readonly "data-code"?: string | undefined;
  readonly children: ReactNode;
}): JSX.Element {
  const isAlert = props.tone === "refused" || props.tone === "unknown";
  return (
    <div
      className={classNames(styles.result, TONE_CLASSES[props.tone])}
      data-state={props["data-state"]}
      data-code={props["data-code"]}
      role={isAlert ? "alert" : "status"}
    >
      {props.children}
    </div>
  );
}

export function HeldBy(): JSX.Element {
  const { t } = useI18n();
  return (
    <p className={styles.heldBy} data-held-by="">
      {t("credit.heldBy", { brand: BRAND_NAME })}
    </p>
  );
}

export function useCreditQuotes(fetchFn: FetchFn): GetQuotesResult | undefined {
  const [quotes, setQuotes] = useState<GetQuotesResult | undefined>(undefined);
  useEffect(() => {
    let isCurrent = true;
    void getCreditQuotes(fetchFn).then((next) => {
      if (isCurrent) setQuotes(next);
    });
    return () => {
      isCurrent = false;
    };
  }, [fetchFn]);
  return quotes;
}

export function NeedCredit(): JSX.Element {
  const { t } = useI18n();
  return (
    <Result tone="pending" data-state="need-credit">
      <p className={styles.resultText}>{t("credit.needCredit")}</p>
      <Button type="link" href={routeHref("wallet")}>
        {t("credit.walletLink")}
      </Button>
    </Result>
  );
}

export function NotCharged({ code }: { readonly code: CreditNotChargedCode }): JSX.Element {
  const { t } = useI18n();
  return (
    <Result tone="refused" data-state="not-charged" data-code={code}>
      <p className={styles.resultText}>{t(`credit.notCharged.${code}`)}</p>
    </Result>
  );
}

// Never sent again by itself: a second request would be a second charge.
export function Unconfirmed(): JSX.Element {
  const { t } = useI18n();
  return (
    <Result tone="unknown" data-state="unconfirmed">
      <p className={styles.resultText}>{t("credit.unconfirmed")}</p>
      <Button type="link" href={routeHref("wallet")}>
        {t("credit.historyLink")}
      </Button>
    </Result>
  );
}

export function CreditScreen(): JSX.Element {
  const { t } = useI18n();
  useDocumentTitle("credit.title");
  return (
    <section className={styles.screen}>
      <PageHeader title={t("credit.title")} />
      <HeldBy />
      <p className={styles.lead}>{t("credit.why", { brand: BRAND_NAME })}</p>
      <ul className={styles.facts}>
        <li className={styles.fact}>
          <span className={styles.factIcon} aria-hidden="true">
            <Icon name="lock" size={18} />
          </span>
          <p>{t("credit.noWithdraw")}</p>
        </li>
        <li className={styles.fact}>
          <span className={styles.factIcon} aria-hidden="true">
            <Icon name="key" size={18} />
          </span>
          <p>{t("credit.keyLoss")}</p>
        </li>
        <li className={styles.fact}>
          <span className={styles.factIcon} aria-hidden="true">
            <Icon name="wallet" size={18} />
          </span>
          <p>{t("node.credit.howTo")}</p>
        </li>
      </ul>
      <Button type="primary" href={routeHref("wallet")}>
        {t("credit.walletLink")}
        <Icon name="arrowRight" size={18} />
      </Button>
    </section>
  );
}
