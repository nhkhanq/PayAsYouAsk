import { Button, Input, Modal, Typography } from "antd";
import type { ccc } from "@ckb-ccc/core";
import {
  formatCkb,
  ONE_WAY_CHANNEL_RESERVE_SHANNONS,
  parseCkb,
  SHANNONS_PER_CKB,
} from "@payasyouask/core";
import type {
  Channel,
  NodeLockResult,
  NodeSnapshot,
  Script,
  UserChannelOps,
} from "@payasyouask/fiber";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { JSX, ReactNode, SubmitEvent } from "react";
import { classNames } from "#src/shared/lib/class-names.ts";
import { useBackupState, type BackupState } from "#src/features/wallet/ui/backup-prompt.tsx";
import { Icon } from "#src/shared/ui/icon.tsx";
import { ckbParts } from "#src/shared/lib/format-ckb-short.ts";
import { PasswordInput } from "#src/shared/ui/password-input.tsx";
import { Sheet } from "#src/shared/ui/sheet.tsx";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import type { PageNodeStore } from "#src/shared/node/indexed-db-node-store.ts";
import {
  getNodeRuntime,
  getPageNodeStore,
  lockPageNodeStore,
  newPageDatabasePrefix,
  type NodeRuntime,
  type NodeStatus,
} from "#src/shared/node/node-runtime.ts";
import { getPageSpendingStore, type SpendingStore } from "#src/shared/spending/spending-store.ts";
import { getPageChatSession } from "#src/features/chat/use-chat-session.ts";
import { channelFunds } from "#src/features/images/image-session.ts";
import {
  shownBalance,
  withdrawalOf,
  type RedeemSetup,
  type SetupState,
} from "#src/features/redeem/redeem-setup.ts";
import { getPageRedeemSetup, useRedeemSetupState } from "#src/features/redeem/use-redeem-setup.ts";
import { SpendingLimitsSection } from "#src/features/wallet/ui/spending-limits.tsx";
import { pageResellerNode } from "#src/features/wallet/funding-reseller.ts";
import { routeHref } from "#src/shared/routing/routes.ts";
import styles from "#src/features/wallet/ui/wallet-screen.module.css";
import { hasBackupFor } from "#src/shared/node/backup-mark.ts";
import {
  createCccFundingChain,
  prepareFunding,
  resumeFunding,
  type FundFromJoyIdDeps,
  type FundingSession,
  type FundOutcome,
} from "#src/features/wallet/fund-from-joyid.ts";
import {
  freeCoinsDepsOf,
  prepareFreeCoins,
  type FreeOutcome,
} from "#src/features/wallet/free-joyid-coins.ts";
import {
  connectJoyId,
  isInstalledApp,
  JOYID_TESTNET_APP_URL,
  openSigningPopup,
  signUrl,
} from "#src/features/wallet/joyid-popup.ts";
import { openPageCkbClient } from "#src/shared/api/ckb-client.ts";
import {
  checkClearData,
  removeNode,
  type DatabaseFactory,
  type RemoveNodeResult,
} from "#src/features/wallet/clear-data.ts";
import {
  BACKUP_FILE_TYPE,
  BACKUP_PASSWORD_MIN_LENGTH,
  backupFileName,
  createBackupFile,
  type BackupPasswordRefusalCode,
} from "#src/features/wallet/key-backup-file.ts";
import {
  restoreFromBackupFile,
  type RestoreFromFileResult,
} from "#src/features/wallet/restore-keys.ts";
import {
  createCccSweepPort,
  sweepOnChain,
  waitForSweep,
  type SweepIntervals,
  type SweepOutcome,
  type SweepPort,
  type SweepRefusalCode,
} from "#src/features/wallet/sweep.ts";
import {
  parseWithdrawAddress,
  type AddressRefusalCode,
} from "#src/features/wallet/withdraw-address.ts";
import {
  resumeWithdrawal,
  withdrawChannel,
  type WithdrawalResult,
  type WithdrawRefusalCode,
} from "#src/features/wallet/withdraw.ts";
import { PageHeader } from "#src/shared/ui/page-header.tsx";
import { PAGE_SYNC_CONTROLS } from "#src/features/sync/page-sync.ts";
import {
  SyncSection,
  useSyncControlsStatus,
  type SyncControls,
} from "#src/features/sync/ui/sync-section.tsx";

export type WalletServices = {
  readonly runtime: Pick<NodeRuntime, "getStatus" | "subscribe" | "stop">;
  readonly channelOps: () =>
    Pick<UserChannelOps, "closeChannel" | "waitForClose" | "listChannels"> | undefined;
  readonly store: Pick<
    PageNodeStore,
    | "load"
    | "loadSetup"
    | "loadBackupMark"
    | "saveBackupMark"
    | "replaceNode"
    | "subscribeBackupMark"
  >;
  readonly ckbClient: () => ccc.Client;
  readonly sweepPort: (ckbKey: Uint8Array) => SweepPort;
  readonly lockStore: () => Promise<NodeLockResult>;
  readonly newDatabasePrefix: () => string;
  readonly databases: () => DatabaseFactory;
  readonly saveFile: (bytes: Uint8Array, name: string) => void;
  readonly reload: () => void;
  readonly nowMs: () => number;
  /** What paid uses may spend a day and per model; checked before every paid message. */
  readonly limits?: { readonly store: SpendingStore; readonly models: () => readonly string[] };
  readonly intervals: WalletIntervals;
  /** Absent when the reseller's node is not configured: funding from JoyID is unavailable. */
  readonly funding?: FundFromJoyIdDeps;
  readonly sync?: SyncControls;
  /** Runs a withdrawal of part of the channel; the page's redemption setup when absent. */
  readonly setup?: RedeemSetup;
};

