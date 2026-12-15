import { describe, expect, it } from "vitest";
import {
  bundleProject,
  importMapOf,
  PREVIEW_MESSAGE_SOURCE,
  PROJECT_PREFIX,
  rewriteImports,
} from "#src/features/app-builder/bundle.ts";

const decodeDataUrl = (url: string): string => {
  const comma = url.indexOf(",");
  return decodeURIComponent(url.slice(comma + 1));
};

const importMapIn = (html: string): Record<string, string> => {
  const json = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "{}";
  return (JSON.parse(json) as { imports?: Record<string, string> }).imports ?? {};
};

const moduleCode = (html: string, path: string): string =>
  decodeDataUrl(importMapIn(html)[`${PROJECT_PREFIX}${path}`] ?? "");

describe("rewriteImports", () => {
  it("rewrites static, re-export, side-effect and dynamic specifiers, leaving other text", () => {
    const code = [
      'import a from "./a.js";',
      "import { b } from '../lib/b.js';",
      'export * from "./c.js";',
      'import "./d.css";',
      'const e = await import("./e.js");',
      'const text = "import x from y";',
    ].join("\n");
    const seen: string[] = [];
    const rewritten = rewriteImports(code, (specifier) => {
      seen.push(specifier);
      return `X${specifier}`;
    });
    expect(seen).toEqual(["./a.js", "../lib/b.js", "./c.js", "./d.css", "./e.js"]);
    expect(rewritten).toContain('import a from "X./a.js";');
    expect(rewritten).toContain("import { b } from 'X../lib/b.js';");
    expect(rewritten).toContain('const text = "import x from y";');
  });
});

describe("importMapOf", () => {
  it("maps each package to the CDN at the version package.json gives, subpaths too", () => {
    const map = importMapOf(
      { dependencies: { "canvas-confetti": "^1.9.3", "@scope/pkg": "2.0.0" } },
      ["canvas-confetti", "@scope/pkg/sub", "nanoid"],
    );
    expect(map).toEqual({
      "canvas-confetti": "https://esm.sh/canvas-confetti@1.9.3",
      "canvas-confetti/": "https://esm.sh/canvas-confetti@1.9.3/",
      "@scope/pkg": "https://esm.sh/@scope/pkg@2.0.0",
      "@scope/pkg/": "https://esm.sh/@scope/pkg@2.0.0/",
      nanoid: "https://esm.sh/nanoid",
      "nanoid/": "https://esm.sh/nanoid/",
    });
  });

  it("keeps one copy of React for every package that uses it", () => {
    const map = importMapOf(
      { dependencies: { react: "19.1.0", "react-dom": "19.1.0", htm: "3" } },
      ["react", "react-dom/client", "htm"],
    );
    expect(map.react).toBe("https://esm.sh/react@19.1.0");
    // A prefix cannot carry a query, so each subpath used gets an entry of its own.
    expect(map["react-dom/client"]).toBe(
      "https://esm.sh/react-dom@19.1.0/client?deps=react@19.1.0",
    );
    expect(map["react-dom"]).toBe("https://esm.sh/react-dom@19.1.0?deps=react@19.1.0");
    expect(map.htm).toBe("https://esm.sh/htm@3?deps=react@19.1.0");
  });

  it("ignores names and versions that are not plain npm ones", () => {
    const map = importMapOf({ dependencies: { "bad name": "1", ok: "file:../x" } }, ["ok"]);
    expect(map).toEqual({ ok: "https://esm.sh/ok", "ok/": "https://esm.sh/ok/" });
  });
});

