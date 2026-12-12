import type { JSX } from "react";
import styles from "#src/components/page-header.module.css";
import { Icon, type IconName } from "#src/components/icon.tsx";
import { LogoMark } from "#src/components/logo.tsx";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import { routeHref } from "#src/routes.ts";

type PageHeaderProps = {
  readonly title: string;
  readonly lead?: string;
  /** An icon tile, or the mascot. */
  readonly icon?: IconName | "mark";
  readonly tone?: "brand" | "spark";
  /** For the wallet's own pages, reached from it rather than from the navigation. */
  readonly hasBackToWallet?: boolean;
};

// One heading shape for every screen: art and title on a row, the lead under them.
export function PageHeader({
  title,
  lead,
  icon,
  tone = "brand",
  hasBackToWallet = false,
}: PageHeaderProps): JSX.Element {
  const { t } = useI18n();
  return (
    <div className={styles.head}>
      {hasBackToWallet && (
        <a
          className={styles.back}
          href={routeHref("wallet")}
          aria-label={t("app.backTo", { screen: t("nav.wallet") })}
        >
          <Icon name="chevron" size={18} className={styles.backIcon} />
          {t("nav.wallet")}
        </a>
      )}
      <div className={styles.row}>
        {icon === "mark" && <LogoMark size={44} mood="blink" className={styles.mark} />}
        {icon !== undefined && icon !== "mark" && (
          <span className={styles.art} data-tone={tone} aria-hidden="true">
            <Icon name={icon} size={22} />
          </span>
        )}
        <h1 className={styles.title} tabIndex={-1}>
          {title}
        </h1>
      </div>
      {lead !== undefined && <p className={styles.lead}>{lead}</p>}
    </div>
  );
}