export type WalletIntervals = { readonly resumeDelayMs: number; readonly sweep: SweepIntervals };

const PAGE_INTERVALS: WalletIntervals = {
  resumeDelayMs: 3000,
  sweep: { pollIntervalMs: 3000, timeoutMs: 180_000 },
};
// Phases in which the node has listed its channels; "starting" has not yet.
const LISTED_PHASES = new Set(["connecting", "ready", "paused"]);

const BACKUP_FILE_ACCEPT = `.backup,${BACKUP_FILE_TYPE}`;

let pageCkbClient: ccc.Client | undefined;
let pageWalletServices: WalletServices | undefined;

function downloadFile(bytes: Uint8Array, name: string): void {
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type: BACKUP_FILE_TYPE }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

// One object per page: effects depend on it, so a new one each render would rerun them.
function pageServices(): WalletServices {
  pageWalletServices ??= createPageServices();
  return pageWalletServices;
}

function pageFunding(
  runtime: NodeRuntime,
  client: () => ccc.Client,
): FundFromJoyIdDeps | undefined {
  const reseller = pageResellerNode();
  if (!("ok" in reseller)) return undefined;
  const joyidOrigin = new URL(JOYID_TESTNET_APP_URL).origin;
  return {
    joyId: {
      isInstalledApp,
      connect: () =>
        connectJoyId({
          joyidAppUrl: JOYID_TESTNET_APP_URL,
          redirectUrl: window.location.href,
          name: BRAND_NAME,
        }),
      openSigning: (request, deadlineMs) =>
        openSigningPopup({
          host: window,
          url: signUrl(request, JOYID_TESTNET_APP_URL),
          joyidOrigin,
          deadlineMs,
        }),
    },
    get chain() {
      return createCccFundingChain(client());
    },
    ops: () => runtime.lifecycle()?.channelOps(),
    rememberChannel: async (known) => {
      await runtime.lifecycle()?.rememberChannel(known);
    },
    reseller: reseller.ok,
    appName: BRAND_NAME,
    redirectUrl: window.location.href,
    nowMs: Date.now,
  };
}

function createPageServices(): WalletServices {
  const runtime = getNodeRuntime();
  const ckbClient = (): ccc.Client => {
    pageCkbClient ??= openPageCkbClient(window.location.origin).value;
    return pageCkbClient;
  };
  const funding = pageFunding(runtime, ckbClient);
  const session = getPageChatSession();
  return {
    ...(funding === undefined ? {} : { funding }),
    sync: PAGE_SYNC_CONTROLS,
    limits: {
      store: getPageSpendingStore(),
      models: () => {
        const { quote } = session.getState();
        return quote.kind === "ready" ? quote.quotes.map((listed) => listed.model) : [];
      },
    },
    runtime,
    channelOps: () => runtime.lifecycle()?.channelOps(),
    store: getPageNodeStore(),
    ckbClient,
    sweepPort: (ckbKey) => createCccSweepPort(ckbClient(), ckbKey),
    lockStore: lockPageNodeStore,
    newDatabasePrefix: newPageDatabasePrefix,
    databases: () => indexedDB,
    saveFile: downloadFile,
    reload: () => {
      window.location.reload();
    },
    nowMs: Date.now,
    intervals: PAGE_INTERVALS,
  };
}

function snapshotOf(status: NodeStatus): NodeSnapshot {
  return "unsupported" in status ? { stopped: "NODE_STOPPED" } : status;
}

function listedChannels(status: NodeStatus): readonly Channel[] | undefined {
  return "phase" in status && LISTED_PHASES.has(status.phase) ? status.channels : undefined;
}

function formField(form: HTMLFormElement, name: string): string {
  const value = new FormData(form).get(name);
  return typeof value === "string" ? value : "";
}

type Tone = "paid" | "refused" | "unknown" | "pending";

const TONE_CLASSES: Readonly<Record<Tone, string | undefined>> = {
  paid: styles.made,
  refused: styles.refused,
  unknown: styles.unknown,
  pending: styles.pending,
};

function Result(props: {
  readonly tone: Tone;
  readonly "data-state": string;
  readonly "data-code"?: string;
  /** The transaction the result is about, kept out of the text so the message stays short. */
  readonly "data-tx"?: string;
  readonly children: ReactNode;
}): JSX.Element {
  const isAlert = props.tone === "refused" || props.tone === "unknown";
  return (
    <div
      className={classNames(styles.result, TONE_CLASSES[props.tone])}
      data-state={props["data-state"]}
      data-code={props["data-code"]}
      data-tx={props["data-tx"]}
      role={isAlert ? "alert" : "status"}
    >
      <p className={styles.resultText}>{props.children}</p>
    </div>
  );
}

// The amount as typed into the field: no grouping, no unit, no trailing zeros.
function plainCkb(shannons: bigint): string {
  const whole = (shannons / SHANNONS_PER_CKB).toString();
  const fraction = (shannons % SHANNONS_PER_CKB).toString().padStart(8, "0").replace(/0+$/, "");
  return fraction === "" ? whole : `${whole}.${fraction}`;
}

const ADDRESS_HEAD_CHARS = 8;
const ADDRESS_TAIL_CHARS = 6;

