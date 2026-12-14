// The app builder's agent: it plans the files, pays one step per file, runs the app, and pays a
// fix step for what went wrong, never above the budget the user set. Each step is an ordinary paid
// message from the user's own wallet; a step starts only when its highest possible price still fits.
import { APP_PROMPT_MAX_BYTES, PROMPT_MAX_BYTES } from "@payasyouask/core";
import type { AgentAnswer, AgentStepStatus, AgentStopReason } from "#src/agent/agent-run.ts";
import { agentLabelLine } from "#src/documents/document-prompt.ts";
import {
  applyChanges,
  ENTRY_FILE,
  formatFile,
  normalizePath,
  orderedPaths,
  parseFileBlocks,
  type ProjectFiles,
} from "#src/builder/project.ts";

/** A plan is a short message; every other step carries code and is sold as an app use. */
export type BuildKind = "plan" | "code";

export type BuildPorts = {
  /** The most one step of this kind may cost now, price and fee; undefined while none shows. */
  readonly ceilingShannons: (kind: BuildKind) => bigint | undefined;
  readonly ask: (prompt: string, kind: BuildKind) => Promise<AgentAnswer>;
  /** Runs the app and says what went wrong; empty when it ran clean. */
  readonly check: (files: ProjectFiles) => Promise<readonly string[]>;
};

export type BuildStepKind = "plan" | "write" | "fix" | "edit";

export type BuildStep = {
  readonly kind: BuildStepKind;
  readonly title: string;
  readonly status: AgentStepStatus;
  readonly costShannons: bigint;
  readonly model?: string;
  /** A refusal code, or `CUT` when a file was left out because the answer stopped inside it. */
  readonly detail?: string;
  /** The files the step wrote or deleted. */
  readonly changed?: readonly string[];
};

export type BuildStopReason = AgentStopReason | "nothing-written" | "still-broken";

export type PlannedFile = { readonly path: string; readonly purpose: string };
export type PlannedPackage = { readonly name: string; readonly version: string };

export type BuildState = {
  readonly phase: "running" | "finished";
  readonly request: string;
  readonly files: ProjectFiles;
  readonly packages: readonly PlannedPackage[];
  /** Every step of every run on this app, in the order they were paid. */
  readonly steps: readonly BuildStep[];
  /** What this run spent, counted against its own budget. */
  readonly spentShannons: bigint;
  readonly budgetShannons: bigint;
  readonly stepCapShannons: bigint;
  /** What the last check found wrong. */
  readonly problems: readonly string[];
  readonly isChecking?: boolean;
  readonly stopReason?: BuildStopReason;
};

export type BuildInput = {
  readonly request: string;
  readonly budgetShannons: bigint;
  readonly stepCapShannons: bigint;
};

export type ChangeInput = {
  readonly instruction: string;
  readonly budgetShannons: bigint;
  readonly stepCapShannons: bigint;
};

export const BUILD_REQUEST_MAX_LENGTH = 900;
export const MAX_PLANNED_FILES = 5;
export const MAX_FIX_STEPS = 2;
const MAX_PROBLEMS = 8;
const PROBLEM_MAX_LENGTH = 300;

const encoder = new TextEncoder();
const bytesOf = (text: string): number => encoder.encode(text).length;

// Said in every code step: what runs in the preview and what a step must answer with.
const CODE_RULES = [
  "You build a small web app that runs in the browser as it is, with no build step.",
  "- index.html is the page. Link or import only files the project has: a stylesheet as " +
    '<link rel="stylesheet" href="style.css">, a script as <script type="module" src="main.js">' +
    "</script>. With no such file, put the CSS in a <style> and the code in a " +
    '<script type="module"> inside index.html.',
  '- JavaScript files are ES modules; import project files by relative path, such as "./game.js".',
  '- Import npm packages by name (import confetti from "canvas-confetti"); they load from a CDN. ' +
    "No JSX and no TypeScript: for React, use htm with React.createElement.",
  "- No outside scripts, images, fonts or stylesheets: packages come only through import; " +
    "use CSS, SVG files of the project, canvas or emoji.",
  "- No server and no keys: keep data in memory or localStorage.",
  "- Make it look finished: a clear layout, good spacing, and it must work on a phone.",
  "- Do not ask questions: assume what is missing. Reply only with files, each one whole:",
  "--- FILE: path ---",
  "(the whole file)",
  "--- END FILE ---",
].join("\n");

export function planPrompt(request: string): string {
  return (
    `${agentLabelLine(`Plan: ${request}`)}You plan a small web app that runs in the browser with ` +
    `no build step. The user asked: ${request}\n\n` +
    `List its files, at most ${String(MAX_PLANNED_FILES)}, the page first, one per line as\n` +
    "FILE index.html: what it holds\n" +
    "Use few files: one index.html is enough for a small app. Then list the npm packages it " +
    "needs, if any, one per line as\nPACKAGE name@version\nWrite no PACKAGE line when it needs " +
    "none. Reply with those lines only."
  );
}

