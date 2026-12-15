// One agent per page, kept outside React so leaving the screen never stops a step being paid.
// Each step is sent through the page's chat session: the same quote check, spending limits, saved
// record and recovery as a message typed by hand, paid by the user's own node.
import { useSyncExternalStore } from "react";
import { getPageDocumentStore, type DocumentStore } from "#src/features/agent/agent-documents.ts";
import {
  AGENT_MAX_STEPS,
  FINAL_TITLE,
  agentDocument,
  estimateAgent,
  planAgent,
  writeAgent,
  type AgentAnswer,
  type AgentEstimate,
  type AgentInput,
  type AgentPorts,
  type AgentState,
} from "#src/features/agent/agent-run.ts";
import type { ChatMessage, ChatSession } from "#src/features/chat/chat-session.ts";
import { AUTO_MODEL } from "#src/shared/api/service-client.ts";
import { getPageChatSession } from "#src/features/chat/use-chat-session.ts";
import { getNodeRuntime } from "#src/shared/node/node-runtime.ts";
import { whenNodeReady } from "#src/shared/node/when-ready.ts";
import { openWorkspaceTag } from "#src/features/workspaces/page-workspaces.ts";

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
  /** Answers the run's question: allow more for the next step, or stop. */
  readonly answer: (isApproved: boolean) => void;
  /** What saying yes to the run's question allows it to spend more. */
  readonly offered: () => bigint | undefined;
  /** What is left of a stopped run's picked items, with the closing part; empty if nothing is. */
  readonly remaining: () => readonly string[];
  /** Continues a stopped run with what is left, within its estimate. */
  readonly resume: () => void;
};

/** A run stopped for one of these can go on: nothing about its plan is wrong. */
const RESUMABLE = new Set(["user", "budget", "step-failed", "step-not-charged", "no-price"]);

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
  workspaceTag: () => string | undefined = () => undefined,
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
      const workspaceId = workspaceTag();
      documents?.save({
        ...(workspaceId === undefined ? {} : { workspaceId }),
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
  // The run's question about more, answered by the user through answer().
  let waiting: ((approvedShannons: bigint | undefined) => void) | undefined;
  const ceilingNow = (): bigint | undefined => chatAgentPorts(session).ceilingShannons();
  // Enough for the step that did not fit and two more, for a continue step or the closing part.
  const offered = (): bigint | undefined => {
    const needed = state?.waitingFor?.neededShannons;
    const ceiling = ceilingNow();
    return needed === undefined || ceiling === undefined ? undefined : needed + 2n * ceiling;
  };
  const writingPorts = (): AgentPorts => ({
    ...chatAgentPorts(session, whenReady),
    askMore: () =>
      new Promise((resolve) => {
        waiting = resolve;
        notify();
      }),
  });
  const remaining = (): readonly string[] => {
    const stopped = state;
    if (stopped?.phase !== "finished" || stopped.picked === undefined) return [];
    if (stopped.stopReason === undefined || !RESUMABLE.has(stopped.stopReason)) return [];
    const written = new Set(
      stopped.steps.filter((step) => step.status === "done").map((step) => step.title),
    );
    const left = stopped.picked.filter((title) => !written.has(title));
    return written.has(FINAL_TITLE) ? left : [...left, FINAL_TITLE];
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
      const ports = writingPorts();
      const ceiling = ports.ceilingShannons();
      if (ceiling === undefined) return;
      const approved = estimateAgent(Math.min(picked.length, AGENT_MAX_STEPS), ceiling);
      const planned = { ...state, budgetShannons: state.spentShannons + approved.maxShannons };
      isStopRequested = false;
      void keepingModel(() => writeAgent(planned, picked, ports, set, isStopped));
    },
    answer(isApproved) {
      const resolve = waiting;
      waiting = undefined;
      resolve?.(isApproved ? offered() : undefined);
    },
    offered,
    remaining,
    resume() {
      const stopped = state;
      const left = remaining();
      if (stopped === undefined || left.length === 0 || stopped.picked === undefined) return;
      const ports = writingPorts();
      const ceiling = ports.ceilingShannons();
      if (ceiling === undefined) return;
      // The closing part is one of the messages estimateAgent counts.
      const sections = left.filter((title) => title !== FINAL_TITLE).length;
      const approved = estimateAgent(sections, ceiling);
      const planned = { ...stopped, budgetShannons: stopped.spentShannons + approved.maxShannons };
      const picked = stopped.picked;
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
      const resolve = waiting;
      waiting = undefined;
      resolve?.(undefined);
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
    () => crypto.randomUUID(),
    openWorkspaceTag,
  );
  return pageAgent;
}

export function usePageAgentState(agent: PageAgent): AgentState | undefined {
  return useSyncExternalStore(agent.subscribe, agent.getState, agent.getState);
}