describe("bundleProject", () => {
  const FILES = {
    "index.html": [
      "<!doctype html>",
      "<html><head>",
      '<link rel="stylesheet" href="./style.css">',
      "</head><body>",
      '<img src="icons/logo.svg" alt="">',
      '<script type="module" src="./main.js"></script>',
      '<script src="legacy.js"></script>',
      "</body></html>",
    ].join("\n"),
    "style.css": "body { color: red; }",
    "main.js":
      'import { add } from "./lib/math.js";\nimport confetti from "canvas-confetti";\nadd(1, 2);',
    "lib/math.js": 'import { one } from "../util.js";\nexport const add = (a, b) => a + b + one;',
    "util.js": "export const one = 1;",
    "legacy.js": "window.ok = '</script>';",
    "icons/logo.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
    "package.json": JSON.stringify({ dependencies: { "canvas-confetti": "1.9.3" } }),
  };

  it("makes one page: styles inlined, modules linked by the import map, packages mapped", () => {
    const { html, problems } = bundleProject(FILES, { isPreview: false });
    expect(problems).toEqual([]);
    expect(html).toContain("<style>\nbody { color: red; }\n</style>");
    expect(html).not.toContain('href="./style.css"');
    const map = importMapIn(html);
    expect(map["canvas-confetti"]).toBe("https://esm.sh/canvas-confetti@1.9.3");
    expect(html).toContain('<img src="data:image/svg+xml;charset=utf-8,');
    // A classic script is inlined, with a closing tag in its text escaped.
    expect(html).toContain("window.ok = '<\\/script>';");
    // The page loads its entry module by the name the import map gives it.
    expect(html).toContain(`<script type="module">import "${PROJECT_PREFIX}main.js";</script>`);
    const mainCode = moduleCode(html, "main.js");
    expect(mainCode).toContain(`import { add } from "${PROJECT_PREFIX}lib/math.js";`);
    expect(mainCode).toContain('import confetti from "canvas-confetti"');
    expect(moduleCode(html, "lib/math.js")).toContain(`from "${PROJECT_PREFIX}util.js"`);
    expect(moduleCode(html, "util.js")).toBe("export const one = 1;");
  });

  it("puts the import map and the storage stand-in before any other script", () => {
    const { html } = bundleProject(FILES, { isPreview: false });
    const shim = html.indexOf("localStorage");
    expect(shim).toBeGreaterThan(-1);
    expect(shim).toBeLessThan(html.indexOf('<script type="importmap">'));
    expect(html.indexOf('<script type="importmap">')).toBeLessThan(html.indexOf("<style>"));
    expect(html).not.toContain(PREVIEW_MESSAGE_SOURCE);
  });

  it("reports errors to the builder only in the preview", () => {
    const { html } = bundleProject(FILES, { isPreview: true });
    expect(html).toContain(PREVIEW_MESSAGE_SOURCE);
    expect(html).toContain("unhandledrejection");
  });

  it("merges an import map the page already has, its own entries first", () => {
    const { html } = bundleProject(
      {
        "index.html":
          '<html><head><script type="importmap">{"imports":{"nanoid":"https://cdn.example/nanoid.js"}}</script></head><body><script type="module">import { nanoid } from "nanoid"; import x from "lodash-es";</script></body></html>',
      },
      { isPreview: false },
    );
    expect(html.match(/type="importmap"/g)).toHaveLength(1);
    expect(html).toContain('"nanoid":"https://cdn.example/nanoid.js"');
    expect(html).toContain('"lodash-es":"https://esm.sh/lodash-es"');
  });

  it("turns a CSS or JSON import into a module, and names what it could not link", () => {
    const { html, problems } = bundleProject(
      {
        "index.html": '<script type="module" src="main.js"></script>',
        "main.js": 'import "./app.css";\nimport data from "./data.json";\nimport "./missing.js";',
        "app.css": "h1 { color: blue; }",
        "data.json": '{"a":1}',
      },
      { isPreview: false },
    );
    expect(moduleCode(html, "app.css")).toContain("h1 { color: blue; }");
    expect(moduleCode(html, "data.json")).toBe('export default {"a":1};');
    expect(problems).toEqual(["main.js imports ./missing.js, which the project does not have."]);
  });

  it("links modules that import each other, as the browser allows", () => {
    const { html, problems } = bundleProject(
      {
        "index.html": '<script type="module" src="a.js"></script>',
        "a.js": 'import "./b.js";',
        "b.js": 'import "./a.js";',
      },
      { isPreview: false },
    );
    expect(problems).toEqual([]);
    expect(moduleCode(html, "a.js")).toBe(`import "${PROJECT_PREFIX}b.js";`);
    expect(moduleCode(html, "b.js")).toBe(`import "${PROJECT_PREFIX}a.js";`);
  });

  it("makes a page for a project with no index.html, from its script", () => {
    const { html, problems } = bundleProject(
      { "main.js": "document.body.textContent = 1;" },
      {
        isPreview: false,
      },
    );
    expect(html).toContain("<!doctype html>");
    expect(html).toContain(`import "${PROJECT_PREFIX}main.js";`);
    expect(problems).toEqual(["The project has no index.html: a plain page was made for it."]);
  });
});