const PLAN_FILE = /^[\s\-*\d.)]*FILE\s+(\S+?)\s*(?::|\s-|\s–)\s*(.*)$/i;
const PLAN_PACKAGE = /^[\s\-*\d.)]*PACKAGE\s+(@?[^\s@]+)(?:@(\S+))?\s*$/i;
const PACKAGE_NAME = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i;
// What a model writes on a PACKAGE line when the app needs none.
const NO_PACKAGE = new Set(["none", "null", "no", "nothing", "undefined"]);

export function parseBuildPlan(text: string): {
  readonly files: readonly PlannedFile[];
  readonly packages: readonly PlannedPackage[];
} {
  const files: PlannedFile[] = [];
  const packages: PlannedPackage[] = [];
  for (const line of text.split(/\r?\n/)) {
    const planned = PLAN_FILE.exec(line);
    const path = planned?.[1] === undefined ? undefined : normalizePath(planned[1]);
    if (path !== undefined && path !== "package.json" && !files.some((f) => f.path === path)) {
      files.push({ path, purpose: (planned?.[2] ?? "").trim().slice(0, 200) });
      continue;
    }
    const listed = PLAN_PACKAGE.exec(line);
    const name = listed?.[1];
    const isPackage =
      name !== undefined &&
      PACKAGE_NAME.test(name) &&
      !NO_PACKAGE.has(name.toLowerCase()) &&
      // Types only: nothing a browser runs.
      !name.startsWith("@types/");
    if (isPackage && !packages.some((p) => p.name === name)) {
      const version = (listed?.[2] ?? "").replace(/^[\^~>=v]+/, "");
      packages.push({ name, version: /^[\w.+-]+$/.test(version) ? version : "latest" });
    }
  }
  const page = files.find((planned) => planned.path === ENTRY_FILE);
  const ordered = [
    page ?? { path: ENTRY_FILE, purpose: files.length === 0 ? "the whole app" : "the page" },
    ...files.filter((planned) => planned.path !== ENTRY_FILE),
  ].slice(0, MAX_PLANNED_FILES);
  return { files: ordered, packages: packages.slice(0, 10) };
}

export const packageJsonOf = (packages: readonly PlannedPackage[]): string =>
  `${JSON.stringify(
    {
      private: true,
      dependencies: Object.fromEntries(packages.map(({ name, version }) => [name, version])),
    },
    null,
    2,
  )}\n`;

/** The files, whole while they fit in `roomBytes`, the preferred one first; the rest by name. */
export function fitFiles(files: ProjectFiles, roomBytes: number, preferred?: string): string {
  const paths = orderedPaths(files);
  const order =
    preferred !== undefined && paths.includes(preferred)
      ? [preferred, ...paths.filter((path) => path !== preferred)]
      : paths;
  const shown: string[] = [];
  const left: string[] = [];
  let used = 0;
  for (const path of order) {
    const content = files[path] ?? "";
    const block = formatFile(path, content);
    if (used + bytesOf(block) <= roomBytes) {
      shown.push(block);
      used += bytesOf(block);
    } else {
      left.push(`(left out to fit: ${path}, ${String(bytesOf(content))} bytes)\n`);
    }
  }
  let text = shown.join("");
  for (const line of left) {
    if (bytesOf(text) + bytesOf(line) > roomBytes) break;
    text += line;
  }
  return text;
}

// Head and tail are kept whole; the files get the room left within the app prompt cap.
function codePrompt(head: string, files: ProjectFiles, tail: string, preferred?: string): string {
  const room = APP_PROMPT_MAX_BYTES - bytesOf(head) - bytesOf(tail);
  return `${head}${fitFiles(files, Math.max(0, room), preferred)}${tail}`;
}

const planLines = (files: readonly PlannedFile[]): string =>
  files.map(({ path, purpose }) => `- ${path}: ${purpose}`).join("\n");

const packageLine = (packages: readonly PlannedPackage[]): string =>
  packages.length === 0
    ? ""
    : `Packages, already listed in package.json: ${packages
        .map(({ name, version }) => `${name}@${version}`)
        .join(", ")}\n`;

export function writePrompt(
  request: string,
  plan: readonly PlannedFile[],
  packages: readonly PlannedPackage[],
  files: ProjectFiles,
  path: string,
): string {
  return codePrompt(
    `${agentLabelLine(`Write ${path}`)}${CODE_RULES}\n\nThe user asked: ${request}\n\n` +
      `Planned files, the only ones the app has:\n${planLines(plan)}\n` +
      `${packageLine(packages)}\nFiles written so far:\n`,
    files,
    `\nWrite only the file ${path}, whole, in the format above.`,
  );
}

export function fixPrompt(
  request: string,
  files: ProjectFiles,
  problems: readonly string[],
): string {
  return codePrompt(
    `${agentLabelLine(`Fix ${String(problems.length)} problems`)}${CODE_RULES}\n\n` +
      `The app was made for: ${request}\n\nIts files:\n`,
    files,
    `\nRunning it gave these problems:\n${problems.map((problem) => `- ${problem}`).join("\n")}\n\n` +
      "Fix them. Reply only with the files you change, each one whole, in the format above.",
  );
}

