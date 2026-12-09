import type { JSX } from "react";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import { routeHref } from "#src/routes.ts";
import { EmptyScreen } from "#src/screens/empty-screen.tsx";
import styles from "#src/screens/empty-screen.module.css";

export function WalletScreen(): JSX.Element {
  const { t } = useI18n();
  return (
    <EmptyScreen titleKey="wallet.title" emptyKey="wallet.empty">
      <p>
        <a className={styles.link} href={routeHref("gift")}>
          {t("wallet.giftLink")}
        </a>
      </p>
    </EmptyScreen>
  );
}