describe("bundleProject: React with TypeScript", () => {
  const REACT_APP = {
    "index.html":
      '<!doctype html><html><head></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
    "package.json": JSON.stringify({ dependencies: { react: "19.3.1", "react-dom": "19.3.1" } }),
    "src/main.tsx": [
      'import { createRoot } from "react-dom/client";',
      'import App from "./App";',
      'import "./styles.css";',
      'createRoot(document.getElementById("root")!).render(<App />);',
    ].join("\n"),
    "src/App.tsx": [
      'import { useState } from "react";',
      'import { Counter } from "./components";',
      "type Props = { readonly start?: number };",
      "export default function App({ start = 0 }: Props) {",
      "  const [count, setCount] = useState<number>(start);",
      "  return <Counter count={count} onAdd={() => setCount(count + 1)} />;",
      "}",
    ].join("\n"),
    "src/components/index.ts": 'export { Counter } from "./Counter";',
    "src/components/Counter.tsx":
      "export function Counter(props: { count: number; onAdd: () => void }) {\n  return <button onClick={props.onAdd}>{props.count}</button>;\n}",
    "src/styles.css": "body { margin: 0; }",
  };

  it("turns TSX into JavaScript, finds files named without their extension, and maps React", () => {
    const { html, problems } = bundleProject(REACT_APP, { isPreview: false });
    expect(problems).toEqual([]);
    const app = moduleCode(html, "src/App.tsx");
    expect(app).not.toContain("type Props");
    expect(app).not.toContain("<Counter");
    expect(app).toContain("react/jsx-runtime");
    expect(app).toContain(`${PROJECT_PREFIX}src/components/index.ts`);
    expect(moduleCode(html, "src/components/Counter.tsx")).toContain("jsx");
    const map = importMapIn(html);
    expect(map["react/"]).toBe("https://esm.sh/react@19.3.1/");
    expect(map["react-dom/client"]).toBe(
      "https://esm.sh/react-dom@19.3.1/client?deps=react@19.3.1",
    );
  });

  it("names a file it cannot read, and the page throws that error", () => {
    const { html, problems } = bundleProject(
      { ...REACT_APP, "src/App.tsx": "export default function App() { return <div>; }" },
      { isPreview: true },
    );
    expect(problems.some((problem) => problem.startsWith("src/App.tsx:"))).toBe(true);
    expect(moduleCode(html, "src/App.tsx")).toContain("throw new SyntaxError");
  });
});

describe("the preview's error bridge", () => {
  it("passes the app's errors to the builder, and leaves out a browser extension's", () => {
    const { html } = bundleProject({ "index.html": "<p>x</p>" }, { isPreview: true });
    const bridge =
      [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
        .map((match) => match[1] ?? "")
        .find((code) => code.includes("isExtension")) ?? "";
    const listeners = new Map<string, (event: unknown) => void>();
    const posted: string[] = [];
    const fakeWindow = {
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        listeners.set(type, listener);
      },
    };
    const fakeParent = {
      postMessage: (data: { readonly message: string }) => {
        posted.push(data.message);
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-implied-eval -- runs the page's own bridge
    const run = new Function("window", "parent", "console", bridge) as (...args: unknown[]) => void;
    run(fakeWindow, fakeParent, { error: () => undefined });
    listeners.get("unhandledrejection")?.({ reason: new Error("Failed to connect to MetaMask") });
    listeners.get("error")?.({ message: "x", filename: "chrome-extension://abc/inpage.js" });
    listeners.get("unhandledrejection")?.({ reason: new Error("score is not defined") });
    expect(posted).toEqual(["Unhandled promise rejection: score is not defined"]);
  });
});
