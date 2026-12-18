import type {
  AgentAnswer,
  AgentStepStatus,
  AgentStopReason,
} from "#src/features/agent/agent-run.ts";
import {
  applyChanges,
  parseFileBlocks,
  type ProjectFiles,
} from "#src/features/app-builder/project.ts";
import {
  type PlannedFile,
  type PlannedPackage,
  SCAFFOLD_PATHS,
  scaffoldOf,
} from "#src/features/app-builder/app-scaffold.ts";
import {
  BUILD_REQUEST_MAX_LENGTH,
  continuedAnswer,
  continuePrompt,
  editPrompt,
  fixPrompt,
  parseBuildPlan,
  planPrompt,
  writePrompt,
} from "#src/features/app-builder/build-prompts.ts";

/** Every step but the plan carries code and is sold as an app use. */
export type BuildKind = "plan" | "code";

export type BuildPorts = {
  /** Price plus fee; undefined while none shows. */
  readonly ceilingShannons: (kind: BuildKind) => bigint | undefined;
  readonly ask: (prompt: string, kind: BuildKind) => Promise<AgentAnswer>;
  /** Empty when the app ran clean. */
  readonly check: (files: ProjectFiles) => Promise<readonly string[]>;
  /** The most the run may spend after the plan; undefined when the user did not approve. */
  readonly approve?: (estimate: BuildEstimate) => Promise<bigint | undefined>;
  /** Undefined to stop. */
  readonly askMore?: (neededShannons: bigint) => Promise<bigint | undefined>;
};

/** Each step priced at its highest price, fee included. */
export type BuildEstimate = {
  readonly files: number;
  readonly typicalShannons: bigint;
  /** With room for the fix steps and for files that need a continue step. */
  readonly maxShannons: bigint;
};

export type BuildStepKind = "plan" | "write" | "continue" | "fix" | "edit";

export type BuildStep = {
  readonly kind: BuildStepKind;
  readonly title: string;
  readonly status: AgentStepStatus;
  readonly costShannons: bigint;
  readonly model?: string;
  /** `CUT` when a file was left out because the answer stopped inside it. */
  readonly detail?: string;
  readonly changed?: readonly string[];
};

export type BuildStopReason = AgentStopReason | "nothing-written" | "still-broken";

export type BuildState = {
  readonly phase: "running" | "finished";
  readonly request: string;
  readonly files: ProjectFiles;
  readonly packages: readonly PlannedPackage[];
  /** A stopped build continues with the ones not written yet. */
  readonly planned?: readonly PlannedFile[];
  readonly steps: readonly BuildStep[];
  readonly spentShannons: bigint;
  readonly budgetShannons: bigint;
  /** Undefined: limited only by what is left of the budget. */
  readonly stepCapShannons?: bigint;
  readonly problems: readonly string[];
  readonly isChecking?: boolean;
  readonly waitingFor?:
    | { readonly kind: "approve"; readonly estimate: BuildEstimate }
    | { readonly kind: "more"; readonly neededShannons: bigint };
  readonly stopReason?: BuildStopReason;
};

export type BuildInput = {
  readonly request: string;
  readonly budgetShannons: bigint;
  readonly stepCapShannons?: bigint;
};

export type ChangeInput = {
  readonly instruction: string;
  readonly budgetShannons: bigint;
  readonly stepCapShannons?: bigint;
};
export const MAX_FIX_STEPS = 2;
export const MAX_CONTINUE_STEPS = 3;

/** One step per file; the most adds the fix steps and a continue step for half the files. */
export function estimateBuild(files: number, codeCeilingShannons: bigint): BuildEstimate {
  const typicalShannons = BigInt(files) * codeCeilingShannons;
  const reserveSteps = MAX_FIX_STEPS + Math.ceil(files / 2);
  return {
    files,
    typicalShannons,
    maxShannons: typicalShannons + BigInt(reserveSteps) * codeCeilingShannons,
  };
}
const MAX_PROBLEMS = 8;
const PROBLEM_MAX_LENGTH = 300;

const cleanProblems = (problems: readonly string[]): string[] =>
  [...new Set(problems.map((problem) => problem.trim().slice(0, PROBLEM_MAX_LENGTH)))]
    .filter((problem) => problem !== "")
    .slice(0, MAX_PROBLEMS);

type Listener = (state: BuildState) => void;

