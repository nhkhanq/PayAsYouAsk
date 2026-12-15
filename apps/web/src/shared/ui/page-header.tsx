import { Button, Typography } from "antd";
import type { JSX } from "react";
import styles from "#src/shared/ui/page-header.module.css";
import { Icon } from "#src/shared/ui/icon.tsx";
import { classNames } from "#src/shared/lib/class-names.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import { routeHref } from "#src/shared/routing/routes.ts";

type PageHeaderProps = {
  readonly title: string;
  readonly lead?: string;
  readonly hasBackToWallet?: boolean;
};

export function PageHeader({ title, lead, hasBackToWallet = false }: PageHeaderProps): JSX.Element {
  const { t } = useI18n();
  return (
    <div className={styles.head}>
      {hasBackToWallet && (
        <Button
          type="text"
          size="small"
          className={classNames(styles.back)}
          href={routeHref("wallet")}
          aria-label={t("app.backTo", { screen: t("nav.wallet") })}
          icon={<Icon name="chevron" size={16} className={styles.backIcon} />}
        >
          {t("nav.wallet")}
        </Button>
      )}
      <Typography.Title level={1} className={classNames(styles.title)} tabIndex={-1}>
        {title}
      </Typography.Title>
      {lead !== undefined && (
        <Typography.Paragraph type="secondary" className={classNames(styles.lead)}>
          {lead}
        </Typography.Paragraph>
      )}
    </div>
  );
}
