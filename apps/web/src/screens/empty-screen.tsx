import { useEffect } from "react";
import type { JSX, ReactNode } from "react";
import styles from "#src/screens/empty-screen.module.css";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";

type EmptyScreenProps = {
  readonly titleKey: MessageKey;
  readonly emptyKey: MessageKey;
  readonly children?: ReactNode;
};

export function EmptyScreen({ titleKey, emptyKey, children }: EmptyScreenProps): JSX.Element {
  const { t } = useI18n();

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t(titleKey), brand: BRAND_NAME });
  }, [t, titleKey]);

  return (
    <section className={styles.screen}>
      <h1 className={styles.title} tabIndex={-1}>
        {t(titleKey)}
      </h1>
      <p className={styles.lead}>{t(emptyKey)}</p>
      {children}
      <p className={styles.soon}>{t("screen.comingSoon", { screen: t(titleKey) })}</p>
    </section>
  );
}
