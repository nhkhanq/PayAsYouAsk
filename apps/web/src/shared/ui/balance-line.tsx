import { formatCkb } from "@payasyouask/core";
import type { JSX } from "react";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import { formatCkbShort } from "#src/shared/lib/format-ckb-short.ts";
import { Icon } from "#src/shared/ui/icon.tsx";
import composer from "#src/shared/ui/composer.module.css";

export function BalanceLine({ shannons }: { readonly shannons: bigint }): JSX.Element {
  const { t } = useI18n();
  return (
    <p className={composer.balance} data-balance="">
      <Icon name="wallet" size={14} />
      <span className={composer.balanceExact}>
        {t("chat.balance", { amount: formatCkb(shannons) })}
      </span>
      <span className={composer.balanceShort} aria-hidden="true">
        {formatCkbShort(shannons)}
      </span>
    </p>
  );
}
