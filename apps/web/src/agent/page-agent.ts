// One agent per page, kept outside React so leaving the screen never stops a step being paid.
// Each step is sent through the page's chat session: the same quote check, spending limits, saved
// record and recovery as a message typed by hand, paid by the user's own node.
import { useSyncExternalStore } from "react";
import {
  runAgent,
  type AgentAnswer,
  type AgentInput,
  type AgentPorts,
  type AgentState,
} from "#src/agent/agent-run.ts";
import type { ChatMessage, ChatSession } from "#src/chat/chat-session.ts";
import { AUTO_MODEL } from "#src/chat/service-client.ts";
import { getPageChatSession } from "#src/chat/use-chat-session.ts";

export type PageAgent = {
  readonly getState: () => AgentState | undefined;
  readonly subscribe: (listener: () => void) => () => void;
  readonly start: (input: AgentInput) => void;
  /** The step being paid finishes; no later step starts. */
  readonly stop: () => void;
  readonly isStopping: () => boolean;
};

const NOT_CHARGED = new Set<ChatMessage["status"]>([
  "not-paid",
  "no-funds",
  "refused",
  "content-refused",
  "price-changed",
  "limit-reached",
]);

const costOf = (message: ChatMessage): bigint =>
  message.receipt === undefined ? 0n : message.receipt.priceShannons + message.receipt.feeShannons;

export function answerOf(message: ChatMessage | undefined): AgentAnswer {
  if (message === undefined) return { status: "not-charged", detail: "BUSY", costShannons: 0n };
  if (message.status === "done") {
    return {
      status: "done",
      answer: message.answer,
      model: message.model,
      costShannons: costOf(message),
    };
  }
  const detail = message.refusal ?? message.limit ?? message.status;
  if (NOT_CHARGED.has(message.status)) return { status: "not-charged", detail, costShannons: 0n };
  // Paid or maybe paid, not answered: counted at its price, so the budget never runs over.
  return { status: "unknown", detail, costShannons: costOf(message) };
}

export function chatAgentPorts(session: ChatSession): AgentPorts {
  return {
    ceilingShannons: () => {
      const { quote } = session.getState();
      if (quote.kind !== "ready") return undefined;
      const auto = quote.quotes.find((listed) => listed.model === AUTO_MODEL);
      return auto === undefined ? undefined : auto.priceShannons + auto.feeShannons;
    },
    ask: async (prompt) => {
      session.selectModel(AUTO_MODEL);
      const before = session.getState().messages.length;
      await session.send(prompt);
      const { messages } = session.getState();
      return answerOf(messages.length > before ? messages[before] : undefined);
    },
  };
}

export function createPageAgent(session: ChatSession): PageAgent {
  let state: AgentState | undefined;
  let isStopRequested = false;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of listeners) listener();
  };
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start(input) {
      if (state?.phase === "running") return;
      // A run gets a chat of its own: the one on screen stays saved, apart from the agent's steps.
      if (session.getState().messages.length > 0 && !session.newChat()) return;
      isStopRequested = false;
      const shownModel = (() => {
        const { quote } = session.getState();
        return quote.kind === "ready" ? quote.model : undefined;
      })();
      void runAgent(
        input,
        chatAgentPorts(session),
        (next) => {
          state = next;
          notify();
        },
        () => isStopRequested,
      ).finally(() => {
        // The chat screen keeps the model the user had picked.
        if (shownModel !== undefined) session.selectModel(shownModel);
      });
    },
    stop() {
      isStopRequested = true;
      notify();
    },
    isStopping: () => isStopRequested && state?.phase === "running",
  };
}

let pageAgent: PageAgent | undefined;

export function getPageAgent(): PageAgent {
  pageAgent ??= createPageAgent(getPageChatSession());
  return pageAgent;
}

export function usePageAgentState(agent: PageAgent): AgentState | undefined {
  return useSyncExternalStore(agent.subscribe, agent.getState, agent.getState);
}