export function editPrompt(request: string, files: ProjectFiles, instruction: string): string {
  return codePrompt(
    `${agentLabelLine(`Change: ${instruction}`)}${CODE_RULES}\n\n` +
      `The app was made for: ${request}\n\nIts files:\n`,
    files,
    `\nMake this change: ${instruction}\n\nReply only with the files you change or add, each ` +
      "one whole, in the format above. To remove a file, write --- DELETE: path ---",
  );
}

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

  // Checked before every paid step, never after: nothing is spent past the budget.
  const refusal = (kind: BuildKind): BuildStopReason | undefined => {
    if (shouldStop()) return "user";
    const ceiling = ports.ceilingShannons(kind);
    if (ceiling === undefined) return "no-price";
    if (ceiling > state.stepCapShannons) return "step-cap";
    if (state.spentShannons + ceiling > state.budgetShannons) return "budget";
    return undefined;
  };

  /** Pays one step and applies the files it gave; a stop reason when it was not answered. */
  const runStep = async (
    kind: BuildStepKind,
    title: string,
    prompt: string,
  ): Promise<
    { readonly answer: string; readonly changed: readonly string[] } | BuildStopReason
  > => {
    const askKind: BuildKind = kind === "plan" ? "plan" : "code";
    const refused = refusal(askKind);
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
      return "step-failed";
    }
    const paid = { status: "done" as const, model: answer.model, costShannons: cost };
    if (kind === "plan") {
      update(paid);
      return { answer: answer.answer, changed: [] };
    }
    const parsed = parseFileBlocks(answer.answer);
    const applied = applyChanges(state.files, parsed.changes);
    const changed = parsed.changes
      .map((change) => change.path)
      .filter((path) => !applied.refused.includes(path));
    update({ ...paid, changed, ...(parsed.isComplete ? {} : { detail: "CUT" }) }, applied.files);
    return { answer: answer.answer, changed };
  };

  // Runs the app; pays a fix step for what went wrong, at most MAX_FIX_STEPS times.
  const checkAndFix = async (): Promise<BuildState> => {
    for (let fixes = 0; ; fixes += 1) {
      if (Object.keys(state.files).length === 0) return finish("nothing-written");
      set({ ...state, isChecking: true });
      const problems = cleanProblems(await ports.check(state.files));
      set({ ...state, isChecking: false, problems });
      if (problems.length === 0) return finish("done");
      if (fixes >= MAX_FIX_STEPS) return finish("still-broken");
      const fixed = await runStep(
        "fix",
        `Fix ${String(problems.length)}`,
        fixPrompt(state.request, state.files, problems),
      );
      if (typeof fixed === "string") return finish(fixed);
    }
  };

  return { get: () => state, set, finish, refusal, runStep, checkAndFix };
}

/** Plans the app, writes each planned file in a paid step of its own, then checks and fixes it. */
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
      stepCapShannons: input.stepCapShannons,
      problems: [],
    },
    ports,
    onChange,
    shouldStop,
  );
  onChange(runner.get());
  // Refused before the plan is paid when not even the plan and one file could be paid for.
  const planCeiling = ports.ceilingShannons("plan");
  const codeCeiling = ports.ceilingShannons("code");
  if (shouldStop()) return runner.finish("user");
  if (planCeiling === undefined || codeCeiling === undefined) return runner.finish("no-price");
  if (planCeiling > input.stepCapShannons || codeCeiling > input.stepCapShannons) {
    return runner.finish("step-cap");
  }
  if (planCeiling + codeCeiling > input.budgetShannons) return runner.finish("budget");
  const planned = await runner.runStep("plan", "Plan", planPrompt(request));
  if (typeof planned === "string") return runner.finish(planned);
  const plan = parseBuildPlan(planned.answer);
  if (plan.packages.length > 0) {
    // Written here, without a paid step: the plan already names each package.
    const state = runner.get();
    runner.set({
      ...state,
      packages: plan.packages,
      files: { ...state.files, "package.json": packageJsonOf(plan.packages) },
    });
  }
  for (const target of plan.files) {
    const { files } = runner.get();
    // A file an earlier step already wrote is not paid for again.
    if (files[target.path] !== undefined) continue;
    const written = await runner.runStep(
      "write",
      target.path,
      writePrompt(request, plan.files, plan.packages, files, target.path),
    );
    if (typeof written === "string") return runner.finish(written);
  }
  const hasCode = Object.keys(runner.get().files).some((path) => path !== "package.json");
  if (!hasCode) return runner.finish("nothing-written");
  return runner.checkAndFix();
}

/** Pays one step for a change the user asks for, then checks and fixes the app. */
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
      stepCapShannons: input.stepCapShannons,
      problems: [],
    },
    ports,
    onChange,
    shouldStop,
  );
  onChange(runner.get());
  const edited = await runner.runStep(
    "edit",
    instruction,
    editPrompt(previous.request, previous.files, instruction),
  );
  if (typeof edited === "string") return runner.finish(edited);
  return runner.checkAndFix();
}

/** The longest plan prompt: a plan is sold as an ordinary message. */
export const PLAN_PROMPT_MAX_BYTES = PROMPT_MAX_BYTES;
