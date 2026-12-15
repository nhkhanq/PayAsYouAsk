// An app the builder makes: a few text files that run in the browser as they are. Models write
// and change them in one plain format, read here line by line.

export type ProjectFiles = Readonly<Record<string, string>>;

export type FileChange =
  | { readonly kind: "write"; readonly path: string; readonly content: string }
  | { readonly kind: "delete"; readonly path: string };

export type ParsedFiles = {
  readonly changes: readonly FileChange[];
  /** False when the answer stopped inside a file: that file is left out. */
  readonly isComplete: boolean;
  /** The file the answer stopped inside, as far as it got: a next step can continue it. */
  readonly partial?: { readonly path: string; readonly content: string };
  /** What the model wrote outside the files. */
  readonly notes: string;
  /** Paths given that a project cannot hold. */
  readonly rejected: readonly string[];
};

export const ENTRY_FILE = "index.html";
export const MAX_PROJECT_FILES = 12;
export const MAX_PROJECT_BYTES = 256 * 1024;
const MAX_PATH_LENGTH = 100;

// Lowercase-insensitive names, folders allowed, no hidden parts, and only kinds a page can use.
const SEGMENT = "[A-Za-z0-9_][A-Za-z0-9_.-]*";
const PATH_PATTERN = new RegExp(
  `^(?:${SEGMENT}/)*${SEGMENT}\\.(?:html|css|js|mjs|jsx|ts|tsx|json|svg|md|txt)$`,
);

/** The project path a model meant, or undefined when a project cannot hold it. */
export function normalizePath(raw: string): string | undefined {
  const path = raw.trim().replace(/^\.\//, "").replace(/^\//, "");
  if (path.length === 0 || path.length > MAX_PATH_LENGTH) return undefined;
  if (path.split("/").some((part) => part === ".." || part === ".")) return undefined;
  return PATH_PATTERN.test(path) ? path : undefined;
}

// The closing dashes are optional: models drop them now and then.
const FILE_START = /^\s*-{3}\s*FILE:\s*(.+?)\s*(?:-{3})?\s*$/;
// Models sometimes drop the closing dashes of the last marker: `--- END FILE` still closes it.
const FILE_END = /^\s*-{3}\s*END FILE\b.*$/;
const FILE_DELETE = /^\s*-{3}\s*DELETE:\s*(.+?)\s*(?:-{3})?\s*$/;
const FENCE = /^\s*```/;

// A model sometimes wraps a file in a code fence inside the markers.
function unfenced(lines: readonly string[]): readonly string[] {
  const first = lines.findIndex((line) => line.trim() !== "");
  let last = lines.length - 1;
  while (last >= 0 && lines[last]?.trim() === "") last -= 1;
  if (first === -1 || first >= last) return lines;
  const isFenced = FENCE.test(lines[first] ?? "") && /^\s*```\s*$/.test(lines[last] ?? "");
  return isFenced ? lines.slice(first + 1, last) : lines;
}

const contentOf = (lines: readonly string[]): string => {
  const kept = unfenced(lines);
  return kept.length === 0 ? "" : `${kept.join("\n")}\n`;
};

export function parseFileBlocks(text: string): ParsedFiles {
  const changes: FileChange[] = [];
  const rejected: string[] = [];
  const notes: string[] = [];
  let open:
    { readonly path: string | undefined; readonly raw: string; lines: string[] } | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (open !== undefined) {
      if (FILE_END.test(line)) {
        if (open.path === undefined) rejected.push(open.raw);
        else changes.push({ kind: "write", path: open.path, content: contentOf(open.lines) });
        open = undefined;
      } else {
        open.lines.push(line);
      }
      continue;
    }
    const start = FILE_START.exec(line);
    if (start?.[1] !== undefined) {
      open = { path: normalizePath(start[1]), raw: start[1], lines: [] };
      continue;
    }
    const deletion = FILE_DELETE.exec(line);
    if (deletion?.[1] !== undefined) {
      const path = normalizePath(deletion[1]);
      if (path === undefined) rejected.push(deletion[1]);
      else changes.push({ kind: "delete", path });
      continue;
    }
    if (line.trim() !== "" && !FENCE.test(line)) notes.push(line.trim());
  }
  const partial =
    open?.path === undefined ? undefined : { path: open.path, content: open.lines.join("\n") };
  return {
    changes,
    isComplete: open === undefined,
    notes: notes.join("\n"),
    rejected,
    ...(partial === undefined ? {} : { partial }),
  };
}

const encoder = new TextEncoder();
const bytesOf = (text: string): number => encoder.encode(text).length;

export function projectBytes(files: ProjectFiles): number {
  return Object.values(files).reduce((sum, content) => sum + bytesOf(content), 0);
}

/** The files after the changes; a change past the file or size cap is refused, not applied. */
export function applyChanges(
  files: ProjectFiles,
  changes: readonly FileChange[],
): { readonly files: ProjectFiles; readonly refused: readonly string[] } {
  const next = new Map(Object.entries(files));
  const refused: string[] = [];
  const sizeOf = (): number => projectBytes(Object.fromEntries(next));
  for (const change of changes) {
    if (change.kind === "delete") {
      next.delete(change.path);
      continue;
    }
    const isNew = !next.has(change.path);
    if (isNew && next.size >= MAX_PROJECT_FILES) {
      refused.push(change.path);
      continue;
    }
    const previous = next.get(change.path);
    next.set(change.path, change.content);
    if (sizeOf() > MAX_PROJECT_BYTES) {
      if (previous === undefined) next.delete(change.path);
      else next.set(change.path, previous);
      refused.push(change.path);
    }
  }
  return { files: Object.fromEntries(next), refused };
}

/** The entry page first, then the rest by name: the order prompts and file lists use. */
export function orderedPaths(files: ProjectFiles): string[] {
  return Object.keys(files).sort((a, b) => {
    if (a === ENTRY_FILE) return -1;
    if (b === ENTRY_FILE) return 1;
    return a.localeCompare(b);
  });
}

export function formatFile(path: string, content: string): string {
  const body = content.endsWith("\n") ? content : `${content}\n`;
  return `--- FILE: ${path} ---\n${body}--- END FILE ---\n`;
}

/** Files in the format models write them in. */
export function formatFiles(files: ProjectFiles): string {
  return orderedPaths(files)
    .map((path) => formatFile(path, files[path] ?? ""))
    .join("");
}
