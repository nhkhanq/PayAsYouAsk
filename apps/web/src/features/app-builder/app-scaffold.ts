import { ENTRY_FILE, type ProjectFiles } from "#src/features/app-builder/project.ts";

export type PlannedFile = { readonly path: string; readonly purpose: string };
export type PlannedPackage = { readonly name: string; readonly version: string };

export const REACT_VERSION = "19.3.1";
export const APP_FILE = "src/App.tsx";
export const STYLES_FILE = "src/styles.css";
const MAIN_FILE = "src/main.tsx";
/** Written by the app itself, without a paid step. */
export const SCAFFOLD_PATHS: readonly string[] = [ENTRY_FILE, MAIN_FILE, "package.json"];

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"]/g, (char) => `&#${String(char.charCodeAt(0))};`);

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
