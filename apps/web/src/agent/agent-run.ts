// The agent plans a goal into steps and pays for each one as an ordinary message from the user's
// own wallet, never above the budget the user set: a step starts only when its highest possible
// price still fits.
import { PROMPT_MAX_BYTES } from "@payasyouask/core";
import { agentLabelLine } from "#src/documents/document-prompt.ts";

export const AGENT_MAX_STEPS = 4;
export const AGENT_GOAL_MAX_LENGTH = 500;

export type AgentAnswer =
  | {
      readonly status: "done";
      readonly answer: string;
      readonly model: string;
      readonly costShannons: bigint;
    }
  | {
      /** Not charged (refused, no funds, a limit) or not known yet (a payment still settling). */
      readonly status: "not-charged" | "unknown";
      readonly detail: string;
      readonly costShannons: bigint;
    };

export type AgentPorts = {
  /** The most one message may cost now, price and fee; undefined while no price shows. */
  readonly ceilingShannons: () => bigint | undefined;
  readonly ask: (prompt: string) => Promise<AgentAnswer>;
};

export type AgentStepStatus = "waiting" | "running" | "done" | "not-charged" | "unknown";

export type AgentStep = {
  readonly title: string;
  readonly status: AgentStepStatus;
  readonly answer: string;
  readonly model?: string;
  readonly costShannons: bigint;
  readonly detail?: string;
};

export type AgentStopReason =
  "done" | "user" | "budget" | "step-cap" | "no-price" | "step-failed" | "plan-unreadable";

/** "document": each step writes one section, and the run ends as a Word or PDF file. */
export type AgentOutput = "answer" | "document";

export type AgentState = {
  readonly phase: "idle" | "running" | "finished";
  readonly goal: string;
  readonly output: AgentOutput;
  readonly budgetShannons: bigint;
  readonly stepCapShannons: bigint;
  /** The plan, then each step, then the final answer, in the order they are paid. */
  readonly steps: readonly AgentStep[];
  readonly spentShannons: bigint;
  readonly stopReason?: AgentStopReason;
};

export type AgentInput = {
  readonly goal: string;
  readonly output?: AgentOutput;
  readonly budgetShannons: bigint;
  readonly stepCapShannons: bigint;
};

const encoder = new TextEncoder();
const bytesOf = (text: string): number => encoder.encode(text).length;

// Keeps the latest work: the start of the context is cut until the whole prompt fits.
export function fitPrompt(head: string, context: string, tail: string): string {
  const room = PROMPT_MAX_BYTES - bytesOf(head) - bytesOf(tail);
  let kept = context;
  while (kept !== "" && bytesOf(kept) > room) kept = kept.slice(Math.ceil(kept.length / 10));
  return `${head}${kept}${tail}`;
}

// Said in every step: a step that asks the user something, or says it cannot make a file, wastes
// a paid message, since nobody answers in between and the app itself makes the file.
const STEP_RULES =
  "Do not ask the user questions: assume what is missing and say so in one sentence. " +
  "Never say you cannot create files: the app turns your text into a Word or PDF file.";

export function planPrompt(goal: string, output: AgentOutput = "answer"): string {
  if (output === "document") {
    return (
      `${agentLabelLine(goal)}You plan a written document. The user asked: ${goal}\n\n` +
      `List at most ${String(AGENT_MAX_STEPS)} sections of the document, in reading order. ` +
      "Reply with the section titles only, in the user's language, one per line, numbered 1., 2., 3."
    );
  }
  return (
    `${agentLabelLine(goal)}You plan work for an AI assistant. Goal: ${goal}\n\n` +
    `Split the goal into at most ${String(AGENT_MAX_STEPS)} short steps, each done by writing ` +
    "text. Reply with the steps only, one per line, numbered 1., 2., 3."
  );
}

export function parsePlan(text: string): string[] {
  const steps: string[] = [];
  for (const line of text.split("\n")) {
    const match = /^\s*(?:step\s*)?\d{1,2}[.):]\s*(.+?)\s*$/i.exec(line);
    const title = match?.[1]?.replace(/^\*\*|\*\*$/g, "").trim();
    if (title !== undefined && title !== "") steps.push(title.slice(0, 200));
    if (steps.length === AGENT_MAX_STEPS) break;
  }
  return steps;
}

const resultsOf = (steps: readonly AgentStep[]): string =>
  steps
    .filter((step) => step.status === "done")
    .map((step) => `## ${step.title}\n${step.answer.trim()}`)
    .join("\n\n");

export function stepPrompt(
  goal: string,
  done: readonly AgentStep[],
  title: string,
  output: AgentOutput = "answer",
): string {
  if (output === "document") {
    return fitPrompt(
      `${agentLabelLine(title)}The user asked for this document: ${goal}\n\nSections written so far:\n`,
      resultsOf(done),
      `\n\nWrite only the section "${title}" in Markdown: start with "## ${title}", then ` +
        "paragraphs, lists or one table where they help. At most 350 words, in the user's " +
        `language, without repeating earlier sections. ${STEP_RULES}`,
    );
  }
  return fitPrompt(
    `${agentLabelLine(title)}Goal: ${goal}\n\nWork done so far:\n`,
    resultsOf(done),
    `\n\nNow do only this step and reply with its result in at most 150 words: ${title}. ` +
      STEP_RULES,
  );
}

