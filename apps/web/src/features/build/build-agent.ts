// The app builder's agent: it plans the files, pays one step per file, runs the app, and pays a
// fix step for what went wrong, never above the budget the user set. Each step is an ordinary paid
// message from the user's own wallet; a step starts only when its highest possible price still fits.
import { APP_PROMPT_MAX_BYTES, PROMPT_MAX_BYTES } from "@payasyouask/core";
import type { AgentAnswer, AgentStepStatus, AgentStopReason } from "#src/features/agent/agent-run.ts";
import { agentLabelLine } from "#src/shared/documents/document-prompt.ts";
import {
  applyChanges,
  ENTRY_FILE,
  formatFile,
  normalizePath,
  orderedPaths,
  parseFileBlocks,
  type ProjectFiles,
} from "#src/features/build/project.ts";

/** A plan is a short message; every other step carries code and is sold as an app use. */
export type BuildKind = "plan" | "code";

export type BuildPorts = {
  /** The most one step of this kind may cost now, price and fee; undefined while none shows. */
  readonly ceilingShannons: (kind: BuildKind) => bigint | undefined;
  readonly ask: (prompt: string, kind: BuildKind) => Promise<AgentAnswer>;
  /** Runs the app and says what went wrong; empty when it ran clean. */
  readonly check: (files: ProjectFiles) => Promise<readonly string[]>;
  /**
   * After the plan: the most the run may spend from here on, as the user approved it, or
   * undefined when they did not. Left out, the budget the run was given holds.
   */
  readonly approve?: (estimate: BuildEstimate) => Promise<bigint | undefined>;
  /** The budget cannot pay the next step: what more the user allows, or undefined to stop. */
  readonly askMore?: (neededShannons: bigint) => Promise<bigint | undefined>;
};

