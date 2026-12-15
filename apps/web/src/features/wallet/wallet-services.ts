import type { ccc } from "@ckb-ccc/core";
import { SHANNONS_PER_CKB } from "@payasyouask/core";
import type { NodeLockResult, UserChannelOps } from "@payasyouask/fiber";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import type { PageNodeStore } from "#src/shared/node/indexed-db-node-store.ts";
import {
  getNodeRuntime,
  getPageNodeStore,
  lockPageNodeStore,
  newPageDatabasePrefix,
  type NodeRuntime,
} from "#src/shared/node/node-runtime.ts";
import { getPageSpendingStore, type SpendingStore } from "#src/shared/payments/spending-store.ts";
import { getPageChatSession } from "#src/features/chat/use-chat-session.ts";
import type { RedeemSetup } from "#src/features/redeem/redeem-setup.ts";
import { pageResellerNode } from "#src/features/wallet/funding-reseller.ts";
import {
  createCccFundingChain,
  type FundFromJoyIdDeps,
} from "#src/features/wallet/fund-from-joyid.ts";
import {
  connectJoyId,
  isInstalledApp,
  JOYID_TESTNET_APP_URL,
  openSigningPopup,
  signUrl,
} from "#src/features/wallet/joyid-popup.ts";
import { openPageCkbClient } from "#src/shared/api/ckb-client.ts";
import type { DatabaseFactory } from "#src/features/wallet/clear-data.ts";
import { BACKUP_FILE_TYPE } from "#src/features/wallet/key-backup-file.ts";
import {
  createCccSweepPort,
  type SweepIntervals,
  type SweepPort,
} from "#src/features/wallet/sweep.ts";
import { PAGE_SYNC_CONTROLS } from "#src/features/sync/page-sync.ts";
import type { SyncControls } from "#src/features/sync/sync-controls.ts";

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
export function getPageWalletServices(): WalletServices {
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

// The amount as typed into the field: no grouping, no unit, no trailing zeros.
export function plainCkb(shannons: bigint): string {
  const whole = (shannons / SHANNONS_PER_CKB).toString();
  const fraction = (shannons % SHANNONS_PER_CKB).toString().padStart(8, "0").replace(/0+$/, "");
  return fraction === "" ? whole : `${whole}.${fraction}`;
}
