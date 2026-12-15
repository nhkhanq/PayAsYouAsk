// One chat session per page, kept outside React so leaving the screen never stops a payment.
import type { NodeLifecycle, PinnedRoute } from "@payasyouask/fiber";
import { useSyncExternalStore } from "react";
import {
  createChatSession,
  type ChatIntervals,
  type ChatSession,
  type ChatSessionPorts,
  type ChatState,
} from "#src/features/chat/chat-session.ts";
import { channelBalanceShannons } from "#src/shared/payments/payment.ts";
import { getPageChatHistory, keepChatsIn } from "#src/features/chat/chat-history.ts";
import { fetchQuotes, requestChat } from "#src/shared/api/service-client.ts";
import { configuredServicePubkey, SERVICE_PROXY_PATH } from "#src/shared/api/service-config.ts";
import { getPageSpendingStore } from "#src/shared/payments/spending-store.ts";
import { fetchServiceChannel } from "#src/shared/api/service-channel.ts";
import { getNodeRuntime, getPageNodeStore } from "#src/shared/node/node-runtime.ts";
import { configuredResellerNode } from "#src/shared/api/reseller-node.ts";
import type { FetchFn } from "#src/shared/api/reseller-client.ts";
import { getPageWorkspaces } from "#src/features/workspaces/page-workspaces.ts";

const PAGE_INTERVALS: ChatIntervals = {
  balancePollMs: 1000,
  balanceTimeoutMs: 10_000,
  answerRetryMs: 3000,
  answerAttempts: 3,
  quoteRefreshMinMs: 5000,
  resumeWaitMs: 10_000,
};

const browserFetch: FetchFn = (input, init) => fetch(input, init);

let pageSession: ChatSession | undefined;

// The hash is taken from the node's own tracking, so it is saved before the payment settles.
// A hash already tracked before this call is another payment's, never this invoice's.
function payTracked(lifecycle: NodeLifecycle): ChatSessionPorts["pay"] {
  return async (input, onPaymentHash) => {
    const trackedHash = (): string | undefined => {
      const snapshot = lifecycle.getSnapshot();
      return "phase" in snapshot ? snapshot.payment?.paymentHash : undefined;
    };
    const before = trackedHash();
    const unsubscribe = lifecycle.subscribe(() => {
      const hash = trackedHash();
      if (hash !== undefined && hash !== before) onPaymentHash(hash);
    });
    try {
      return await lifecycle.pay(input);
    } finally {
      unsubscribe();
    }
  };
}

// Read again after a minute: the service moves chat to the channel with the most to forward.
const CHAT_ROUTE_MAX_AGE_MS = 60_000;

function createPagePorts(): ChatSessionPorts {
  const runtime = getNodeRuntime();
  const store = getPageNodeStore();
  const reseller = configuredResellerNode();
  const servicePubkey = configuredServicePubkey();
  let cachedRoute: { readonly route: PinnedRoute | undefined; readonly atMs: number } | undefined;
  // Pinned to the service's chat channel: left to itself, the payer's node may pick a channel
  // the reseller has little left to forward on, and the payment fails.
  const chatRoute = async (): Promise<PinnedRoute | undefined> => {
    if ("refuse" in reseller || servicePubkey === undefined) return undefined;
    if (cachedRoute !== undefined && Date.now() - cachedRoute.atMs < CHAT_ROUTE_MAX_AGE_MS) {
      return cachedRoute.route;
    }
    const outpoint = await fetchServiceChannel(
      browserFetch,
      SERVICE_PROXY_PATH,
      reseller.ok.pubkey,
      "chatChannelOutpoint",
    );
    const route =
      outpoint === undefined
        ? undefined
        : {
            hops: [
              { pubkey: reseller.ok.pubkey },
              { pubkey: servicePubkey, channel_outpoint: outpoint },
            ],
          };
    cachedRoute = { route, atMs: Date.now() };
    return route;
  };
  return {
    servicePubkey,
    fetchQuotes: () => fetchQuotes(browserFetch, SERVICE_PROXY_PATH),
    requestChat: (request) => requestChat(browserFetch, SERVICE_PROXY_PATH, request),
    pay: async (input, onPaymentHash) => {
      const lifecycle = runtime.lifecycle();
      if (lifecycle === undefined) return { wait: "NODE_NOT_READY" };
      const route = await chatRoute();
      return payTracked(lifecycle)(
        route === undefined ? input : { ...input, route },
        onPaymentHash,
      );
    },
    waitForPayment: (paymentHash, options) => {
      const ops = runtime.lifecycle()?.channelOps();
      if (ops === undefined) return Promise.resolve({ wait: "NODE_NOT_READY" });
      return ops.waitForPayment(paymentHash, options);
    },
    readBalanceShannons: async () => {
      const ops = runtime.lifecycle()?.channelOps();
      if (ops === undefined || "refuse" in reseller) return undefined;
      return channelBalanceShannons(await ops.listChannels({ pubkey: reseller.ok.pubkey }));
    },
    store: {
      load: () => store.loadPendingChat(),
      save: (record) => store.savePendingChat(record),
      clear: () => store.clearPendingChat(),
    },
    spending: getPageSpendingStore(),
    nowMs: Date.now,
    newMessageId: () => crypto.randomUUID(),
    sleep: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
    scheduleQuoteRefresh: (run, delayMs) => {
      const timer = setTimeout(run, delayMs);
      return () => {
        clearTimeout(timer);
      };
    },
    intervals: PAGE_INTERVALS,
    workspace: () => getPageWorkspaces().opened(),
  };
}

// Started once the node is ready: the balance and a saved payment are read from the node.
export function startWhenNodeReady(session: { readonly start: () => Promise<void> }): void {
  const runtime = getNodeRuntime();
  const tryStart = (): boolean => {
    const status = runtime.getStatus();
    if (!("phase" in status) || status.phase !== "ready") return false;
    void session.start();
    return true;
  };
  if (tryStart()) return;
  const unsubscribe = runtime.subscribe(() => {
    if (tryStart()) unsubscribe();
  });
}

let pagePorts: ChatSessionPorts | undefined;

/** The page's payment ports: the node, the service and the spending store the chat pays through. */
export function getPagePayPorts(): ChatSessionPorts {
  pagePorts ??= createPagePorts();
  return pagePorts;
}

export function getPageChatSession(): ChatSession {
  if (pageSession === undefined) {
    pageSession = createChatSession(getPagePayPorts());
    keepChatsIn(getPageChatHistory(), pageSession);
    startWhenNodeReady(pageSession);
  }
  return pageSession;
}

export function useChatSessionState(session: ChatSession): ChatState {
  return useSyncExternalStore(session.subscribe, session.getState, session.getState);
}

const NO_SESSION_SUBSCRIBE = (): (() => void) => () => undefined;

/** Whether a message is not settled yet; false when there is no session to ask. */
export function useHasPending(session: ChatSession | undefined): boolean {
  const read = (): boolean => session?.getState().hasPending ?? false;
  return useSyncExternalStore(session?.subscribe ?? NO_SESSION_SUBSCRIBE, read, read);
}