function createRunner(
  initial: BuildState,
  ports: BuildPorts,
  onChange: Listener,
  shouldStop: () => boolean,
) {
  let state = initial;
  const set = (next: BuildState): void => {
    state = next;
    onChange(state);
  };
  const finish = (stopReason: BuildStopReason): BuildState => {
    set({ ...state, phase: "finished", isChecking: false, stopReason });
    return state;
  };

  // Checked before every paid step: nothing is spent past the budget.
  const refusal = async (kind: BuildKind): Promise<BuildStopReason | undefined> => {
    for (;;) {
      if (shouldStop()) return "user";
      const ceiling = ports.ceilingShannons(kind);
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

  const runStep = async (
    kind: BuildStepKind,
    title: string,
    prompt: string,
    continued?: { readonly path: string; readonly written: string },
  ): Promise<StepResult | BuildStopReason> => {
    const askKind: BuildKind = kind === "plan" ? "plan" : "code";
    const refused = await refusal(askKind);
    if (refused !== undefined) return refused;
    const index = state.steps.length;
    set({
      ...state,
      steps: [...state.steps, { kind, title, status: "running", costShannons: 0n }],
    });
    const answer = await ports.ask(prompt, askKind);
    // A step that may have been paid, with no receipt yet, counts at the most it could cost.
    const ceiling = ports.ceilingShannons(askKind) ?? 0n;
    const cost =
      answer.status === "unknown" && answer.costShannons < ceiling ? ceiling : answer.costShannons;
    const update = (change: Partial<BuildStep>, files = state.files): void => {
      set({
        ...state,
        files,
        spentShannons: state.spentShannons + cost,
        steps: state.steps.map((step, at) => (at === index ? { ...step, ...change } : step)),
      });
    };
    if (answer.status !== "done") {
      update({ status: answer.status, detail: answer.detail, costShannons: cost });
      return answer.status === "not-charged" ? "step-not-charged" : "step-failed";
    }
    const paid = { status: "done" as const, model: answer.model, costShannons: cost };
    if (kind === "plan") {
      update(paid);
      return { answer: answer.answer, changed: [] };
    }
    const text =
      continued === undefined
        ? answer.answer
        : continuedAnswer(continued.path, continued.written, answer.answer);
    const parsed = parseFileBlocks(text);
    const applied = applyChanges(state.files, parsed.changes);
    const changed = parsed.changes
      .map((change) => change.path)
      .filter((path) => !applied.refused.includes(path));
    update({ ...paid, changed, ...(parsed.isComplete ? {} : { detail: "CUT" }) }, applied.files);
    return { answer: answer.answer, changed, partial: parsed.partial };
  };

  const runCode = async (
    kind: BuildStepKind,
    title: string,
    prompt: string,
  ): Promise<StepResult | BuildStopReason> => {
    let result = await runStep(kind, title, prompt);
    for (let count = 0; count < MAX_CONTINUE_STEPS; count += 1) {
      if (typeof result === "string" || result.partial === undefined) return result;
      const { path, content } = result.partial;
      result = await runStep(
        "continue",
        path,
        continuePrompt(state.request, state.files, path, content),
        { path, written: content },
      );
    }
    return result;
  };

  const checkAndFix = async (): Promise<BuildState> => {
    for (let fixes = 0; ; fixes += 1) {
      if (Object.keys(state.files).length === 0) return finish("nothing-written");
      set({ ...state, isChecking: true });
      const problems = cleanProblems(await ports.check(state.files));
      set({ ...state, isChecking: false, problems });
      if (problems.length === 0) return finish("done");
      if (fixes >= MAX_FIX_STEPS) return finish("still-broken");
      const fixed = await runCode(
        "fix",
        `Fix ${String(problems.length)}`,
        fixPrompt(state.request, state.files, problems),
      );
      if (typeof fixed === "string") return finish(fixed);
    }
  };

  return { get: () => state, set, finish, runStep, runCode, checkAndFix };
}

type StepResult = {
  readonly answer: string;
  readonly changed: readonly string[];
  readonly partial?: { readonly path: string; readonly content: string } | undefined;
};

export async function buildApp(
  input: BuildInput,
  ports: BuildPorts,
  onChange: Listener,
  shouldStop: () => boolean,
): Promise<BuildState> {
  const request = input.request.trim().slice(0, BUILD_REQUEST_MAX_LENGTH);
  const runner = createRunner(
    {
      phase: "running",
      request,
      files: {},
      packages: [],
      steps: [],
      spentShannons: 0n,
      budgetShannons: input.budgetShannons,
      ...(input.stepCapShannons === undefined ? {} : { stepCapShannons: input.stepCapShannons }),
      problems: [],
    },
    ports,
    onChange,
    shouldStop,
  );
  onChange(runner.get());
  // Refused before the plan is paid when the budget cannot cover the plan and one file.
  const planCeiling = ports.ceilingShannons("plan");
  const codeCeiling = ports.ceilingShannons("code");
  if (shouldStop()) return runner.finish("user");
  if (planCeiling === undefined || codeCeiling === undefined) return runner.finish("no-price");
  const cap = input.stepCapShannons;
  if (cap !== undefined && (planCeiling > cap || codeCeiling > cap))
    return runner.finish("step-cap");
  const canAskLater = ports.approve !== undefined || ports.askMore !== undefined;
  const needed = canAskLater ? planCeiling : planCeiling + codeCeiling;
  if (needed > input.budgetShannons) return runner.finish("budget");
  const planned = await runner.runStep("plan", "Plan", planPrompt(request));
  if (typeof planned === "string") return runner.finish(planned);
  const plan = parseBuildPlan(planned.answer);
  {
    // Written here, unpaid: the scaffold is the same for every app.
    const state = runner.get();
    runner.set({
      ...state,
      packages: plan.packages,
      planned: plan.files,
      files: { ...state.files, ...scaffoldOf(request, plan.packages) },
    });
  }
  if (ports.approve !== undefined) {
    const estimate = estimateBuild(plan.files.length, ports.ceilingShannons("code") ?? codeCeiling);
    runner.set({ ...runner.get(), waitingFor: { kind: "approve", estimate } });
    const approved = await ports.approve(estimate);
    const { waitingFor: asked, ...rest } = runner.get();
    runner.set(rest);
    if (asked === undefined || approved === undefined || approved <= 0n) {
      return runner.finish("user");
    }
    runner.set({ ...runner.get(), budgetShannons: rest.spentShannons + approved });
  }
  return writePlanned(runner, request, plan.files, plan.packages);
}

async function writePlanned(
  runner: ReturnType<typeof createRunner>,
  request: string,
  planned: readonly PlannedFile[],
  packages: readonly PlannedPackage[],
): Promise<BuildState> {
  for (const target of planned) {
    const { files } = runner.get();
    // A file an earlier step already wrote is not paid for again.
    if (files[target.path] !== undefined) continue;
    const written = await runner.runCode(
      "write",
      target.path,
      writePrompt(request, planned, packages, files, target.path),
    );
    if (typeof written === "string") return runner.finish(written);
  }
  const hasCode = Object.keys(runner.get().files).some((path) => !SCAFFOLD_PATHS.includes(path));
  if (!hasCode) return runner.finish("nothing-written");
  return runner.checkAndFix();
}

export const filesLeft = (state: BuildState): readonly PlannedFile[] =>
  (state.planned ?? []).filter((target) => state.files[target.path] === undefined);

/** Within a budget of its own. */
export async function resumeBuild(
  previous: BuildState,
  budgetShannons: bigint,
  ports: BuildPorts,
  onChange: Listener,
  shouldStop: () => boolean,
): Promise<BuildState> {
  const runner = createRunner(
    {
      phase: "running",
      request: previous.request,
      files: previous.files,
      packages: previous.packages,
      ...(previous.planned === undefined ? {} : { planned: previous.planned }),
      steps: previous.steps,
      spentShannons: 0n,
      budgetShannons,
      problems: [],
    },
    ports,
    onChange,
    shouldStop,
  );
  onChange(runner.get());
  return writePlanned(runner, previous.request, previous.planned ?? [], previous.packages);
}

export async function changeApp(
  previous: BuildState,
  input: ChangeInput,
  ports: BuildPorts,
  onChange: Listener,
  shouldStop: () => boolean,
): Promise<BuildState> {
  const instruction = input.instruction.trim().slice(0, BUILD_REQUEST_MAX_LENGTH);
  // A run of its own: its own budget, and no stop reason until it stops.
  const runner = createRunner(
    {
      phase: "running",
      request: previous.request,
      files: previous.files,
      packages: previous.packages,
      steps: previous.steps,
      spentShannons: 0n,
      budgetShannons: input.budgetShannons,
      ...(input.stepCapShannons === undefined ? {} : { stepCapShannons: input.stepCapShannons }),
      problems: [],
    },
    ports,
    onChange,
    shouldStop,
  );
  onChange(runner.get());
  const edited = await runner.runCode(
    "edit",
    instruction,
    editPrompt(previous.request, previous.files, instruction),
  );
  if (typeof edited === "string") return runner.finish(edited);
  return runner.checkAndFix();
}
