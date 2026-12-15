// The agent plans a goal into steps and pays for each one as an ordinary message from the user's
// own wallet, never above the budget the user set: a step starts only when its highest possible
// price still fits.
import { PROMPT_MAX_BYTES } from "@payasyouask/core";
import { agentLabelLine } from "#src/shared/documents/document-prompt.ts";

export const AGENT_MAX_STEPS = 8;
export const AGENT_PLAN_OPTIONS = 10;
/** Continue steps for one section that stopped at the length one message allows. */
export const AGENT_MAX_CONTINUES = 2;
export const AGENT_GOAL_MAX_LENGTH = 500;
/** The closing part's step: the title and introduction in document mode. */
export const FINAL_TITLE = "Final answer";

export type AgentAnswer =
  | {
      readonly status: "done";
      readonly answer: string;
      readonly model: string;
      readonly costShannons: bigint;
      /** The answer stopped at the length one message allows. */
      readonly isCut?: boolean;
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
  /** The budget cannot pay the next step: what more the user allows, or undefined to stop. */
  readonly askMore?: (neededShannons: bigint) => Promise<bigint | undefined>;
};

export type AgentStepStatus = "waiting" | "running" | "done" | "not-charged" | "unknown";

export type AgentStep = {
  readonly title: string;
  /** Only while the run is going: the answer stopped and a continue step follows. */
  readonly isCut?: boolean;
  readonly status: AgentStepStatus;
  readonly answer: string;
  readonly model?: string;
  readonly costShannons: bigint;
  readonly detail?: string;
};

export type AgentStopReason =
  | "done"
  | "user"
  | "budget"
  | "step-cap"
  | "no-price"
  | "step-failed"
  | "step-not-charged"
  | "plan-unreadable";

/** "document": each step writes one section, and the run ends as a Word or PDF file. */
export type AgentOutput = "answer" | "document";

export type AgentState = {
  readonly phase: "idle" | "running" | "choosing" | "finished";
  readonly goal: string;
  readonly output: AgentOutput;
  readonly budgetShannons: bigint;
  /** Undefined: no step limit of its own, only what is left of the budget. */
  readonly stepCapShannons?: bigint;
  /** The plan, then each step, then the final answer, in the order they are paid. */
  readonly steps: readonly AgentStep[];
  readonly spentShannons: bigint;
  /** What the plan offers to cover, while the user picks. */
  readonly options?: readonly string[];
  /** What the user picked to write: a stopped run continues with what is left of it. */
  readonly picked?: readonly string[];
  /** The run waits for the user to allow more for the next step. */
  readonly waitingFor?: { readonly kind: "more"; readonly neededShannons: bigint };
  readonly stopReason?: AgentStopReason;
};

export type AgentInput = {
  readonly goal: string;
  readonly output?: AgentOutput;
  readonly budgetShannons: bigint;
  readonly stepCapShannons?: bigint;
};

/** What writing the picked items should cost: each message priced at its highest price. */
export type AgentEstimate = {
  /** The picked items and the closing part, one message each. */
  readonly messages: number;
  readonly typicalShannons: bigint;
  /** With room for a continue step for half the items. */
  readonly maxShannons: bigint;
};

export function estimateAgent(picked: number, ceilingShannons: bigint): AgentEstimate {
  const messages = picked + 1;
  const typicalShannons = BigInt(messages) * ceilingShannons;
  return {
    messages,
    typicalShannons,
    maxShannons: typicalShannons + BigInt(Math.ceil(picked / 2)) * ceilingShannons,
  };
}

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

export function planPrompt(
  goal: string,
  output: AgentOutput = "answer",
  count: number = AGENT_MAX_STEPS,
): string {
  if (output === "document") {
    return (
      `${agentLabelLine(goal)}You plan a written document. The user asked: ${goal}\n\n` +
      `List at most ${String(count)} sections or questions the document could cover, in ` +
      "reading order. Reply with the titles only, in the user's language, one per line, " +
      "numbered 1., 2., 3."
    );
  }
  return (
    `${agentLabelLine(goal)}You plan work for an AI assistant. Goal: ${goal}\n\n` +
    `Split the goal into at most ${String(count)} short steps, each done by writing ` +
    "text. Reply with the steps only, one per line, numbered 1., 2., 3."
  );
}

