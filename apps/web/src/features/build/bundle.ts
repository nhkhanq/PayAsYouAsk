// Turns a project into one page that runs anywhere: styles inlined, each JavaScript file a module
// in the import map under a name of its own, npm packages loaded from a CDN. TypeScript and JSX
// are turned into JavaScript in the browser, file by file, with Sucrase: no build step, no server.
//
// Sucrase (MIT, pinned in package.json) is added for this: apps are written in React with TSX,
// which a browser cannot run as it is. It only strips types and turns JSX into calls; it checks
// nothing, so a type error never stops an app that would run.
import { transform } from "sucrase";
import { ENTRY_FILE, orderedPaths, type ProjectFiles } from "#src/features/build/project.ts";

/** The import-map name a project file's module goes by. Bare, so a data: module can import it. */
export const PROJECT_PREFIX = "~app/";
/** Marks the messages a preview sends to the page that shows it. */
export const PREVIEW_MESSAGE_SOURCE = "payasyouask-preview";
const CDN = "https://esm.sh/";

export type Bundle = { readonly html: string; readonly problems: readonly string[] };

const IMPORT_PATTERN =
  /(\b(?:import|export)\s+[^;'"()]*?\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(['"])([^'"\n]+)\2/g;

/** Each module specifier in the code, replaced by what `replace` returns for it. */
export function rewriteImports(code: string, replace: (specifier: string) => string): string {
  return code.replace(
    IMPORT_PATTERN,
    (_match, lead: string, quote: string, specifier: string) =>
      `${lead}${quote}${replace(specifier)}${quote}`,
  );
}

/** Code files: JavaScript as it is, TypeScript and JSX turned into JavaScript first. */
const CODE_FILE = /\.(?:m?js|jsx|tsx?)$/;

/** A file a module may name without its extension, or as a folder with an index file. */
const IMPLIED = [
  "",
  ".tsx",
  ".ts",
  ".jsx",
  ".js",
  "/index.tsx",
  "/index.ts",
  "/index.jsx",
  "/index.js",
];

/** JavaScript for a code file: types stripped and JSX made into React's automatic runtime calls. */
export function transpile(path: string, code: string): string {
  const isTypeScript = /\.tsx?$/.test(path);
  const hasJsx = /\.(?:tsx|jsx)$/.test(path);
  if (!isTypeScript && !hasJsx) return code;
  return transform(code, {
    transforms: [
      ...(isTypeScript ? (["typescript"] as const) : []),
      ...(hasJsx ? (["jsx"] as const) : []),
    ],
    jsxRuntime: "automatic",
    production: true,
    filePath: path,
  }).code;
}

