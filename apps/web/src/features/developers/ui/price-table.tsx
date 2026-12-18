import { formatUsdMicrosAsCents } from "@payasyouask/core";
import { Button, Segmented } from "antd";
import { useState } from "react";
import type { JSX } from "react";
import type { ListedPrice, ListedPrices } from "#src/features/developers/listed-prices.ts";
import styles from "#src/features/developers/ui/price-table.module.css";
import { APP_SUFFIX, DOCUMENT_SUFFIX } from "#src/shared/api/service-client.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import { formatCkbShort } from "#src/shared/lib/format-ckb-short.ts";

type Kind = "chat" | "media";
type Unit = "cents" | "ckb";
const SHORT_ROWS = 8;
const KINDS: readonly { readonly value: Kind; readonly key: MessageKey }[] = [
  { value: "chat", key: "api.kind.chat" },
  { value: "media", key: "api.kind.media" },
];
const UNITS: readonly { readonly value: Unit; readonly key: MessageKey }[] = [
  { value: "cents", key: "api.unit.cents" },
  { value: "ckb", key: "api.unit.ckb" },
];
const ROUND_UP_SHANNONS = 999_999n;

// Rounded up: a price is never shown lower than it is.
const ckbOf = ({ totalShannons }: ListedPrice): string =>
  formatCkbShort(totalShannons + ROUND_UP_SHANNONS).replace(/ CKB$/, "");

// Two decimals on every row, so the amounts line up.
const centsOf = ({ usdMicros }: ListedPrice): string => {
  const [whole = "", fraction = ""] = formatUsdMicrosAsCents(usdMicros).split(".");
  return `${whole}.${fraction.padEnd(2, "0")}`;
};

export function PriceTable({ prices }: { readonly prices: ListedPrices }): JSX.Element {
  const { t } = useI18n();
  const [kind, setKind] = useState<Kind>("chat");
  const [unit, setUnit] = useState<Unit>("cents");
  const [isWhole, setIsWhole] = useState(false);
  const rows = kind === "chat" ? prices.chat : prices.media;
  const limit = isWhole ? rows.length : SHORT_ROWS;

  const amount = (price: ListedPrice | undefined): JSX.Element => (
    <td>
      {price === undefined ? (
        <span className={styles.none}>{t("api.notOffered")}</span>
      ) : unit === "cents" ? (
        t("api.priceCents", { cents: centsOf(price) })
      ) : (
        ckbOf(price)
      )}
    </td>
  );

  return (
    <div className={styles.prices}>
      <div className={styles.controls}>
        <Segmented<Kind>
          aria-label={t("api.col.model")}
          value={kind}
          options={KINDS.map(({ value, key }) => ({ value, label: t(key) }))}
          onChange={(next) => {
            setKind(next);
            setIsWhole(false);
          }}
        />
        <Segmented<Unit>
          aria-label={t("api.col.price")}
          value={unit}
          options={UNITS.map(({ value, key }) => ({ value, label: t(key) }))}
          onChange={setUnit}
        />
      </div>
      <table className={styles.table} data-kind={kind}>
        {kind === "chat" ? (
          <>
            <thead>
              <tr>
                <th scope="col">{t("api.col.model")}</th>
                <th scope="col">{t("api.col.message")}</th>
                <th scope="col">
                  {t("api.col.document")} <code translate="no">{DOCUMENT_SUFFIX}</code>
                </th>
                <th scope="col">
                  {t("api.col.app")} <code translate="no">{APP_SUFFIX}</code>
                </th>
              </tr>
            </thead>
            <tbody>
              {prices.chat.slice(0, limit).map((row) => (
                <tr key={row.model}>
                  <th scope="row" translate="no">
                    {row.model}
                  </th>
                  {amount(row.message)}
                  {amount(row.document)}
                  {amount(row.app)}
                </tr>
              ))}
            </tbody>
          </>
        ) : (
          <>
            <thead>
              <tr>
                <th scope="col">{t("api.col.model")}</th>
                <th scope="col">{t("api.col.each")}</th>
              </tr>
            </thead>
            <tbody>
              {prices.media.slice(0, limit).map((row) => (
                <tr key={row.model}>
                  <th scope="row" translate="no">
                    {row.videoSeconds === undefined
                      ? row.model
                      : t("images.videoModel", {
                          model: row.model,
                          seconds: String(row.videoSeconds),
                        })}
                  </th>
                  {amount(row.price)}
                </tr>
              ))}
            </tbody>
          </>
        )}
      </table>
      {rows.length <= limit ? null : (
        <Button
          shape="round"
          className={styles.all ?? ""}
          onClick={() => {
            setIsWhole(true);
          }}
        >
          {t("api.showModels", { count: String(rows.length) })}
        </Button>
      )}
    </div>
  );
}
