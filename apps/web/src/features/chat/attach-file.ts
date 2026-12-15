// A text file attached to a message goes into the prompt itself, named and fenced, so the user sees
// and pays for exactly what is sent. Only text is read: a model here takes no images or PDFs.

/** Larger files are refused before they are read: no chat prompt could hold them. */
export const ATTACH_MAX_BYTES = 64 * 1024;

export const ATTACH_ACCEPT =
  ".txt,.md,.csv,.tsv,.json,.yaml,.yml,.xml,.html,.css,.js,.mjs,.ts,.tsx,.jsx,.py,.rb,.go,.rs," +
  ".java,.kt,.c,.h,.cpp,.cs,.php,.sh,.sql,.toml,.ini,.log";

const TEXT_EXTENSIONS = new Set(ATTACH_ACCEPT.split(",").map((extension) => extension.slice(1)));

export type AttachRefusal = "ATTACH_NOT_TEXT" | "ATTACH_TOO_LARGE";

export function attachRefusalOf(file: {
  readonly name: string;
  readonly size: number;
}): AttachRefusal | undefined {
  const extension = file.name.toLowerCase().split(".").at(-1) ?? "";
  if (!file.name.includes(".") || !TEXT_EXTENSIONS.has(extension)) return "ATTACH_NOT_TEXT";
  if (file.size > ATTACH_MAX_BYTES) return "ATTACH_TOO_LARGE";
  return undefined;
}

const ATTACHED = "[Attached file: ";

/** The prompt with the file added at its end, its name above it and its content fenced. */
export function withAttachedFile(prompt: string, name: string, content: string): string {
  // A fence longer than any run of backticks in the file, so the file cannot close it.
  const longest = Math.max(2, ...[...content.matchAll(/`+/g)].map((run) => run[0].length));
  const fence = "`".repeat(longest + 1);
  const label = name.replace(/[\]\n]/g, " ");
  const block = `${ATTACHED}${label}]\n${fence}\n${content.replace(/\s+$/, "")}\n${fence}`;
  return prompt.trim() === "" ? block : `${prompt.replace(/\s+$/, "")}\n\n${block}`;
}

export type AttachedFile = { readonly name: string; readonly bytes: number };

const ATTACHED_BLOCK = /(?:^|\n\n)\[Attached file: ([^\]\n]+)\]\n(`{3,})\n([\s\S]*?)\n\2(?=\n|$)/g;
const encoder = new TextEncoder();

/** What the user typed, apart from the files attached to it: shown as text and file chips. */
export function splitAttachments(prompt: string): {
  readonly text: string;
  readonly files: readonly AttachedFile[];
} {
  const files = [...prompt.matchAll(ATTACHED_BLOCK)].map((match) => ({
    name: match[1] ?? "",
    bytes: encoder.encode(match[3] ?? "").length,
  }));
  return { text: prompt.replace(ATTACHED_BLOCK, "").trim(), files };
}
