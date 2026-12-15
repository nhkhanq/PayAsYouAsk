import { Button } from "antd";
import type { Channel, NodeSnapshot } from "@payasyouask/fiber";
import { type JSX, useEffect, useState, useSyncExternalStore } from "react";
import { classNames } from "#src/shared/lib/class-names.ts";
import { useBackupState } from "#src/features/wallet/ui/backup-prompt.tsx";
import { Icon } from "#src/shared/ui/icon.tsx";
import { ckbParts } from "#src/shared/lib/format-ckb-short.ts";
import { Sheet } from "#src/shared/ui/sheet.tsx";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { NodeStatus } from "#src/shared/node/node-runtime.ts";
import { channelFunds } from "#src/features/images/image-session.ts";
import { shownBalance } from "#src/features/redeem/setup-state.ts";
import { getPageRedeemSetup, useRedeemSetupState } from "#src/features/redeem/use-redeem-setup.ts";
import { SpendingLimitsSection } from "#src/features/wallet/ui/spending-limits.tsx";
import { routeHref } from "#src/shared/routes.ts";
import styles from "#src/features/wallet/ui/wallet-screen.module.css";
import { hasBackupFor } from "#src/shared/node/backup-mark.ts";
import { PageHeader } from "#src/shared/ui/page-header.tsx";
import { SyncSection } from "#src/features/sync/ui/sync-section.tsx";
import { type SyncControls, useSyncControlsStatus } from "#src/features/sync/sync-controls.ts";
import { BackupSection } from "#src/features/wallet/ui/backup-section.tsx";
import { ClearSection } from "#src/features/wallet/ui/clear-section.tsx";
import { FundSection } from "#src/features/wallet/ui/fund-section.tsx";
import { RestoreSection } from "#src/features/wallet/ui/restore-section.tsx";
import { WithdrawSection } from "#src/features/wallet/ui/withdraw-section.tsx";
import {
  getPageWalletServices,
  type WalletServices,
} from "#src/features/wallet/wallet-services.ts";

// Phases in which the node has listed its channels; "starting" has not yet.
const LISTED_PHASES = new Set(["connecting", "ready", "paused"]);

export function snapshotOf(status: NodeStatus): NodeSnapshot {
  return "unsupported" in status ? { stopped: "NODE_STOPPED" } : status;
}

export function listedChannels(status: NodeStatus): readonly Channel[] | undefined {
  return "phase" in status && LISTED_PHASES.has(status.phase) ? status.channels : undefined;
}

type SheetId = "fund" | "withdraw" | "backup" | "restore" | "clear" | "limits" | "sync";

const SHEET_TITLES: Readonly<Record<SheetId, string>> = {
  fund: "fund-title",
  withdraw: "withdraw-title",
  backup: "backup-title",
  restore: "restore-title",
  clear: "clear-title",
  limits: "limits-title",
  sync: "sync-title",
};

const NODE_ID_SHOWN_CHARS = 10;

function ActionTile(props: {
  readonly label: string;
  readonly isMain?: boolean;
  readonly href?: string;
  readonly onOpen?: () => void;
}): JSX.Element {
  return (
    <Button
      block
      size="large"
      shape="round"
      type={props.isMain === true ? "primary" : "default"}
      {...(props.href === undefined
        ? { "aria-haspopup": "dialog" as const, onClick: props.onOpen }
        : { href: props.href })}
    >
      {props.label}
    </Button>
  );
}

