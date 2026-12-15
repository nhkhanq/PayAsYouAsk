import { APP_PROMPT_MAX_BYTES, PROMPT_MAX_BYTES } from "@payasyouask/core";
import { agentLabelLine } from "#src/shared/documents/document-prompt.ts";
import {
  formatFile,
  normalizePath,
  orderedPaths,
  type ProjectFiles,
} from "#src/features/app-builder/project.ts";
import {
  APP_FILE,
  type PlannedFile,
  type PlannedPackage,
  SCAFFOLD_PATHS,
  STYLES_FILE,
} from "#src/features/app-builder/app-scaffold.ts";

export const BUILD_REQUEST_MAX_LENGTH = 900;
export const MAX_PLANNED_FILES = 8;

const encoder = new TextEncoder();
const bytesOf = (text: string): number => encoder.encode(text).length;

// Said in every code step.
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

/** Files are kept whole, the preferred one first, while they fit in `roomBytes`. */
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

// The files get the room the head and tail leave within the app prompt cap.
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

const CONTINUE_TAIL_BYTES = 6000;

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

export function continuedAnswer(path: string, written: string, rest: string): string {
  const lines = rest.split(/\r?\n/);
  // The model started the file over: its own answer stands alone.
  if (lines.some((line) => /^\s*-{3}\s*FILE:/.test(line) && line.includes(path))) return rest;
  const body = /^\s*```/.test(lines[0] ?? "") ? lines.slice(1).join("\n") : rest;
  return `--- FILE: ${path} ---\n${written}${body}`;
}

/** A plan is sold as an ordinary message. */
export const PLAN_PROMPT_MAX_BYTES = PROMPT_MAX_BYTES;