// Enough to recognise the address the user typed, short enough for one line.
function shortAddress(address: string): string {
  if (address.length <= ADDRESS_HEAD_CHARS + ADDRESS_TAIL_CHARS + 1) return address;
  return `${address.slice(0, ADDRESS_HEAD_CHARS)}…${address.slice(-ADDRESS_TAIL_CHARS)}`;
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
  services = pageServices(),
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

type FundState =
  | { readonly kind: "idle" | "opening" | "confirming" | "error" }
  | { readonly kind: "awaiting"; readonly session: FundingSession; readonly isBlocked: boolean }
  | { readonly kind: "outcome"; readonly outcome: FundOutcome };

const WHOLE_CKB_PATTERN = /^[1-9][0-9]{0,11}$/;

function waitMs(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new DOMException("the wait was aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

function FundSection({
  funding,
  delayMs,
}: {
  readonly funding: FundFromJoyIdDeps | undefined;
  readonly delayMs: number;
}): JSX.Element {
  const { t } = useI18n();
  const [state, setState] = useState<FundState>({ kind: "idle" });

  // "We can't confirm yet" is checked again, never opened or submitted a second time.
  useEffect(() => {
    if (funding === undefined || state.kind !== "outcome") return;
    const { outcome } = state;
    if (outcome.kind !== "unconfirmed") return;
    const controller = new AbortController();
    waitMs(delayMs, controller.signal)
      .then(() => resumeFunding(funding, outcome, controller.signal))
      .then((next) => {
        if (!controller.signal.aborted) setState({ kind: "outcome", outcome: next });
      })
      .catch(() => {
        // Ended by unmount, or a read that failed: the timeout message stays.
      });
    return () => {
      controller.abort();
    };
  }, [funding, state, delayMs]);

  if (funding === undefined) {
    return (
      <section className={styles.section} aria-labelledby="fund-title">
        <h2 className={styles.sectionTitle} id="fund-title">
          {t("fund.title")}
        </h2>
        <Result tone="refused" data-state="fund-unavailable" data-code="FUND_UNAVAILABLE">
          {t("fund.FUND_UNAVAILABLE")}
        </Result>
      </section>
    );
  }
  const deps = funding;

  function run(step: Promise<FundOutcome>, session?: FundingSession): void {
    step
      .then((outcome) => {
        const isBlocked = outcome.kind === "refused" && outcome.code === "JOYID_POPUP_BLOCKED";
        if (session !== undefined && isBlocked) setState({ kind: "awaiting", session, isBlocked });
        else if (outcome.kind === "connect-cancelled") setState({ kind: "idle" });
        else setState({ kind: "outcome", outcome });
      })
      .catch(() => {
        // Converted to a message: a throw is a definite refusal, or comes before any submit.
        setState({ kind: "error" });
      });
  }

  function start(form: HTMLFormElement): void {
    const amount = formField(form, "amount").trim();
    // The amount typed is what the user can spend; the channel's reserve is added on top.
    const fundingShannons = WHOLE_CKB_PATTERN.test(amount)
      ? BigInt(amount) * SHANNONS_PER_CKB + ONE_WAY_CHANNEL_RESERVE_SHANNONS
      : 0n;
    setState({ kind: "opening" });
    prepareFunding(deps, fundingShannons)
      .then((prepared) => {
        if (prepared.kind === "awaiting-signature") {
          prepared.session.watch((update) => {
            setState(
              update.stage === "confirming"
                ? { kind: "confirming" }
                : { kind: "outcome", outcome: update.outcome },
            );
          });
          setState({ kind: "awaiting", session: prepared.session, isBlocked: false });
        } else run(Promise.resolve(prepared));
      })
      .catch(() => {
        // Converted to a message: every throw comes before a funding transaction was signed.
        setState({ kind: "error" });
      });
  }

  const isBusy =
    state.kind === "opening" || state.kind === "awaiting" || state.kind === "confirming";
  const minimumSpend = (deps.reseller?.minFundingShannons ?? 0n) - ONE_WAY_CHANNEL_RESERVE_SHANNONS;
  const minimum = formatCkb(
    minimumSpend > SHANNONS_PER_CKB ? minimumSpend : SHANNONS_PER_CKB,
  ).replace(/ CKB$/, "");

  return (
    <section className={styles.section} aria-labelledby="fund-title">
      <h2 className={styles.sectionTitle} id="fund-title">
        {t("fund.title")}
      </h2>
      <p className={styles.note}>{t("fund.lead")}</p>
      <form
        className={styles.form}
        onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault();
          if (!isBusy) start(event.currentTarget);
        }}
      >
        <label className={styles.label} htmlFor="fund-amount">
          {t("fund.amount")}
        </label>
        <Input
          id="fund-amount"
          name="amount"
          inputMode="numeric"
          autoComplete="off"
          aria-describedby="fund-reserve-note"
          required
        />
        <p className={styles.note} id="fund-reserve-note">
          {t("fund.reserveNote")}
        </p>
        <Button type="primary" htmlType="submit" disabled={isBusy}>
          {t("fund.submit")}
        </Button>
      </form>
      {state.kind === "opening" && (
        <Result tone="pending" data-state="fund-opening">
          {t("fund.opening")}
        </Result>
      )}
      {state.kind === "awaiting" && (
        <>
          <Result tone="pending" data-state="fund-awaiting">
            {t("fund.waitingSignature")}
          </Result>
          {state.isBlocked && (
            <Result tone="refused" data-state="refused" data-code="JOYID_POPUP_BLOCKED">
              {t("fund.JOYID_POPUP_BLOCKED")}
            </Result>
          )}
          <Button
            type="primary"
            data-action="fund-sign"
            onClick={() => {
              run(state.session.sign(), state.session);
            }}
          >
            {t("fund.sign")}
          </Button>
          <Button
            data-action="fund-cancel"
            onClick={() => {
              run(state.session.cancel());
            }}
          >
            {t("fund.cancel")}
          </Button>
        </>
      )}
      {state.kind === "confirming" && (
        <Result tone="pending" data-state="fund-confirming">
          {t("fund.confirming")}
        </Result>
      )}
      {state.kind === "error" && (
        <Result tone="unknown" data-state="error">
          {t("wallet.error")}
        </Result>
      )}
      {state.kind === "outcome" && <FundResult outcome={state.outcome} minimum={minimum} />}
      {state.kind === "outcome" &&
        state.outcome.kind === "refused" &&
        state.outcome.code === "FUND_WALLET_CELLS_HELD" && <FreeCoins funding={deps} />}
    </section>
  );
}

function FundResult(props: {
  readonly outcome: FundOutcome;
  readonly minimum: string;
}): JSX.Element | null {
  const { t } = useI18n();
  const { outcome } = props;
  switch (outcome.kind) {
    case "connect-cancelled":
      return null;
    case "funded":
      return (
        <Result tone="paid" data-state="fund-ready">
          {t("fund.ready", {
            amount: formatCkb(outcome.channel.local_balance).replace(/ CKB$/, ""),
          })}
        </Result>
      );
    case "not-funded":
      return (
        <Result tone="refused" data-state="fund-not-funded">
          {t("fund.notFunded")}
        </Result>
      );
    case "unconfirmed":
      return (
        <Result tone="unknown" data-state="fund-timeout">
          {t("fund.timeout")}
        </Result>
      );
    case "refused":
      return (
        <Result tone="refused" data-state="refused" data-code={outcome.code}>
          {t(`fund.${outcome.code}`, { amount: props.minimum })}
        </Result>
      );
  }
}

type FreeState =
  | { readonly kind: "idle" | "preparing" | "sending" | "error" }
  | { readonly kind: "awaiting"; readonly sign: () => Promise<FreeOutcome> }
  | { readonly kind: "outcome"; readonly outcome: FreeOutcome };

const sleepMs = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function FreeCoins({ funding }: { readonly funding: FundFromJoyIdDeps }): JSX.Element | null {
  const { t } = useI18n();
  const [state, setState] = useState<FreeState>({ kind: "idle" });
  const deps = freeCoinsDepsOf(funding, sleepMs);
  if (deps === undefined) return null;

  const show = (step: Promise<FreeOutcome>): void => {
    step
      .then((outcome) => {
        setState({ kind: "outcome", outcome });
      })
      .catch(() => {
        // Converted to a message: a throw comes before the send, or the send was refused.
        setState({ kind: "error" });
      });
  };
  const isBusy = state.kind === "preparing" || state.kind === "sending";

  return (
    <div className={styles.form} data-state="free-coins">
      {state.kind === "awaiting" ? (
        <Button
          type="primary"
          data-action="free-sign"
          onClick={() => {
            setState({ kind: "sending" });
            show(state.sign());
          }}
        >
          {t("free.sign")}
        </Button>
      ) : (
        <Button
          type="primary"
          data-action="free-coins"
          disabled={isBusy}
          onClick={() => {
            setState({ kind: "preparing" });
            prepareFreeCoins(deps)
              .then((prepared) => {
                if (prepared.kind === "awaiting-signature") {
                  setState({ kind: "awaiting", sign: prepared.sign });
                } else setState({ kind: "outcome", outcome: prepared });
              })
              .catch(() => {
                // Converted to a message: nothing was signed or sent.
                setState({ kind: "error" });
              });
          }}
        >
          {t("free.start")}
        </Button>
      )}
      <p className={styles.note}>{t("free.note")}</p>
      {state.kind === "sending" && (
        <Result tone="pending" data-state="free-sending">
          {t("free.sending")}
        </Result>
      )}
      {state.kind === "error" && (
        <Result tone="unknown" data-state="error">
          {t("wallet.error")}
        </Result>
      )}
      {state.kind === "outcome" && <FreeResult outcome={state.outcome} />}
    </div>
  );
}

function FreeResult({ outcome }: { readonly outcome: FreeOutcome }): JSX.Element | null {
  const { t } = useI18n();
  switch (outcome.kind) {
    case "connect-cancelled":
      return null;
    case "freed":
      return (
        <Result tone="paid" data-state="free-done">
          {t("free.done")}
        </Result>
      );
    case "sent":
      return (
        <Result tone="unknown" data-state="free-sent">
          {t("free.sent")}
        </Result>
      );
    case "not-sent":
      return (
        <Result tone="refused" data-state="free-not-sent">
          {t("free.notSent")}
        </Result>
      );
    case "refused":
      return (
        <Result tone="refused" data-state="refused" data-code={outcome.code}>
          {t(`free.${outcome.code}`)}
        </Result>
      );
  }
}

type BackupFormState =
  | { readonly kind: "idle" | "saving" | "saved" | "error" }
  | { readonly kind: "refused"; readonly code: BackupPasswordRefusalCode };

function BackupSection({ services }: { readonly services: WalletServices }): JSX.Element {
  const { t } = useI18n();
  const [state, setState] = useState<BackupFormState>({ kind: "idle" });

  async function save(form: HTMLFormElement): Promise<void> {
    const password = formField(form, "password");
    const passwordAgain = formField(form, "passwordAgain");
    setState({ kind: "saving" });
    try {
      const stored = await services.store.load();
      if (stored === undefined) {
        setState({ kind: "error" });
        return;
      }
      const made = await createBackupFile({ keys: stored.keys, password, passwordAgain });
      if ("refuse" in made) {
        setState({ kind: "refused", code: made.refuse });
        return;
      }
      services.saveFile(made.ok, backupFileName(services.nowMs()));
      await services.store.saveBackupMark({ databasePrefix: stored.databasePrefix });
      form.reset();
      setState({ kind: "saved" });
    } catch {
      // Converted to a message: nothing was sent, and the backup can be made again.
      setState({ kind: "error" });
    }
  }

  return (
    <section className={styles.section} aria-labelledby="backup-title">
      <h2 className={styles.sectionTitle} id="backup-title">
        {t("backup.title")}
      </h2>
      <p className={styles.note}>{t("backup.lead")}</p>
      <form
        className={styles.form}
        onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault();
          void save(event.currentTarget);
        }}
      >
        <label className={styles.label} htmlFor="backup-password">
          {t("backup.password")}
        </label>
        <PasswordInput
          id="backup-password"
          name="password"
          autoComplete="new-password"
          aria-describedby="backup-password-note"
        />
        <label className={styles.label} htmlFor="backup-password-again">
          {t("backup.passwordAgain")}
        </label>
        <PasswordInput
          id="backup-password-again"
          name="passwordAgain"
          autoComplete="new-password"
        />
        <p className={styles.note} id="backup-password-note">
          {t("backup.passwordNote")}
        </p>
        <Button
          type="primary"
          htmlType="submit"
          disabled={state.kind === "saving"}
          aria-busy={state.kind === "saving"}
        >
          {t("backup.save")}
        </Button>
      </form>
      {state.kind === "saving" && (
        <Result tone="pending" data-state="saving">
          {t("backup.saving")}
        </Result>
      )}
      {state.kind === "saved" && (
        <Result tone="paid" data-state="saved">
          {t("backup.saved")}
        </Result>
      )}
      {state.kind === "refused" && (
        <Result tone="refused" data-state="refused" data-code={state.code}>
          {t(`backup.${state.code}`, { min: String(BACKUP_PASSWORD_MIN_LENGTH) })}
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

type WithdrawState =
  | { readonly kind: "idle" | "closing" | "error" }
  | {
      readonly kind: "refused";
      readonly code: WithdrawRefusalCode | AddressRefusalCode | "AMOUNT_INVALID";
    }
  | { readonly kind: "result"; readonly result: WithdrawalResult; readonly address: string };

type SweepState =
  | { readonly kind: "idle" | "sending" | "error" }
  | { readonly kind: "refused"; readonly code: SweepRefusalCode | AddressRefusalCode }
  | { readonly kind: "outcome"; readonly outcome: SweepOutcome };

// Read again after each withdrawal or sweep result.
function useOnChainShannons(
  services: WalletServices,
  withdraw: WithdrawState,
  sweep: SweepState,
): bigint | undefined {
  const [shannons, setShannons] = useState<bigint>();
  useEffect(() => {
    let isCurrent = true;
    const read = async (): Promise<void> => {
      try {
        const stored = await services.store.load();
        if (stored === undefined) return;
        const shannonsRead = await services.sweepPort(stored.keys.ckbKey).onChainShannons();
        if (isCurrent) setShannons(shannonsRead);
      } catch {
        // Left unknown: the amount is shown only once it could be read.
      }
    };
    void read();
    return () => {
      isCurrent = false;
    };
  }, [services, withdraw, sweep]);
  return shannons;
}

function WithdrawSection(props: {
  readonly services: WalletServices;
  readonly status: NodeStatus;
}): JSX.Element {
  const { services, status } = props;
  const { t } = useI18n();
  const setup = services.setup ?? getPageRedeemSetup();
  const setupState = useRedeemSetupState(setup);
  const formRef = useRef<HTMLFormElement>(null);
  // The amount field stays uncontrolled; Max fills it by mounting it again with the balance.
  const [amountFill, setAmountFill] = useState({ key: 0, value: "" });
  const [withdraw, setWithdraw] = useState<WithdrawState>({ kind: "idle" });
  const [sweep, setSweep] = useState<SweepState>({ kind: "idle" });
  // Asked before a channel is closed: a close cannot be undone. Without an amount it takes the
  // whole balance; with one, the channel opens again with the rest.
  const [toConfirm, setToConfirm] = useState<{
    readonly script: Script;
    readonly address: string;
    readonly partShannons?: bigint;
  }>();
  const inChannelShannons =
    "phase" in status && status.phase !== "starting" && status.channels.length > 0
      ? channelFunds(status.channels).inChannelShannons
      : undefined;
  const onChainShannons = useOnChainShannons(services, withdraw, sweep);

  // A timeout is polled again, never closed or sent a second time.
  useEffect(() => {
    if (withdraw.kind !== "result" || withdraw.result.outcome !== "timeout") return;
    const ops = services.channelOps();
    if (ops === undefined) return;
    const controller = new AbortController();
    const { channelId } = withdraw.result;
    const delayMs = services.intervals.resumeDelayMs;
    resumeWithdrawal({ ops, channelId, delayMs, signal: controller.signal })
      .then((result) => {
        setWithdraw({ ...withdraw, result });
      })
      .catch(() => {
        // Ended by unmount, or a read that failed: the timeout message stays.
      });
    return () => {
      controller.abort();
    };
  }, [services, withdraw]);

  useEffect(() => {
    if (sweep.kind !== "outcome" || sweep.outcome.outcome !== "timeout") return;
    const controller = new AbortController();
    void (async () => {
      try {
        const stored = await services.store.load();
        if (stored === undefined) return;
        const outcome = await waitForSweep({
          port: services.sweepPort(stored.keys.ckbKey),
          txHash: sweep.outcome.txHash,
          intervals: services.intervals.sweep,
          signal: controller.signal,
        });
        setSweep({ kind: "outcome", outcome });
      } catch {
        // Ended by unmount, or a read that failed: the timeout message stays.
      }
    })();
    return () => {
      controller.abort();
    };
  }, [services, sweep]);

  async function readAddress(): Promise<
    { readonly ok: Script; readonly address: string } | { readonly refuse: AddressRefusalCode }
  > {
    const address = formRef.current === null ? "" : formField(formRef.current, "address").trim();
    const parsed = await parseWithdrawAddress(address, services.ckbClient());
    return "ok" in parsed ? { ok: parsed.ok, address } : parsed;
  }

  const isPolling =
    (withdraw.kind === "result" && withdraw.result.outcome === "timeout") ||
    (sweep.kind === "outcome" && sweep.outcome.outcome === "timeout");
  // A partial withdrawal, a merge or a redemption moves the key's money: nothing else may now.
  const isSetupRunning = setupState.kind === "working" || setupState.kind === "unknown";
  const isBusy =
    withdraw.kind === "closing" || sweep.kind === "sending" || isPolling || isSetupRunning;
  // Read by the confirm dialog's handler, which can outlive the render it was made in.
  const isBusyRef = useRef(isBusy);
  useEffect(() => {
    isBusyRef.current = isBusy;
  }, [isBusy]);
  const canSweep = onChainShannons !== undefined && onChainShannons > 0n;

  // The address and the amount are checked first; the channel is closed only once the user
  // confirms. No amount, or all of it, is a withdrawal of everything.
  async function askWithdraw(): Promise<void> {
    if (isBusy) return;
    const amountText = formRef.current === null ? "" : formField(formRef.current, "amount").trim();
    const partShannons = amountText === "" ? undefined : parseCkb(amountText);
    if (amountText !== "" && (partShannons === undefined || partShannons === 0n)) {
      setWithdraw({ kind: "refused", code: "AMOUNT_INVALID" });
      return;
    }
    const parsed = await readAddress();
    if ("refuse" in parsed) {
      setWithdraw({ kind: "refused", code: parsed.refuse });
      return;
    }
    setWithdraw({ kind: "idle" });
    const isPart =
      partShannons !== undefined &&
      (inChannelShannons === undefined || partShannons < inChannelShannons);
    setToConfirm({
      script: parsed.ok,
      address: parsed.address,
      ...(isPart ? { partShannons } : {}),
    });
  }

  async function startWithdraw(confirmed: {
    readonly script: Script;
    readonly address: string;
  }): Promise<void> {
    if (isBusyRef.current) return;
    isBusyRef.current = true;
    setWithdraw({ kind: "closing" });
    try {
      const parsed = { ok: confirmed.script, address: confirmed.address };
      const ops = services.channelOps();
      if (ops === undefined) {
        setWithdraw({ kind: "refused", code: "WITHDRAW_NO_CHANNEL" });
        return;
      }
      const result = await withdrawChannel({
        ops,
        snapshot: snapshotOf(status),
        closeScript: parsed.ok,
      });
      setWithdraw(
        "refuse" in result
          ? { kind: "refused", code: result.refuse }
          : { kind: "result", result, address: parsed.address },
      );
    } catch {
      // Converted to a message: a close that was asked for is polled, never thrown, so a throw
      // means nothing was closed.
      setWithdraw({ kind: "error" });
    }
  }

  async function startSweep(): Promise<void> {
    if (isBusy) return;
    setSweep({ kind: "sending" });
    try {
      const parsed = await readAddress();
      if ("refuse" in parsed) {
        setSweep({ kind: "refused", code: parsed.refuse });
        return;
      }
      const stored = await services.store.load();
      if (stored === undefined) {
        setSweep({ kind: "refused", code: "SWEEP_NOTHING_TO_SEND" });
        return;
      }
      const ops = services.channelOps();
      const result = await sweepOnChain({
        port: services.sweepPort(stored.keys.ckbKey),
        to: parsed.ok,
        channels: ops && (await ops.listChannels({ include_closed: true })),
        loadSetup: () => services.store.loadSetup(),
        intervals: services.intervals.sweep,
      });
      setSweep(
        "refuse" in result
          ? { kind: "refused", code: result.refuse }
          : { kind: "outcome", outcome: result },
      );
    } catch {
      // Converted to a message: every throw comes before the transaction was sent.
      setSweep({ kind: "error" });
    }
  }

  return (
    <section className={styles.section} aria-labelledby="withdraw-title">
      <h2 className={styles.sectionTitle} id="withdraw-title">
        {t("withdraw.title")}
      </h2>
      <p className={styles.note}>{t("withdraw.lead")}</p>
      {inChannelShannons === undefined ? null : (
        <p className={styles.note} data-withdraw-amount="">
          {t("withdraw.amount", { amount: formatCkb(inChannelShannons) })}
        </p>
      )}
      <form
        ref={formRef}
        className={styles.form}
        onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault();
          void askWithdraw();
        }}
      >
        <label className={styles.label} htmlFor="withdraw-address">
          {t("withdraw.address")}
        </label>
        <Input
          id="withdraw-address"
          name="address"
          placeholder={t("withdraw.addressPlaceholder")}
          autoComplete="off"
          spellCheck={false}
          translate="no"
          required
        />
        <label className={styles.label} htmlFor="withdraw-amount">
          {t("withdraw.amountLabel")}
        </label>
        <div className={styles.amountRow}>
          <Input
            key={amountFill.key}
            id="withdraw-amount"
            name="amount"
            inputMode="decimal"
            defaultValue={amountFill.value}
            placeholder={t("withdraw.amountPlaceholder")}
            autoComplete="off"
            suffix={t("withdraw.amountUnit")}
          />
          <Button
            data-action="withdraw-max"
            disabled={inChannelShannons === undefined || isBusy}
            onClick={() => {
              if (inChannelShannons === undefined) return;
              setAmountFill({ key: amountFill.key + 1, value: plainCkb(inChannelShannons) });
            }}
          >
            {t("withdraw.max")}
          </Button>
        </div>
        <p className={styles.note}>{t("withdraw.amountHint")}</p>
        <Button type="primary" htmlType="submit" disabled={isBusy}>
          {t("withdraw.submit")}
        </Button>
        {canSweep && (
          <>
            <p className={styles.note} data-on-chain-shannons={String(onChainShannons)}>
              {t("sweep.lead", { amount: formatCkb(onChainShannons).replace(/ CKB$/, "") })}
            </p>
            <Button
              disabled={isBusy}
              onClick={() => {
                void startSweep();
              }}
            >
              {t("sweep.submit")}
            </Button>
          </>
        )}
      </form>
      <WithdrawResult state={withdraw} />
      <PartResult state={setupState} setup={setup} />
      <SweepResult state={sweep} />
      <Modal
        open={toConfirm !== undefined}
        title={
          toConfirm?.partShannons === undefined
            ? t("withdraw.confirmTitle")
            : t("withdraw.partConfirmTitle", { amount: formatCkb(toConfirm.partShannons) })
        }
        okText={
          toConfirm?.partShannons === undefined
            ? t("withdraw.confirmYes")
            : t("withdraw.partConfirmYes", { amount: formatCkb(toConfirm.partShannons) })
        }
        cancelText={t("withdraw.confirmNo")}
        okButtonProps={WITHDRAW_CONFIRM_BUTTON}
        centered
        destroyOnHidden
        onOk={() => {
          const confirmed = toConfirm;
          setToConfirm(undefined);
          if (confirmed === undefined || isBusyRef.current) return;
          const { partShannons, script, address } = confirmed;
          if (partShannons === undefined) {
            void startWithdraw(confirmed);
            return;
          }
          setWithdraw({ kind: "idle" });
          void setup.withdrawPart({ amountShannons: partShannons, to: script, address });
        }}
        onCancel={() => {
          setToConfirm(undefined);
        }}
      >
        <Typography.Paragraph>
          {toConfirm?.partShannons === undefined
            ? t("withdraw.confirmBody", {
                amount: inChannelShannons === undefined ? "" : formatCkb(inChannelShannons),
              })
            : t("withdraw.partConfirmBody", {
                amount: formatCkb(toConfirm.partShannons),
                left:
                  inChannelShannons === undefined
                    ? ""
                    : formatCkb(inChannelShannons - toConfirm.partShannons),
              })}
        </Typography.Paragraph>
        <Typography.Paragraph className={classNames(styles.address)} copyable>
          {toConfirm?.address ?? ""}
        </Typography.Paragraph>
      </Modal>
    </section>
  );
}

const WITHDRAW_CONFIRM_BUTTON = { danger: true, "data-action": "confirm-withdraw" } as const;

const WITHDRAW_TONES: Readonly<Record<WithdrawalResult["outcome"], Tone>> = {
  reached: "paid",
  failed: "refused",
  timeout: "unknown",
};

// Where a withdrawal of part of the channel stands; nothing while no such withdrawal is shown.
function PartResult(props: {
  readonly state: SetupState;
  readonly setup: RedeemSetup;
}): JSX.Element | null {
  const { state, setup } = props;
  const { t } = useI18n();
  const view = withdrawalOf(state);
  if (view === undefined) return null;
  const { amountShannons, address, phase, sendTxHash } = view;
  const amount = formatCkb(amountShannons);
  switch (state.kind) {
    case "idle":
    case "loading":
      return null;
    case "working":
      return (
        <Result tone="pending" data-state={`part-${phase}`}>
          {t(`withdraw.part.${phase}`, { amount })}
        </Result>
      );
    case "unknown":
      return (
        <Result tone="unknown" data-state="part-unknown">
          {t("withdraw.part.unknown")}
        </Result>
      );
    case "refused":
      return (
        <Result tone="refused" data-state="part-refused" data-code={state.code}>
          {t(`redeem.${state.code}`)}
          {state.next === "retry" && (
            <Button
              data-action="retry-part"
              onClick={() => {
                void setup.retry();
              }}
            >
              {t("withdraw.part.retry")}
            </Button>
          )}
        </Result>
      );
    case "ready":
      return (
        <Result
          tone="paid"
          data-state="part-done"
          {...(sendTxHash === undefined ? {} : { "data-tx": sendTxHash })}
        >
          {t("withdraw.part.done", { amount, address: shortAddress(address) })}
        </Result>
      );
  }
}

function WithdrawResult({ state }: { readonly state: WithdrawState }): JSX.Element | null {
  const { t } = useI18n();
  switch (state.kind) {
    case "idle":
      return null;
    case "closing":
      return (
        <Result tone="pending" data-state="closing">
          {t("withdraw.closing")}
        </Result>
      );
    case "error":
      return (
        <Result tone="unknown" data-state="error">
          {t("wallet.error")}
        </Result>
      );
    case "refused":
      return (
        <Result tone="refused" data-state="refused" data-code={state.code}>
          {t(`withdraw.${state.code}`)}
        </Result>
      );
    case "result": {
      const { result } = state;
      return (
        <Result
          tone={WITHDRAW_TONES[result.outcome]}
          data-state={`withdraw-${result.outcome}`}
          {...(result.outcome === "reached" ? { "data-tx": result.closingTxHash } : {})}
        >
          {result.outcome === "reached"
            ? t("withdraw.reached", { address: shortAddress(state.address) })
            : t(`withdraw.${result.outcome}`)}
        </Result>
      );
    }
  }
}

const SWEEP_TONES: Readonly<Record<SweepOutcome["outcome"], Tone>> = {
  reached: "paid",
  failed: "refused",
  timeout: "unknown",
};

function SweepResult({ state }: { readonly state: SweepState }): JSX.Element | null {
  const { t } = useI18n();
  switch (state.kind) {
    case "idle":
    case "sending":
      return null;
    case "error":
      return (
        <Result tone="unknown" data-state="error">
          {t("wallet.error")}
        </Result>
      );
    case "refused": {
      const key: MessageKey = state.code.startsWith("SWEEP_")
        ? `sweep.${state.code as SweepRefusalCode}`
        : `withdraw.${state.code as AddressRefusalCode}`;
      return (
        <Result tone="refused" data-state="refused" data-code={state.code}>
          {t(key)}
        </Result>
      );
    }
    case "outcome": {
      const { outcome, txHash } = state.outcome;
      return (
        <Result tone={SWEEP_TONES[outcome]} data-state={`sweep-${outcome}`}>
          {t(`sweep.${outcome}`, { txHash })}
        </Result>
      );
    }
  }
}

type RestoreState =
  | { readonly kind: "idle" | "restoring" | "error" }
  | { readonly kind: "result"; readonly result: RestoreFromFileResult };

function restoreMessage(result: RestoreFromFileResult): MessageKey {
  if ("ok" in result) return "restore.done";
  return result.refuse === "NODE_IN_OTHER_TAB" ? "node.otherTab" : `restore.${result.refuse}`;
}

function RestoreSection({ services }: { readonly services: WalletServices }): JSX.Element {
  const { t } = useI18n();
  const [state, setState] = useState<RestoreState>({ kind: "idle" });
  const [fileName, setFileName] = useState<string | undefined>(undefined);

  async function restore(form: HTMLFormElement): Promise<void> {
    const file = new FormData(form).get("backupFile");
    const password = formField(form, "password");
    if (!(file instanceof File)) return;
    setState({ kind: "restoring" });
    try {
      const result = await restoreFromBackupFile({
        bytes: new Uint8Array(await file.arrayBuffer()),
        password,
        store: services.store,
        stopNode: () => services.runtime.stop(),
        lockStore: services.lockStore,
        newDatabasePrefix: services.newDatabasePrefix,
        readOnChainShannons: (keys) => services.sweepPort(keys.ckbKey).onChainShannons(),
      });
      form.reset();
      setFileName(undefined);
      setState({ kind: "result", result });
      if ("ok" in result) services.reload();
    } catch {
      // Converted to a message: nothing was replaced unless the one write committed.
      setState({ kind: "error" });
    }
  }

  return (
    <section className={styles.section} aria-labelledby="restore-title">
      <h2 className={styles.sectionTitle} id="restore-title">
        {t("restore.title")}
      </h2>
      <p className={styles.note}>{t("restore.channelNote")}</p>
      <form
        className={styles.form}
        onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault();
          void restore(event.currentTarget);
        }}
      >
        <label className={styles.label} htmlFor="restore-file">
          {t("restore.file")}
        </label>
        <input
          className={styles.fileInput}
          id="restore-file"
          name="backupFile"
          type="file"
          accept={BACKUP_FILE_ACCEPT}
          required
          onChange={(event) => {
            setFileName(event.currentTarget.files?.[0]?.name);
          }}
        />
        <label className={styles.file} htmlFor="restore-file" aria-hidden="true">
          <Icon name="upload" size={20} />
          <span>{fileName ?? t("restore.chooseFile")}</span>
        </label>
        <label className={styles.label} htmlFor="restore-password">
          {t("backup.password")}
        </label>
        <PasswordInput id="restore-password" name="password" autoComplete="current-password" />
        <Button
          type="primary"
          htmlType="submit"
          disabled={state.kind === "restoring"}
          aria-busy={state.kind === "restoring"}
        >
          {t("restore.submit")}
        </Button>
      </form>
      {state.kind === "result" && (
        <Result
          tone={"ok" in state.result ? "paid" : "refused"}
          data-state="restore"
          data-code={"ok" in state.result ? state.result.ok : state.result.refuse}
        >
          {t(restoreMessage(state.result), { brand: BRAND_NAME })}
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

type ClearState =
  | { readonly kind: "idle" | "removing" | "error" }
  | { readonly kind: "refused"; readonly result: Extract<RemoveNodeResult, { refuse: string }> };

function ClearSection(props: {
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
