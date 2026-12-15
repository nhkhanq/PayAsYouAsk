// One redemption per page, kept outside React so leaving the screen never stops it.
import type { ccc } from "@ckb-ccc/core";
import { useSyncExternalStore } from "react";
import { getNodeRuntime, getPageNodeStore } from "#src/shared/node/node-runtime.ts";
import {
  createRedeemSetup,
  type RedeemSetup,
  type RedeemSetupPorts,
  type SetupIntervals,
} from "#src/features/redeem/redeem-setup.ts";
import type { SetupState } from "#src/features/redeem/setup-state.ts";
import { configuredResellerNode, configuredResellerUrl } from "#src/shared/api/reseller-node.ts";
import { redeemVoucher, type FetchFn } from "#src/shared/api/reseller-client.ts";
import { openPageCkbClient } from "#src/shared/api/ckb-client.ts";
import {
  broadcastSigned,
  onChainAddress,
  onChainLockScript,
  readOnChainShannons,
  signSendFromKey,
} from "#src/features/wallet/sweep.ts";

// Transfer: one CKB confirmation, about a minute. Channel: measured 87 s to ChannelReady.
const PAGE_INTERVALS: SetupIntervals = {
  pollIntervalMs: 3000,
  transferTimeoutMs: 180_000,
  fundsTimeoutMs: 60_000,
  channelTimeoutMs: 300_000,
  resumeDelayMs: 3000,
  openSettleMs: 600_000,
  transferSettleMs: 600_000,
};

export class RedeemSetupError extends Error {
  override readonly name = "RedeemSetupError";
  readonly code = "SETUP_NODE_NOT_RUNNING";
}

const browserFetch: FetchFn = (input, init) => fetch(input, init);

let pageSetup: RedeemSetup | undefined;
let pageCkbClient: ccc.Client | undefined;

function createPagePorts(): RedeemSetupPorts {
  const runtime = getNodeRuntime();
  const ckbClient = (): ccc.Client => {
    pageCkbClient ??= openPageCkbClient(window.location.origin).value;
    return pageCkbClient;
  };
  return {
    reseller: () => {
      const url = configuredResellerUrl();
      if (url === undefined) return { refuse: "RESELLER_NOT_CONFIGURED" };
      const node = configuredResellerNode();
      if ("refuse" in node) return node;
      return {
        ok: { node: node.ok, redeem: (input) => redeemVoucher(browserFetch, url, input) },
      };
    },
    node: runtime,
    channelOps: () => runtime.lifecycle()?.channelOps(),
    rememberChannel: (channel) => {
      const lifecycle = runtime.lifecycle();
      if (lifecycle === undefined) {
        return Promise.reject(new RedeemSetupError("the node is not running"));
      }
      return lifecycle.rememberChannel(channel);
    },
    store: getPageNodeStore(),
    chain: {
      address: (ckbKey) => onChainAddress(ckbClient(), ckbKey),
      onChainShannons: (ckbKey) => readOnChainShannons(ckbClient(), ckbKey),
      readTxStatus: async (txHash) => (await ckbClient().getTransaction(txHash))?.status,
      lockScript: (ckbKey) => onChainLockScript(ckbClient(), ckbKey),
      signSend: (ckbKey, to, amountShannons) =>
        signSendFromKey(ckbClient(), ckbKey, to, amountShannons),
      broadcast: (signedTx) => broadcastSigned(ckbClient(), signedTx),
    },
    intervals: PAGE_INTERVALS,
    nowMs: Date.now,
  };
}

export function getPageRedeemSetup(): RedeemSetup {
  pageSetup ??= createRedeemSetup(createPagePorts());
  return pageSetup;
}

export function useRedeemSetupState(setup: RedeemSetup): SetupState {
  return useSyncExternalStore(setup.subscribe, setup.getState, setup.getState);
}
