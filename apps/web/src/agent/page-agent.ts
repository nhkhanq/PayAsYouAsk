// One agent per page, kept outside React so leaving the screen never stops a step being paid.
// Each step is sent through the page's chat session: the same quote check, spending limits, saved
// record and recovery as a message typed by hand, paid by the user's own node.
import { useSyncExternalStore } from "react";
import { getPageDocumentStore, type DocumentStore } from "#src/agent/agent-documents.ts";
import {
  AGENT_MAX_STEPS,
  agentDocument,
  estimateAgent,
  planAgent,
  writeAgent,
  type AgentAnswer,
  type AgentEstimate,
  type AgentInput,
  type AgentPorts,
  type AgentState,
} from "#src/agent/agent-run.ts";
import type { ChatMessage, ChatSession } from "#src/chat/chat-session.ts";
import { AUTO_MODEL } from "#src/chat/service-client.ts";
import { getPageChatSession } from "#src/chat/use-chat-session.ts";
import { getNodeRuntime } from "#src/node/node-runtime.ts";
import { whenNodeReady } from "#src/node/when-ready.ts";

export type PageAgent = {
  readonly getState: () => AgentState | undefined;
  readonly subscribe: (listener: () => void) => () => void;
  /** Pays the plan only, within its own price. */
  readonly plan: (input: Pick<AgentInput, "goal" | "output">) => void;
  /** Writes the picked items within their estimate, which the user saw on the Write button. */
  readonly write: (picked: readonly string[]) => void;
  /** What writing this many items should cost now; undefined while no price shows. */
  readonly estimate: (picked: number) => AgentEstimate | undefined;
  readonly reset: () => void;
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
      ...(message.isCut === true ? { isCut: true } : {}),
    };
  }
  const detail = message.refusal ?? message.limit ?? message.status;
  if (NOT_CHARGED.has(message.status)) return { status: "not-charged", detail, costShannons: 0n };
  // Paid or maybe paid, not answered: counted at its price, so the budget never runs over.
  return { status: "unknown", detail, costShannons: costOf(message) };
}

/** Resolves true once the wallet can pay again; false when it does not in time. */
export type WhenWalletReady = () => Promise<boolean>;

/** How many times a payment that never left the wallet is sent again before the step stops. */
export const NOT_SENT_RETRIES = 3;
/** How many times a step whose payment failed, with nothing charged, is asked again. */
export const FAILED_PAYMENT_RETRIES = 1;

/**
 * Sends one step and reads its answer. A payment that never left the wallet (its tab was hidden,
 * or the node was reconnecting) is sent again once the wallet is ready: the same invoice, through
 * Check again, so nothing is ever paid twice.
 */
export async function askSession(
  session: ChatSession,
  send: () => Promise<void>,
  whenReady?: WhenWalletReady,
): Promise<AgentAnswer> {
  let before = session.getState().messages.length;
  const sent = (): ChatMessage | undefined => {
    const { messages } = session.getState();
    return messages.length > before ? messages[before] : undefined;
  };
  await send();
  for (let retry = 0; retry < NOT_SENT_RETRIES; retry += 1) {
    if (whenReady === undefined || sent()?.status !== "not-yet") break;
    if (!(await whenReady())) break;
    await session.checkAgain();
  }
  // The node reported the payment Failed: nothing was charged, so the step is asked again as a
  // new message, with a new invoice. A payment that may have gone out is never asked again.
  for (let retry = 0; retry < FAILED_PAYMENT_RETRIES; retry += 1) {
    if (sent()?.status !== "not-paid" || session.getState().hasPending) break;
    if (whenReady !== undefined && !(await whenReady())) break;
    before = session.getState().messages.length;
    await send();
  }
  return answerOf(sent());
}

export function chatAgentPorts(session: ChatSession, whenReady?: WhenWalletReady): AgentPorts {
  return {
    ceilingShannons: () => {
      const { quote } = session.getState();
      if (quote.kind !== "ready") return undefined;
      const auto = quote.quotes.find((listed) => listed.model === AUTO_MODEL);
      return auto === undefined ? undefined : auto.priceShannons + auto.feeShannons;
    },
    ask: (prompt) => {
      session.selectModel(AUTO_MODEL);
      return askSession(session, () => session.send(prompt), whenReady);
    },
  };
}

export function createPageAgent(
  session: ChatSession,
  whenReady?: WhenWalletReady,
  documents?: Pick<DocumentStore, "save">,
  newId: () => string = () => crypto.randomUUID(),
): PageAgent {
  let state: AgentState | undefined;
  let isStopRequested = false;
  // Each run's document is saved once, as soon as it is finished, so New document never loses it.
  let runId = newId();
  let savedRunId: string | undefined;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of listeners) listener();
  };
  const set = (next: AgentState): void => {
    state = next;
    const file = next.output === "document" ? agentDocument(next) : undefined;
    if (file !== undefined && savedRunId !== runId) {
      savedRunId = runId;
      documents?.save({
        id: runId,
        title: file.title,
        goal: next.goal,
        markdown: file.markdown,
        spentShannons: next.spentShannons,
      });
    }
    notify();
  };
  const isStopped = (): boolean => isStopRequested;
  // The chat screen keeps the model the user had picked.
  const keepingModel = (run: () => Promise<AgentState>): Promise<AgentState> => {
    const { quote } = session.getState();
    const shownModel = quote.kind === "ready" ? quote.model : undefined;
    return run().finally(() => {
      if (shownModel !== undefined) session.selectModel(shownModel);
    });
  };
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    plan({ goal, output }) {
      if (state?.phase === "running") return;
      const ports = chatAgentPorts(session, whenReady);
      const planCeiling = ports.ceilingShannons();
      if (planCeiling === undefined) return;
      // A run gets a chat of its own: the one on screen stays saved, apart from the agent's steps.
      if (session.getState().messages.length > 0 && !session.newChat()) return;
      isStopRequested = false;
      runId = newId();
      const input: AgentInput = {
        goal,
        ...(output === undefined ? {} : { output }),
        budgetShannons: planCeiling,
      };
      void keepingModel(() => planAgent(input, ports, set, isStopped));
    },
    write(picked) {
      if (state?.phase !== "choosing") return;
      const ports = chatAgentPorts(session, whenReady);
      const ceiling = ports.ceilingShannons();
      if (ceiling === undefined) return;
      const approved = estimateAgent(Math.min(picked.length, AGENT_MAX_STEPS), ceiling);
      const planned = { ...state, budgetShannons: state.spentShannons + approved.maxShannons };
      isStopRequested = false;
      void keepingModel(() => writeAgent(planned, picked, ports, set, isStopped));
    },
    estimate(picked) {
      const ceiling = chatAgentPorts(session).ceilingShannons();
      return ceiling === undefined ? undefined : estimateAgent(picked, ceiling);
    },
    reset() {
      if (state?.phase === "running") return;
      state = undefined;
      notify();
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
  pageAgent ??= createPageAgent(
    getPageChatSession(),
    () => whenNodeReady(getNodeRuntime()),
    getPageDocumentStore(),
  );
  return pageAgent;
}

export function usePageAgentState(agent: PageAgent): AgentState | undefined {
  return useSyncExternalStore(agent.subscribe, agent.getState, agent.getState);
}
