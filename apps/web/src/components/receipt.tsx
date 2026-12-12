import { formatCkb, formatUsdMicrosAsCents } from "@payasyouask/core";
import type { JSX } from "react";
import styles from "#src/components/receipt.module.css";
import { Popover } from "#src/components/popover.tsx";
import type { Receipt } from "#src/chat/chat-session.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";

export function ReceiptButton({ receipt }: { readonly receipt: Receipt }): JSX.Element {
  const { t } = useI18n();
  return (
    <Popover label={t("receipt.open")} icon="receipt" data-receipt="">
      <dl className={styles.receipt}>
        <div>
          <dt>{t("receipt.price")}</dt>
          <dd>
            {t("receipt.cents", {
              cents: formatUsdMicrosAsCents(receipt.priceUsdMicros),
              ckb: formatCkb(receipt.priceShannons),
            })}
          </dd>
        </div>
        <div>
          <dt>{t("receipt.fee")}</dt>
          <dd>{formatCkb(receipt.feeShannons)}</dd>
        </div>
        <div>
          <dt>{t("receipt.payment")}</dt>
          <dd className={styles.hash} translate="no">
            {receipt.paymentHash}
          </dd>
        </div>
        <div>
          <dt>{t("receipt.time")}</dt>
          <dd>{new Date(receipt.paidAtMs).toLocaleString()}</dd>
        </div>
      </dl>
    </Popover>
  );
}
