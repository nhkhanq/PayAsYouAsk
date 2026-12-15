import { useEffect, useId, useState } from "react";
import type { JSX } from "react";
import { Icon } from "#src/shared/ui/icon.tsx";
import { classNames } from "#src/shared/lib/class-names.ts";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import styles from "#src/features/help/ui/help-screen.module.css";
import { PageHeader } from "#src/shared/ui/page-header.tsx";
import { routeHref } from "#src/shared/routing/routes.ts";

const TOPICS = ["pay", "hold", "fail", "unknown", "browser", "setup", "iphone", "testnet"] as const;
type Topic = (typeof TOPICS)[number];

const question = (topic: Topic): MessageKey => `help.q.${topic}`;
const answer = (topic: Topic): MessageKey => `help.a.${topic}`;

export function HelpScreen(): JSX.Element {
  const { t } = useI18n();
  const id = useId();
  const [open, setOpen] = useState<Topic | undefined>("pay");

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("help.title"), brand: BRAND_NAME });
  }, [t]);

  return (
    <section className={styles.screen}>
      <PageHeader title={t("help.title")} lead={t("help.lead")} />
      <ul className={styles.list}>
        {TOPICS.map((topic) => {
          const isOpen = open === topic;
          const panelId = `${id}-${topic}`;
          return (
            <li key={topic} className={classNames(styles.item, isOpen && styles.open)}>
              <h2 className={styles.question}>
                <button
                  type="button"
                  className={styles.toggle}
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => {
                    setOpen(isOpen ? undefined : topic);
                  }}
                >
                  <span>{t(question(topic))}</span>
                  <Icon name="plus" size={18} className={styles.plus} />
                </button>
              </h2>
              <div id={panelId} className={styles.answer} hidden={!isOpen}>
                <p>{t(answer(topic), { brand: BRAND_NAME })}</p>
              </div>
            </li>
          );
        })}
      </ul>
      <a className={styles.apiLink} href={routeHref("api")}>
        <Icon name="code" size={18} />
        <span>{t("help.apiLink")}</span>
      </a>
    </section>
  );
}