export function parsePlan(text: string, limit: number = AGENT_MAX_STEPS): string[] {
  const steps: string[] = [];
  for (const line of text.split("\n")) {
    const match = /^\s*(?:step\s*)?\d{1,2}[.):]\s*(.+?)\s*$/i.exec(line);
    const title = match?.[1]?.replace(/^\*\*|\*\*$/g, "").trim();
    if (title !== undefined && title !== "") steps.push(title.slice(0, 200));
    if (steps.length === limit) break;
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
        "paragraphs, lists or one table where they help. Write as much as the section needs to be " +
        "complete and useful, usually 300 to 700 words, in the user's language, without " +
        `repeating earlier sections. ${STEP_RULES}`,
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

const CONTINUE_TAIL_LENGTH = 1500;

/** Asks for the rest of a section the last answer stopped inside. */
export function continueSectionPrompt(goal: string, title: string, written: string): string {
  const tail = written.slice(-CONTINUE_TAIL_LENGTH);
  return fitPrompt(
    `${agentLabelLine(`Continue: ${title}`)}The user asked for this document: ${goal}\n\n` +
      `You were writing the section "${title}" and the answer stopped. It ends with:\n`,
    tail,
    "\n\nWrite the rest of the section from the next word on, repeating nothing above and " +
      `with no heading before it, then end the section. ${STEP_RULES}`,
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

type Listener = (state: AgentState) => void;

function createRunner(
  initial: AgentState,
  ports: AgentPorts,
  onChange: Listener,
  shouldStop: () => boolean,
) {
  let state = initial;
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
  // When the budget is short, the user is asked for more, if anyone can ask: the run waits.
  const refusal = async (): Promise<AgentStopReason | undefined> => {
    for (;;) {
      if (shouldStop()) return "user";
      const ceiling = ports.ceilingShannons();
      if (ceiling === undefined) return "no-price";
      if (state.stepCapShannons !== undefined && ceiling > state.stepCapShannons) {
        return "step-cap";
      }
      const neededShannons = state.spentShannons + ceiling - state.budgetShannons;
      if (neededShannons <= 0n) return undefined;
      if (ports.askMore === undefined) return "budget";
      set({ ...state, waitingFor: { kind: "more", neededShannons } });
      const more = await ports.askMore(neededShannons);
      const { waitingFor: answered, ...rest } = state;
      set(rest);
      if (answered === undefined || more === undefined || more <= 0n) return "budget";
      set({ ...state, budgetShannons: state.budgetShannons + more });
    }
  };

  const runStep = async (title: string, prompt: string): Promise<AgentStep | AgentStopReason> => {
    const refused = await refusal();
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
    // Not charged is final and costs nothing: only a step that may have been paid is checked in Chat.
    if (step?.status === "not-charged") return "step-not-charged";
    if (step?.status !== "done") return "step-failed";
    return answer.status === "done" && answer.isCut === true ? { ...step, isCut: true } : step;
  };

  /**
   * A section, then a continue step while it stopped at the length one message allows: each is
   * paid on its own, and the rest is joined onto the section.
   */
  const runSection = async (
    goal: string,
    title: string,
    prompt: string,
  ): Promise<AgentStep | AgentStopReason> => {
    let step = await runStep(title, prompt);
    const index = state.steps.length - 1;
    for (let count = 0; count < AGENT_MAX_CONTINUES; count += 1) {
      if (typeof step === "string" || step.isCut !== true) return step;
      const section = state.steps[index];
      if (section === undefined) return step;
      const rest = await runStep(title, continueSectionPrompt(goal, title, section.answer));
      // The continue step's own row is folded into the section it continues.
      const added = state.steps[index + 1];
      set({
        ...state,
        steps: [
          ...state.steps.slice(0, index),
          {
            ...section,
            answer: typeof rest === "string" ? section.answer : `${section.answer}${rest.answer}`,
            costShannons: section.costShannons + (added?.costShannons ?? 0n),
          },
        ],
      });
      if (typeof rest === "string") return rest;
      step = rest;
    }
    return step;
  };

  return { get: () => state, set, finish, runStep, runSection };
}

function initialState(input: AgentInput): AgentState {
  return {
    phase: "running",
    goal: input.goal,
    output: input.output ?? "answer",
    budgetShannons: input.budgetShannons,
    ...(input.stepCapShannons === undefined ? {} : { stepCapShannons: input.stepCapShannons }),
    steps: [],
    spentShannons: 0n,
  };
}

/** Pays for the plan only, then waits with its options for the user to pick what to cover. */
export async function planAgent(
  input: AgentInput,
  ports: AgentPorts,
  onChange: Listener,
  shouldStop: () => boolean,
): Promise<AgentState> {
  const runner = createRunner(initialState(input), ports, onChange, shouldStop);
  onChange(runner.get());
  const output = input.output ?? "answer";
  const planned = await runner.runStep("Plan", planPrompt(input.goal, output, AGENT_PLAN_OPTIONS));
  if (typeof planned === "string") return runner.finish(planned);
  const options = parsePlan(planned.answer, AGENT_PLAN_OPTIONS);
  if (options.length === 0) return runner.finish("plan-unreadable");
  runner.set({ ...runner.get(), phase: "choosing", options });
  return runner.get();
}

/** Writes each picked item, at most AGENT_MAX_STEPS, then the closing part. */
export async function writeAgent(
  planned: AgentState,
  picked: readonly string[],
  ports: AgentPorts,
  onChange: Listener,
  shouldStop: () => boolean,
): Promise<AgentState> {
  const titles = picked
    .map((title) => title.trim().slice(0, 200))
    .filter((title) => title !== "")
    .slice(0, AGENT_MAX_STEPS);
  // A stopped run continues: what was written is kept, a step that was not answered is asked
  // again in its place, so the sections stay in the order picked.
  const started: AgentState = {
    phase: "running",
    goal: planned.goal,
    output: planned.output,
    budgetShannons: planned.budgetShannons,
    ...(planned.stepCapShannons === undefined ? {} : { stepCapShannons: planned.stepCapShannons }),
    steps: planned.steps.filter((step) => step.status === "done"),
    spentShannons: planned.spentShannons,
    picked: titles,
  };
  const runner = createRunner(started, ports, onChange, shouldStop);
  onChange(runner.get());
  if (titles.length === 0) return runner.finish("plan-unreadable");
  const isWritten = (title: string): boolean =>
    runner.get().steps.some((step) => step.title === title && step.status === "done");
  for (const title of titles) {
    if (isWritten(title)) continue;
    const done = runner.get().steps.slice(1);
    const step = await runner.runSection(
      planned.goal,
      title,
      stepPrompt(planned.goal, done, title, planned.output),
    );
    if (typeof step === "string") return runner.finish(step);
  }
  const report = await runner.runStep(
    FINAL_TITLE,
    reportPrompt(planned.goal, runner.get().steps.slice(1), planned.output),
  );
  return runner.finish(typeof report === "string" ? report : "done");
}

export function runAgent(
  input: AgentInput,
  ports: AgentPorts,
  onChange: Listener,
  shouldStop: () => boolean,
): Promise<AgentState> {
  const runner = createRunner(initialState(input), ports, onChange, shouldStop);
  const run = async (): Promise<AgentState> => {
    onChange(runner.get());
    const output = input.output ?? "answer";
    const planned = await runner.runStep("Plan", planPrompt(input.goal, output));
    if (typeof planned === "string") return runner.finish(planned);
    const titles = parsePlan(planned.answer);
    if (titles.length === 0) return runner.finish("plan-unreadable");
    for (const title of titles) {
      const done = runner.get().steps.slice(1);
      const step = await runner.runStep(title, stepPrompt(input.goal, done, title, output));
      if (typeof step === "string") return runner.finish(step);
    }
    const report = await runner.runStep(
      "Final answer",
      reportPrompt(input.goal, runner.get().steps.slice(1), output),
    );
    return runner.finish(typeof report === "string" ? report : "done");
  };
  return run();
}