function SyncRow(props: {
  readonly controls: SyncControls;
  readonly onOpen: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const isOn = useSyncControlsStatus(props.controls).state !== "off";
  return (
    <SafetyRow
      label={t("wallet.safety.sync")}
      badge={{ text: t(isOn ? "wallet.safety.syncOn" : "wallet.safety.syncOff"), isDone: isOn }}
      onOpen={props.onOpen}
    />
  );
}

function SafetyRow(props: {
  readonly label: string;
  readonly badge?: { readonly text: string; readonly isDone: boolean };
  readonly isDanger?: boolean;
  readonly onOpen: () => void;
}): JSX.Element {
  return (
    <li>
      <button
        type="button"
        className={classNames(styles.row, props.isDanger === true && styles.rowDanger)}
        aria-haspopup="dialog"
        onClick={props.onOpen}
      >
        <span className={styles.rowLabel}>{props.label}</span>
        {props.badge !== undefined && (
          <span className={classNames(styles.badge, props.badge.isDone && styles.badgeDone)}>
            {props.badge.text}
          </span>
        )}
        <Icon name="chevron" size={18} className={styles.rowChevron} />
      </button>
    </li>
  );
}

// The number large, its unit small, so a long balance still fits one line on a phone.
/** Whole CKB large, then the two decimals and the unit smaller; every shannon in the title. */
function AmountParts({ shannons }: { readonly shannons: bigint }): JSX.Element {
  const parts = ckbParts(shannons);
  return (
    <span title={parts.exact}>
      <span key={parts.exact} className={styles.amountNumber}>
        {parts.whole}
      </span>
      <span className={styles.amountFraction}>{parts.fraction}</span>
      <span className={styles.amountUnit}>{parts.unit}</span>
    </span>
  );
}

export function WalletScreen({
  services = getPageWalletServices(),
}: { readonly services?: WalletServices } = {}): JSX.Element {
  const { t } = useI18n();
  const { runtime } = services;
  const status = useSyncExternalStore(runtime.subscribe, runtime.getStatus, runtime.getStatus);
  const backup = useBackupState(services.store, services.runtime.subscribe);
  const [sheet, setSheet] = useState<SheetId | undefined>(undefined);
  const channels = listedChannels(status);
  const setupState = useRedeemSetupState(services.setup ?? getPageRedeemSetup());
  const balance = shownBalance(
    channels === undefined || channels.length === 0
      ? undefined
      : channelFunds(channels).inChannelShannons,
    setupState,
  );
  const nodeId = "phase" in status ? status.nodeId : undefined;
  const { node } = backup;

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("wallet.title"), brand: BRAND_NAME });
  }, [t]);

  const sheetProps = (
    id: SheetId,
  ): {
    readonly isOpen: boolean;
    readonly onClose: () => void;
    readonly labelledBy: string;
  } => ({
    isOpen: sheet === id,
    onClose: () => {
      setSheet(undefined);
    },
    labelledBy: SHEET_TITLES[id],
  });

  return (
    <section className={styles.screen}>
      <PageHeader title={t("wallet.title")} />
      <div className={styles.card}>
        <div className={styles.cardHead}>
          <p className={styles.cardLabel}>{t("wallet.balanceLabel")}</p>
          {nodeId !== undefined && (
            <p className={styles.cardId} translate="no" title={t("wallet.idHint")}>
              {t("wallet.id", { id: nodeId.slice(0, NODE_ID_SHOWN_CHARS) })}
            </p>
          )}
        </div>
        {balance === undefined ? (
          <>
            <p className={styles.cardEmpty}>{t("wallet.noBalance")}</p>
            <p className={styles.cardHint}>{t("wallet.noBalanceHint")}</p>
          </>
        ) : (
          <>
            <p className={styles.cardAmount} data-wallet-balance="">
              <AmountParts shannons={balance} />
            </p>
            <p className={styles.cardDeposit} data-deposit-note="">
              {t("wallet.depositNote")}
            </p>
          </>
        )}
      </div>
      <ul className={styles.actions} aria-label={t("wallet.actions")}>
        <li>
          <ActionTile isMain label={t("wallet.action.redeem")} href={routeHref("redeem")} />
        </li>
        <li>
          <ActionTile label={t("wallet.action.gift")} href={routeHref("gift")} />
        </li>
        <li>
          <ActionTile
            label={t("wallet.action.fund")}
            onOpen={() => {
              setSheet("fund");
            }}
          />
        </li>
        <li>
          <ActionTile
            label={t("wallet.action.withdraw")}
            onOpen={() => {
              setSheet("withdraw");
            }}
          />
        </li>
      </ul>
      <section className={styles.safety} aria-labelledby="safety-title">
        <h2 className={styles.safetyTitle} id="safety-title">
          {t("wallet.safety")}
        </h2>
        <ul className={styles.rows}>
          {node !== undefined && (
            <SafetyRow
              label={t("wallet.safety.backup")}
              badge={
                hasBackupFor(backup.mark, node)
                  ? { text: t("wallet.safety.backupDone"), isDone: true }
                  : { text: t("wallet.safety.backupTodo"), isDone: false }
              }
              onOpen={() => {
                setSheet("backup");
              }}
            />
          )}
          {services.limits === undefined ? null : (
            <SafetyRow
              label={t("limits.title")}
              onOpen={() => {
                setSheet("limits");
              }}
            />
          )}
          {services.sync === undefined ? null : (
            <SyncRow
              controls={services.sync}
              onOpen={() => {
                setSheet("sync");
              }}
            />
          )}
          <SafetyRow
            label={t("wallet.safety.restore")}
            onOpen={() => {
              setSheet("restore");
            }}
          />
          {node !== undefined && (
            <SafetyRow
              label={t("wallet.safety.remove")}
              isDanger
              onOpen={() => {
                setSheet("clear");
              }}
            />
          )}
        </ul>
      </section>
      <Sheet {...sheetProps("fund")}>
        <FundSection funding={services.funding} delayMs={services.intervals.resumeDelayMs} />
      </Sheet>
      <Sheet {...sheetProps("withdraw")}>
        <WithdrawSection services={services} status={status} />
      </Sheet>
      {node !== undefined && (
        <Sheet {...sheetProps("backup")}>
          <BackupSection services={services} />
        </Sheet>
      )}
      <Sheet {...sheetProps("restore")}>
        <RestoreSection services={services} />
      </Sheet>
      {services.limits === undefined ? null : (
        <Sheet {...sheetProps("limits")}>
          <SpendingLimitsSection
            store={services.limits.store}
            models={services.limits.models()}
            nowMs={services.nowMs}
            spendsKey={sheet ?? ""}
          />
        </Sheet>
      )}
      {services.sync === undefined ? null : (
        <Sheet {...sheetProps("sync")}>
          <SyncSection controls={services.sync} />
        </Sheet>
      )}
      <Sheet {...sheetProps("clear")}>
        <ClearSection services={services} status={status} backup={backup} />
      </Sheet>
    </section>
  );
}
