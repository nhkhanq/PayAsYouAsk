import { useSyncExternalStore } from "react";
import type { ChatSession } from "#src/features/chat/chat-session.ts";
import { type ChatHistory, getPageChatHistory } from "#src/features/chat/chat-history.ts";
import { getPageSpendingStore, type SpendingStore } from "#src/shared/payments/spending-store.ts";
import { getPageChatSession } from "#src/features/chat/use-chat-session.ts";
import { getPageToolRunner } from "#src/features/tools/page-tools.ts";
import type { ToolRunner, ToolRunState } from "#src/features/tools/tool-run.ts";
import { subscribeToNothing } from "#src/shared/lib/subscribe-to-nothing.ts";

export type ChatServices = {
  readonly session: ChatSession;
  readonly history: ChatHistory;
  readonly spending: SpendingStore;
  readonly nowMs: () => number;
  /** Left out, the composer offers no tools. */
  readonly tools?: ToolRunner;
};

const IDLE_TOOL: ToolRunState = { status: "idle" };

export function useToolState(runner: ToolRunner | undefined): ToolRunState {
  const read = (): ToolRunState => runner?.getState() ?? IDLE_TOOL;
  return useSyncExternalStore(runner?.subscribe ?? subscribeToNothing, read, read);
}

let pageChatServices: ChatServices | undefined;

export function getPageChatServices(): ChatServices {
  pageChatServices ??= {
    session: getPageChatSession(),
    history: getPageChatHistory(),
    spending: getPageSpendingStore(),
    nowMs: Date.now,
    tools: getPageToolRunner(),
  };
  return pageChatServices;
}