export function reportPrompt(
  goal: string,
  done: readonly AgentStep[],
  output: AgentOutput = "answer",
): string {
  if (output === "document") {
    return fitPrompt(
      `${agentLabelLine(goal)}The user asked for this document: ${goal}\n\nIts sections:\n`,
      resultsOf(done),
      '\n\nWrite the document\'s title on the first line, starting with "# ", then a short ' +
        "introduction of at most 120 words in Markdown, in the user's language. Do not repeat " +
        `the sections. ${STEP_RULES}`,
    );
  }
  return fitPrompt(
    `${agentLabelLine(goal)}Goal: ${goal}\n\nResults of each step:\n`,
    resultsOf(done),
    "\n\nWrite the final answer to the goal from these results, clearly and concisely. " +
      STEP_RULES,
  );
}

const TITLE_LINE = /^\s*#\s+(.+?)\s*$/m;

/**
 * The file a finished run gives: in document mode the title and introduction, then every section
 * in order; otherwise the final answer alone. Undefined until a final answer was paid for.
 */
export function agentDocument(
  state: AgentState,
): { readonly title: string; readonly markdown: string } | undefined {
  const final = state.steps.at(-1);
  if (state.phase !== "finished" || state.stopReason !== "done" || final?.status !== "done") {
    return undefined;
  }
  if (state.output !== "document") {
    return { title: state.goal.slice(0, 80), markdown: final.answer };
  }
  const titleMatch = TITLE_LINE.exec(final.answer);
  const title = titleMatch?.[1]?.replace(/\*\*/g, "").trim() ?? state.goal.slice(0, 80);
  const introduction = final.answer.replace(TITLE_LINE, "").trim();
  const sections = state.steps
    .slice(1, -1)
    .filter((step) => step.status === "done")
    .map((step) => step.answer.trim());
  return { title, markdown: [introduction, ...sections].join("\n\n") };
}

export function runAgent(
  input: AgentInput,
  ports: AgentPorts,
  onChange: (state: AgentState) => void,
  shouldStop: () => boolean,
): Promise<AgentState> {
  let state: AgentState = {
    phase: "running",
    goal: input.goal,
    output: input.output ?? "answer",
    budgetShannons: input.budgetShannons,
    stepCapShannons: input.stepCapShannons,
    steps: [],
    spentShannons: 0n,
  };
  const set = (next: AgentState): void => {
    state = next;
    onChange(state);
  };
  const finish = (stopReason: AgentStopReason): AgentState => {
    set({ ...state, phase: "finished", stopReason });
    return state;
  };
  const updateStep = (index: number, change: Partial<AgentStep>): void => {
    set({
      ...state,
      steps: state.steps.map((step, at) => (at === index ? { ...step, ...change } : step)),
    });
  };

  // Checked before every paid message, never after: nothing is spent past the budget.
  const refusal = (): AgentStopReason | undefined => {
    if (shouldStop()) return "user";
    const ceiling = ports.ceilingShannons();
    if (ceiling === undefined) return "no-price";
    if (ceiling > input.stepCapShannons) return "step-cap";
    if (state.spentShannons + ceiling > input.budgetShannons) return "budget";
    return undefined;
  };

  const runStep = async (title: string, prompt: string): Promise<AgentStep | AgentStopReason> => {
    const refused = refusal();
    if (refused !== undefined) return refused;
    const index = state.steps.length;
    set({
      ...state,
      steps: [...state.steps, { title, status: "running", answer: "", costShannons: 0n }],
    });
    const answer = await ports.ask(prompt);
    // A step that may have been paid, with no receipt yet, counts at the most it could cost.
    const ceiling = ports.ceilingShannons() ?? 0n;
    const cost =
      answer.status === "unknown" && answer.costShannons < ceiling ? ceiling : answer.costShannons;
    set({ ...state, spentShannons: state.spentShannons + cost });
    if (answer.status === "done") {
      updateStep(index, {
        status: "done",
        answer: answer.answer,
        model: answer.model,
        costShannons: answer.costShannons,
      });
    } else {
      updateStep(index, {
        status: answer.status,
        detail: answer.detail,
        costShannons: cost,
      });
    }
    const step = state.steps[index];
    return step?.status === "done" ? step : "step-failed";
  };

  const run = async (): Promise<AgentState> => {
    onChange(state);
    const output = input.output ?? "answer";
    const planned = await runStep("Plan", planPrompt(input.goal, output));
    if (typeof planned === "string") return finish(planned);
    const titles = parsePlan(planned.answer);
    if (titles.length === 0) return finish("plan-unreadable");
    for (const title of titles) {
      const done = state.steps.slice(1);
      const step = await runStep(title, stepPrompt(input.goal, done, title, output));
      if (typeof step === "string") return finish(step);
    }
    const report = await runStep(
      "Final answer",
      reportPrompt(input.goal, state.steps.slice(1), output),
    );
    return finish(typeof report === "string" ? report : "done");
  };
  return run();
}
