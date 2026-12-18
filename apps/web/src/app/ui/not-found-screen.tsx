import { Button } from "antd";
import { useEffect } from "react";
import type { JSX } from "react";
import styles from "#src/app/ui/not-found-screen.module.css";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import { routeHref } from "#src/shared/routes.ts";
import { LogoMark, Wordmark } from "#src/shared/ui/logo.tsx";

export function NotFoundScreen(): JSX.Element {
  const { t } = useI18n();

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("notFound.title"), brand: BRAND_NAME });
  }, [t]);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <a className={styles.brand} href={routeHref("home")}>
          <LogoMark size={32} />
          <Wordmark />
        </a>
      </header>
      <main className={styles.main}>
        <p className={styles.number} aria-hidden="true">
          <LogoMark size={112} mood="think" />
        </p>
        <h1 className={styles.title}>{t("notFound.title")}</h1>
        <p className={styles.body}>{t("notFound.body")}</p>
        <div className={styles.actions}>
          <Button type="primary" size="large" href={routeHref("chat")}>
            {t("notFound.chat")}
          </Button>
          <Button size="large" href={routeHref("home")}>
            {t("notFound.home")}
          </Button>
        </div>
      </main>
    </div>
  );
}
