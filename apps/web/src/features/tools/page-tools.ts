// The page's tool runner, paid through the same node, route and spending store as chat.
import { useEffect, useState, useSyncExternalStore } from "react";
import { SERVICE_PROXY_PATH } from "#src/shared/api/service-config.ts";
import { getPageChatSession, getPagePayPorts } from "#src/features/chat/use-chat-session.ts";
import type { FetchFn } from "#src/shared/api/reseller-client.ts";
import { callTool, fetchToolQuotes, type ToolQuote } from "#src/features/tools/tool-client.ts";
import {
  createToolRunner,
  type ToolRunner,
  type ToolRunState,
} from "#src/features/tools/tool-run.ts";
import { getPageWorkspaces } from "#src/features/workspaces/page-workspaces.ts";

const browserFetch: FetchFn = (input, init) => fetch(input, init);

let pageRunner: ToolRunner | undefined;

export function getPageToolRunner(): ToolRunner {
  if (pageRunner === undefined) {
    const ports = getPagePayPorts();
    pageRunner = createToolRunner({
      servicePubkey: ports.servicePubkey,
      call: (request) => callTool(browserFetch, SERVICE_PROXY_PATH, request),
      pay: ports.pay,
      waitForPayment: ports.waitForPayment,
      readBalanceShannons: ports.readBalanceShannons,
      spending: ports.spending,
      workspace: () => getPageWorkspaces().opened(),
      isChatBusy: () => getPageChatSession().getState().hasPending,
      nowMs: Date.now,
      newId: () => crypto.randomUUID(),
      sleep: (ms) =>
        new Promise((resolve) => {
          setTimeout(resolve, ms);
        }),
      runAttempts: 3,
      runRetryMs: 3000,
    });
  }
  return pageRunner;
}

export function useToolRunState(runner: ToolRunner): ToolRunState {
  return useSyncExternalStore(runner.subscribe, runner.getState, runner.getState);
}

/** The tools the service sells, read when asked for; refreshed each time `isWanted` turns on. */
export function useToolQuotes(isWanted: boolean): readonly ToolQuote[] | undefined {
  const [quotes, setQuotes] = useState<readonly ToolQuote[]>();
  useEffect(() => {
    if (!isWanted) return;
    let isLive = true;
    void fetchToolQuotes(browserFetch, SERVICE_PROXY_PATH).then((read) => {
      if (isLive) setQuotes(read);
    });
    return () => {
      isLive = false;
    };
  }, [isWanted]);
  return quotes;
}
