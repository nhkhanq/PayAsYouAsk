import { Fragment, type JSX } from "react";
import { STEP_CALLS, STEP_IDS, type StepId } from "#src/features/developers/api-samples.ts";
import styles from "#src/features/developers/ui/request-flow.module.css";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";

const PARTIES: Readonly<Record<StepId, "service" | "node">> = {
  ask: "service",
  pay: "node",
  confirm: "node",
  read: "service",
};
const REPLIES: Readonly<Partial<Record<StepId, MessageKey>>> = {
  ask: "api.flow.invoice",
  confirm: "api.flow.preimage",
  read: "api.flow.answer",
};

/** One paid request: the code in the middle calls the service and its own node, and the node pays. */
export function RequestFlow({ cents }: { readonly cents: string | undefined }): JSX.Element {
  const { t } = useI18n();
  return (
    <figure className={styles.flow} role="img" aria-label={t("api.flow.label")}>
      <div className={styles.lanes}>
        <span>{t("api.flow.service")}</span>
        <span>{t("api.flow.code")}</span>
        <span>{t("api.flow.node")}</span>
      </div>
      <div className={styles.messages}>
        {STEP_IDS.map((id, index) => {
          const reply = REPLIES[id];
          return (
            <Fragment key={id}>
              <span className={styles.number}>{index + 1}</span>
              <span className={styles.message} data-with={PARTIES[id]} translate="no">
                <code>{id === "read" ? t("api.flow.withProof") : STEP_CALLS[id]}</code>
              </span>
              {id === "pay" ? (
                <span className={styles.payment}>
                  <span>
                    {cents === undefined ? t("api.flow.pays") : t("api.flow.paysUpTo", { cents })}
                  </span>
                </span>
              ) : null}
              {reply === undefined ? null : (
                <span className={styles.message} data-with={PARTIES[id]} data-reply="">
                  {t(reply)}
                </span>
              )}
            </Fragment>
          );
        })}
      </div>
    </figure>
  );
}