/** What a planned run should cost: each step is priced at its highest price, fee included. */
export type BuildEstimate = {
  readonly files: number;
  /** One paid step per file. */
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
  /** The files the plan named: a stopped build continues with the ones not written yet. */
  readonly planned?: readonly PlannedFile[];
  /** Every step of every run on this app, in the order they were paid. */
  readonly steps: readonly BuildStep[];
  /** What this run spent, counted against its own budget. */
  readonly spentShannons: bigint;
  readonly budgetShannons: bigint;
  /** Undefined: no step limit of its own, only what is left of the budget. */
  readonly stepCapShannons?: bigint;
  /** What the last check found wrong. */
  readonly problems: readonly string[];
  readonly isChecking?: boolean;
  /** The run waits for the user: to approve the estimate, or to allow more for the next step. */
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

export const BUILD_REQUEST_MAX_LENGTH = 900;
export const MAX_PLANNED_FILES = 8;

/** Every app is React with TypeScript, on the React this app runs too. */
export const REACT_VERSION = "19.3.1";
export const APP_FILE = "src/App.tsx";
export const STYLES_FILE = "src/styles.css";
const MAIN_FILE = "src/main.tsx";
/** Written for every app without a paid step: the same few lines each time. */
export const SCAFFOLD_PATHS: readonly string[] = [ENTRY_FILE, MAIN_FILE, "package.json"];

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"]/g, (char) => `&#${String(char.charCodeAt(0))};`);

/** index.html, src/main.tsx and package.json, the same for every app apart from its title. */
export function scaffoldOf(request: string, packages: readonly PlannedPackage[]): ProjectFiles {
  const title = escapeHtml(request.trim().split("\n")[0]?.slice(0, 60) ?? "App");
  return {
    [ENTRY_FILE]: [
      "<!doctype html>",
      '<html lang="en">',
      "  <head>",
      '    <meta charset="utf-8" />',
      '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
      `    <title>${title}</title>`,
      "  </head>",
      "  <body>",
      '    <div id="root"></div>',
      `    <script type="module" src="/${MAIN_FILE}"></script>`,
      "  </body>",
      "</html>",
      "",
    ].join("\n"),
    [MAIN_FILE]: [
      'import { StrictMode } from "react";',
      'import { createRoot } from "react-dom/client";',
      'import App from "./App";',
      'import "./styles.css";',
      "",
      'createRoot(document.getElementById("root")!).render(',
      "  <StrictMode>",
      "    <App />",
      "  </StrictMode>,",
      ");",
      "",
    ].join("\n"),
    "package.json": packageJsonOf(packages),
  };
}
export const MAX_FIX_STEPS = 2;
/** Continue steps for one file that stopped at the length one step allows. */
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

const encoder = new TextEncoder();
const bytesOf = (text: string): number => encoder.encode(text).length;

// Said in every code step: what runs in the preview and what a step must answer with.
const CODE_RULES = [
  "You build a web app in React 19 with TypeScript (TSX). It runs in the browser as it is: " +
    "each .tsx or .ts file is turned into JavaScript on its own and packages load from a CDN, " +
    "so there is no build step and no bundler.",
  `- The project already has ${SCAFFOLD_PATHS.join(", ")}: index.html holds <div id="root">, ` +
    'and src/main.tsx renders <App /> from "./App" and imports "./styles.css". Never write them.',
  "- src/App.tsx default-exports the App component. Put components in src/components/, one per " +
    "file, as named exports with typed props; logic, data and types go in src/*.ts.",
  '- Import project files by relative path without an extension, such as "./components/Board". ' +
    'Import packages by name, such as "react" or "three"; hooks come from "react".',
  "- All styles go in src/styles.css: class names, CSS variables, flex and grid. No CSS " +
    "frameworks and no CSS-in-JS packages.",
  "- Function components and hooks only. No outside scripts, images, fonts or stylesheets: use " +
    "CSS, inline SVG, canvas or emoji.",
  "- No server and no keys: keep data in memory or localStorage.",
  "- Make it look finished and polished: a clear layout, good spacing, empty and loading states, " +
    "and it must work on a phone.",
  "- Do not ask questions: assume what is missing. Reply only with files, each one whole:",
  "--- FILE: path ---",
  "(the whole file)",
  "--- END FILE ---",
].join("\n");

export function planPrompt(request: string): string {
  return (
    `${agentLabelLine(`Plan: ${request}`)}You plan a web app in React 19 with TypeScript. ` +
    `The user asked: ${request}\n\n` +
    `${SCAFFOLD_PATHS.join(", ")} exist already. List the other files, at most ` +
    `${String(MAX_PLANNED_FILES)}, ${APP_FILE} first, one per line as\n` +
    `FILE ${APP_FILE}: what it holds\n` +
    "Split the app into components in src/components/, one per file; all styles go in " +
    `${STYLES_FILE}; logic or data in src/*.ts when it helps. Then list the npm packages it ` +
    "needs besides react and react-dom, if any, one per line as\nPACKAGE name@version\n" +
    "Write no PACKAGE line when it needs none. Reply with those lines only."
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
  // The scaffold is written without a paid step; App comes first and the styles always exist.
  const own = files.filter((planned) => !SCAFFOLD_PATHS.includes(planned.path));
  const app = own.find((planned) => planned.path === APP_FILE) ?? {
    path: APP_FILE,
    purpose: own.length === 0 ? "the whole app" : "the App component",
  };
  const styles = own.find((planned) => planned.path === STYLES_FILE) ?? {
    path: STYLES_FILE,
    purpose: "all the styles",
  };
  const rest = own.filter((planned) => planned.path !== APP_FILE && planned.path !== STYLES_FILE);
  const ordered = [app, ...rest.slice(0, MAX_PLANNED_FILES - 2), styles];
  const extra = packages.filter((listed) => listed.name !== "react" && listed.name !== "react-dom");
  return { files: ordered, packages: extra.slice(0, 10) };
}

export const packageJsonOf = (packages: readonly PlannedPackage[]): string =>
  `${JSON.stringify(
    {
      private: true,
      dependencies: {
        react: REACT_VERSION,
        "react-dom": REACT_VERSION,
        ...Object.fromEntries(packages.map(({ name, version }) => [name, version])),
      },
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

  // Checked before every paid step, never after: nothing is spent past the budget. When the budget
  // is short, the user is asked for more, if anyone can ask; the run waits for the answer.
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

  /**
   * Pays one step and applies the files it gave; a stop reason when it was not answered. A continue
   * step's answer is read joined onto the file it continues.
   */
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

  /** A code step, then a continue step while it stopped inside a file, a few at most. */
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

  // Runs the app; pays a fix step for what went wrong, at most MAX_FIX_STEPS times.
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
      ...(input.stepCapShannons === undefined ? {} : { stepCapShannons: input.stepCapShannons }),
      problems: [],
    },
    ports,
    onChange,
    shouldStop,
  );
  onChange(runner.get());
  // Refused before the plan is paid when not even the plan and one file could be paid for; with
  // an approval after the plan, the plan alone must fit.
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
    // Written here, without a paid step: the scaffold is the same for every app, and the plan
    // already names each package.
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

/** Writes each planned file not written yet, one paid step each, then checks and fixes. */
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

/** The planned files a stopped build has not written yet. */
export const filesLeft = (state: BuildState): readonly PlannedFile[] =>
  (state.planned ?? []).filter((target) => state.files[target.path] === undefined);

/** Continues a stopped build with the files it has not written yet, within a budget of its own. */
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

const CONTINUE_TAIL_BYTES = 6000;

/** Asks for the rest of a file the last answer stopped inside, from the next character on. */
export function continuePrompt(
  request: string,
  files: ProjectFiles,
  path: string,
  written: string,
): string {
  let tail = written;
  while (bytesOf(tail) > CONTINUE_TAIL_BYTES) tail = tail.slice(Math.ceil(tail.length / 10));
  return codePrompt(
    `${agentLabelLine(`Continue ${path}`)}${CODE_RULES}\n\nThe app was made for: ${request}\n\n` +
      "Its other files:\n",
    Object.fromEntries(Object.entries(files).filter(([name]) => name !== path)),
    `\nYou were writing ${path} and the answer stopped. It ends with:\n${tail}\n\n` +
      `Write the rest of ${path} from the next character on, repeating nothing above and ` +
      "with no marker before it, then end it with --- END FILE ---.",
  );
}

/** Joins the rest a continue step wrote onto the file it continues, as one answer to read. */
export function continuedAnswer(path: string, written: string, rest: string): string {
  const lines = rest.split(/\r?\n/);
  // The model started the file over: its own answer stands alone.
  if (lines.some((line) => /^\s*-{3}\s*FILE:/.test(line) && line.includes(path))) return rest;
  const body = /^\s*```/.test(lines[0] ?? "") ? lines.slice(1).join("\n") : rest;
  return `--- FILE: ${path} ---\n${written}${body}`;
}

/** The longest plan prompt: a plan is sold as an ordinary message. */
export const PLAN_PROMPT_MAX_BYTES = PROMPT_MAX_BYTES;
