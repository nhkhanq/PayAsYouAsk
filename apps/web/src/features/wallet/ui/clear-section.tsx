import { Button } from "antd";
import { type JSX, useState } from "react";
import type { BackupState } from "#src/features/wallet/ui/backup-prompt.tsx";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { NodeStatus } from "#src/shared/node/node-runtime.ts";
import styles from "#src/features/wallet/ui/wallet-screen.module.css";
import { hasBackupFor } from "#src/shared/node/backup-mark.ts";
import {
  checkClearData,
  removeNode,
  type RemoveNodeResult,
} from "#src/features/wallet/clear-data.ts";
import { Result } from "#src/features/wallet/ui/result.tsx";
import { listedChannels } from "#src/features/wallet/ui/wallet-screen.tsx";
import type { WalletServices } from "#src/features/wallet/wallet-services.ts";

type ClearState =
  | { readonly kind: "idle" | "removing" | "error" }
  | { readonly kind: "refused"; readonly result: Extract<RemoveNodeResult, { refuse: string }> };

export function ClearSection(props: {
  readonly services: WalletServices;
  readonly status: NodeStatus;
  readonly backup: BackupState;
}): JSX.Element | null {
  const { services, status, backup } = props;
  const { t } = useI18n();
  const [isConfirmed, setIsConfirmed] = useState(false);
  const [state, setState] = useState<ClearState>({ kind: "idle" });
  const channels = listedChannels(status);
  const { node } = backup;
  // Kept once removal has started: stopping the node turns the status to stopped.
  if (node === undefined || (channels === undefined && state.kind === "idle")) return null;
  const check = checkClearData({
    channels: channels ?? [],
    hasBackup: hasBackupFor(backup.mark, node),
  });

  async function remove(databasePrefix: string): Promise<void> {
    const ops = services.channelOps();
    if (ops === undefined) return;
    setState({ kind: "removing" });
    try {
      const result = await removeNode({
        listChannels: () => ops.listChannels({ include_closed: true }),
        loadSetup: () => services.store.loadSetup(),
        stopNode: () => services.runtime.stop(),
        lockStore: services.lockStore,
        factory: services.databases(),
        databasePrefix,
      });
      if ("refuse" in result) setState({ kind: "refused", result });
      else services.reload();
    } catch {
      // Converted to a message: the keys are deleted last, so a failure leaves them in place.
      setState({ kind: "error" });
    }
  }

  return (
    <section className={styles.section} aria-labelledby="clear-title">
      <h2 className={styles.sectionTitle} id="clear-title">
        {t("clear.title")}
      </h2>
      <p className={styles.note}>{t("clear.lead")}</p>
      {"refuse" in check ? (
        <Result tone="refused" data-state="clear-refused" data-code={check.refuse}>
          {t(`clear.${check.refuse}`)}
        </Result>
      ) : (
        <>
          {check.warn !== undefined && (
            <Result tone="unknown" data-state="clear-warning" data-code={check.warn}>
              {t(`clear.${check.warn}`)}
            </Result>
          )}
          <label className={styles.checkbox}>
            <input
              type="checkbox"
              name="confirmClear"
              checked={isConfirmed}
              onChange={(event) => {
                setIsConfirmed(event.currentTarget.checked);
              }}
            />
            {t("clear.confirm")}
          </label>
          <Button
            danger
            data-action="clear"
            disabled={!isConfirmed || state.kind === "removing"}
            aria-busy={state.kind === "removing"}
            onClick={() => {
              void remove(node.databasePrefix);
            }}
          >
            {t("clear.submit")}
          </Button>
        </>
      )}
      {state.kind === "refused" && (
        <Result tone="refused" data-state="clear-refused" data-code={state.result.refuse}>
          {state.result.refuse === "NODE_IN_OTHER_TAB"
            ? t("node.otherTab", { brand: BRAND_NAME })
            : t(`clear.${state.result.refuse}`)}
        </Result>
      )}
      {state.kind === "error" && (
        <Result tone="unknown" data-state="error">
          {t("wallet.error")}
        </Result>
      )}
    </section>
  );
}