const isRelative = (specifier: string): boolean => /^\.{0,2}\//.test(specifier);
const isUrl = (specifier: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(specifier);

/** The project path a relative specifier names from a file, or undefined if it climbs out. */
function resolvePath(fromFile: string, specifier: string): string | undefined {
  const parts = specifier.startsWith("/") ? [] : fromFile.split("/").slice(0, -1);
  for (const part of specifier.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return undefined;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join("/");
}

const PACKAGE_NAME = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]*$/;

/** The package a bare specifier names: `@scope/name` or `name`, without its subpath. */
function packageOf(specifier: string): string | undefined {
  const parts = specifier.split("/");
  const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
  return name !== undefined && PACKAGE_NAME.test(name) ? name : undefined;
}

function dependencyVersions(packageJson: unknown): Map<string, string> {
  const versions = new Map<string, string>();
  if (typeof packageJson !== "object" || packageJson === null) return versions;
  const { dependencies } = packageJson as Record<string, unknown>;
  if (typeof dependencies !== "object" || dependencies === null) return versions;
  for (const [name, range] of Object.entries(dependencies as Record<string, unknown>)) {
    if (!PACKAGE_NAME.test(name)) continue;
    const version = typeof range === "string" ? range.trim().replace(/^[\^~>=<v\s]+/, "") : "";
    versions.set(name, VERSION.test(version) ? version : "");
  }
  return versions;
}

/**
 * Import-map entries for the packages a project uses, at the versions its package.json gives.
 * With React pinned, every other package is asked to use that same React, so hooks work.
 */
export function importMapOf(
  packageJson: unknown,
  specifiers: readonly string[],
): Record<string, string> {
  const versions = dependencyVersions(packageJson);
  const names = new Set<string>(versions.keys());
  for (const specifier of specifiers) {
    const name = packageOf(specifier);
    if (name !== undefined) names.add(name);
  }
  const reactVersion = versions.get("react") ?? "";
  const map: Record<string, string> = {};
  for (const name of names) {
    const version = versions.get(name) ?? "";
    const base = `${CDN}${name}${version === "" ? "" : `@${version}`}`;
    const query = reactVersion !== "" && name !== "react" ? `?deps=react@${reactVersion}` : "";
    map[name] = `${base}${query}`;
    map[`${name}/`] = `${base}/`;
    if (query === "") continue;
    for (const specifier of specifiers) {
      if (packageOf(specifier) === name && specifier !== name) {
        map[specifier] = `${base}${specifier.slice(name.length)}${query}`;
      }
    }
  }
  return map;
}

const dataUrl = (type: string, text: string): string =>
  `data:${type};charset=utf-8,${encodeURIComponent(text)}`;

const jsDataUrl = (code: string): string => dataUrl("text/javascript", code);

// Inside a <script> or <style>, a closing tag in the text would end the element early.
const escapeEndTag = (text: string, tag: "script" | "style"): string =>
  text.replace(new RegExp(`</(${tag})`, "gi"), "<\\/$1");

// A sandboxed page has no origin, so storage throws: an in-memory stand-in keeps apps working.
const STORAGE_SHIM = `(function () {
  function memory() {
    var items = new Map();
    return {
      get length() { return items.size; },
      key: function (i) { var k = Array.from(items.keys())[i]; return k === undefined ? null : k; },
      getItem: function (k) { k = String(k); return items.has(k) ? items.get(k) : null; },
      setItem: function (k, v) { items.set(String(k), String(v)); },
      removeItem: function (k) { items.delete(String(k)); },
      clear: function () { items.clear(); }
    };
  }
  ["localStorage", "sessionStorage"].forEach(function (name) {
    try { window[name].getItem("probe"); } catch (error) {
      try { Object.defineProperty(window, name, { value: memory(), configurable: true }); } catch (ignored) {}
    }
  });
})();`;

// The preview's scroll bars match the app's own: slim, round, without arrow buttons, on the app's
// dark surface. The track is painted, not transparent: many apps colour an inner element and leave
// the page white, which a clear track would show. Before the app's own styles, so an app that
// styles its scroll bars still wins.
const PREVIEW_SCROLLBARS =
  "::-webkit-scrollbar{width:10px;height:10px}" +
  "::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:#111110}" +
  "::-webkit-scrollbar-thumb{border:3px solid transparent;border-radius:999px;" +
  "background:#34332f padding-box}" +
  "::-webkit-scrollbar-thumb:hover{background-color:#77746b}" +
  "::-webkit-scrollbar-button{display:none;width:0;height:0}" +
  "@supports not selector(::-webkit-scrollbar){*{scrollbar-width:thin;scrollbar-color:#34332f #111110}}";

// Errors go to the builder, which shows them and can pay a step to fix them.
const ERROR_BRIDGE = `(function () {
  function post(kind, message) {
    try { parent.postMessage({ source: "${PREVIEW_MESSAGE_SOURCE}", kind: kind, message: String(message).slice(0, 2000) }, "*"); } catch (ignored) {}
  }
  // Browser extensions (wallets such as MetaMask) run their own code in every frame: their errors
  // are not the app's, and a fix step could do nothing about them.
  function isExtension(text) {
    return /-extension:\\/\\/|MetaMask|ethereum/i.test(String(text || ""));
  }
  function where(file, line) {
    if (!file || file.indexOf("data:") === 0) return "";
    return " (" + String(file).split("/").pop().slice(0, 60) + ":" + line + ")";
  }
  window.addEventListener("error", function (event) {
    var target = event.target;
    if (target && target !== window && (target.src || target.href)) {
      post("error", "Could not load " + String(target.src || target.href).slice(0, 200));
      return;
    }
    if (isExtension(event.filename) || isExtension(event.message) || isExtension(event.error && event.error.stack)) return;
    post("error", (event.message || "Error") + where(event.filename, event.lineno));
  }, true);
  window.addEventListener("unhandledrejection", function (event) {
    var reason = event.reason;
    if (isExtension(reason && reason.stack) || isExtension(reason && reason.message) || isExtension(reason)) return;
    post("error", "Unhandled promise rejection: " + (reason && reason.message ? reason.message : reason));
  });
  var original = console.error;
  console.error = function () {
    var text = Array.prototype.map.call(arguments, String).join(" ");
    if (!isExtension(text)) post("error", text);
    return original.apply(console, arguments);
  };
  window.addEventListener("load", function () { post("loaded", ""); });
})();`;

const ATTRIBUTE = (name: string): RegExp => new RegExp(`\\b${name}\\s*=\\s*(["'])([^"']*)\\1`, "i");

const attributeOf = (tag: string, name: string): string | undefined =>
  ATTRIBUTE(name).exec(tag)?.[2];

const STYLE_LINK = /<link\b[^>]*>/gi;
const SCRIPT_ELEMENT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const ASSET_ATTRIBUTE = /\b(src|href)\s*=\s*(["'])([^"']+)\2/gi;
const IMPORT_MAP_ELEMENT =
  /<script\b[^>]*type\s*=\s*["']importmap["'][^>]*>([\s\S]*?)<\/script\s*>/i;

export function bundleProject(
  files: ProjectFiles,
  options: { readonly isPreview: boolean },
): Bundle {
  const problems: string[] = [];
  const bareSpecifiers = new Set<string>();
  const projectModules: Record<string, string> = {};

  // The import-map name of a project file a module imports, or undefined if none can be given.
  const linkFile = (fromFile: string, specifier: string): string | undefined => {
    const named = resolvePath(fromFile, specifier.split(/[?#]/)[0] ?? specifier);
    const target =
      named === undefined
        ? undefined
        : IMPLIED.map((ending) => `${named}${ending}`).find((path) => files[path] !== undefined);
    const content = target === undefined ? undefined : files[target];
    if (target === undefined || content === undefined) {
      problems.push(`${fromFile} imports ${specifier}, which the project does not have.`);
      return undefined;
    }
    const key = `${PROJECT_PREFIX}${target}`;
    if (Object.hasOwn(projectModules, key)) return key;
    // Claimed before the module is made, so modules that import each other link once each.
    projectModules[key] = "";
    projectModules[key] = jsDataUrl(moduleFor(target, content));
    return key;
  };

  const linkImports = (fromFile: string, code: string): string =>
    rewriteImports(code, (specifier) => {
      if (isUrl(specifier)) return specifier;
      if (!isRelative(specifier)) {
        bareSpecifiers.add(specifier);
        return specifier;
      }
      return linkFile(fromFile, specifier) ?? specifier;
    });

  function moduleFor(path: string, content: string): string {
    if (CODE_FILE.test(path)) {
      let code: string;
      try {
        code = transpile(path, content);
      } catch (error) {
        // Shown in the preview and sent to a fix step, like any error the app would throw.
        const reason = error instanceof Error ? error.message : "it could not be read";
        problems.push(`${path}: ${reason}`);
        return `throw new SyntaxError(${JSON.stringify(`${path}: ${reason}`)});`;
      }
      return linkImports(path, code);
    }
    if (path.endsWith(".css")) {
      return `const style = document.createElement("style");\nstyle.textContent = ${JSON.stringify(content)};\ndocument.head.append(style);\nexport default style;`;
    }
    if (path.endsWith(".json")) {
      try {
        JSON.parse(content);
        return `export default ${content.trim()};`;
      } catch {
        problems.push(`${path} is not valid JSON.`);
        return "export default undefined;";
      }
    }
    if (path.endsWith(".svg"))
      return `export default ${JSON.stringify(dataUrl("image/svg+xml", content))};`;
    return `export default ${JSON.stringify(content)};`;
  }

  const entryPath = files[ENTRY_FILE] !== undefined ? ENTRY_FILE : undefined;
  let html = entryPath === undefined ? undefined : files[entryPath];
  if (html === undefined) {
    problems.push("The project has no index.html: a plain page was made for it.");
    const script = orderedPaths(files).find((path) => CODE_FILE.test(path));
    html = `<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>${
      script === undefined ? "" : `<script type="module" src="${script}"></script>`
    }</body></html>`;
  }
  const from = entryPath ?? ENTRY_FILE;

  // Stylesheets of the project are inlined; others are left to load.
  html = html.replace(STYLE_LINK, (tag) => {
    const href = attributeOf(tag, "href");
    const rel = attributeOf(tag, "rel") ?? "";
    if (href === undefined || !/stylesheet/i.test(rel) || isUrl(href)) return tag;
    const path = resolvePath(from, href);
    const css = path === undefined ? undefined : files[path];
    if (css === undefined) {
      problems.push(`index.html links ${href}, which the project does not have.`);
      return tag;
    }
    return `<style>\n${escapeEndTag(css.trimEnd(), "style")}\n</style>`;
  });

  let pageImportMap: Record<string, string> = {};
  html = html.replace(IMPORT_MAP_ELEMENT, (_tag, json: string) => {
    try {
      const parsed: unknown = JSON.parse(json);
      const imports =
        typeof parsed === "object" && parsed !== null
          ? (parsed as Record<string, unknown>).imports
          : undefined;
      if (typeof imports === "object" && imports !== null) {
        pageImportMap = Object.fromEntries(
          Object.entries(imports as Record<string, unknown>).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        );
      }
    } catch {
      problems.push("index.html has an import map that is not valid JSON.");
    }
    return "";
  });

  html = html.replace(SCRIPT_ELEMENT, (tag, attributes: string, body: string) => {
    const src = attributeOf(attributes, "src");
    const isModule = /module/i.test(attributeOf(attributes, "type") ?? "");
    if (src === undefined) {
      return isModule ? `<script type="module">${linkImports(from, body)}</script>` : tag;
    }
    if (isUrl(src)) return tag;
    const path = resolvePath(from, src);
    const code = path === undefined ? undefined : files[path];
    if (path === undefined || code === undefined) {
      problems.push(`index.html loads ${src}, which the project does not have.`);
      return tag;
    }
    if (isModule) {
      const key = linkFile(from, `/${path}`);
      return key === undefined ? tag : `<script type="module">import "${key}";</script>`;
    }
    return `<script>\n${escapeEndTag(code, "script")}\n</script>`;
  });

  // Images and other files the page names directly are given as data URLs.
  html = html.replace(ASSET_ATTRIBUTE, (match, name: string, quote: string, value: string) => {
    if (isUrl(value) || value.startsWith("#")) return match;
    const path = resolvePath(from, value);
    const content = path === undefined ? undefined : files[path];
    if (path === undefined || content === undefined || !path.endsWith(".svg")) return match;
    return `${name}=${quote}${dataUrl("image/svg+xml", content)}${quote}`;
  });

  let packageJson: unknown;
  if (files["package.json"] !== undefined) {
    try {
      packageJson = JSON.parse(files["package.json"]);
    } catch {
      problems.push("package.json is not valid JSON: its versions are not used.");
    }
  }
  const imports = {
    ...importMapOf(packageJson, [...bareSpecifiers]),
    ...projectModules,
    ...pageImportMap,
  };
  const head = [
    `<script>${STORAGE_SHIM}</script>`,
    ...(options.isPreview
      ? [`<script>${ERROR_BRIDGE}</script>`, `<style>${PREVIEW_SCROLLBARS}</style>`]
      : []),
    `<script type="importmap">${escapeEndTag(JSON.stringify({ imports }), "script")}</script>`,
  ].join("\n");
  return { html: withHead(html, head), problems };
}

// Before anything else in <head>, so the stand-in and the map exist before any script runs.
function withHead(html: string, head: string): string {
  const headTag = /<head\b[^>]*>/i.exec(html);
  if (headTag !== null) {
    const at = headTag.index + headTag[0].length;
    return `${html.slice(0, at)}\n${head}${html.slice(at)}`;
  }
  const htmlTag = /<html\b[^>]*>/i.exec(html);
  if (htmlTag !== null) {
    const at = htmlTag.index + htmlTag[0].length;
    return `${html.slice(0, at)}<head>\n${head}</head>${html.slice(at)}`;
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  const at = doctype === null ? 0 : doctype[0].length;
  return `${html.slice(0, at)}<head>\n${head}</head>${html.slice(at)}`;
}
