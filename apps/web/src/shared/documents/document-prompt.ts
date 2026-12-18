// Part of the paid prompt, so a reloaded chat still knows the answer is a document.
export const DOCUMENT_MARKER = "\n\n[Document mode]";

const DOCUMENT_INSTRUCTIONS =
  " Reply with the complete document only, in Markdown and in the language the user asked in: a title on " +
  'the first line starting with "# ", then sections with "## " headings, paragraphs, lists and ' +
  "tables where they help. Do not ask questions: assume what is missing and say so in one " +
  "sentence. Never say you cannot create files: the app turns this text into a Word or PDF file.";

// A document use is capped at 4096 tokens; a message at 1024. Words are kept well under each.
const LENGTH_LONG = " Write it in full, as long as the request needs, at most about 2000 words.";
const LENGTH_SHORT = " Keep it within about 500 words, so it fits in one answer.";

// Followed by a short label, shown in place of the long prompt the agent wrote.
export const AGENT_TAG = "[Agent] ";

export const isAgentPrompt = (prompt: string): boolean => prompt.startsWith(AGENT_TAG);

/** At most 200 characters of label. */
export const agentLabelLine = (label: string): string =>
  `${AGENT_TAG}${label.replace(/\s+/g, " ").trim().slice(0, 200)}\n\n`;

export const documentPrompt = (typed: string, isLong = false): string =>
  `${typed.trim()}${DOCUMENT_MARKER}${DOCUMENT_INSTRUCTIONS}${isLong ? LENGTH_LONG : LENGTH_SHORT}`;

export const isDocumentPrompt = (prompt: string): boolean => prompt.includes(DOCUMENT_MARKER);

/** Without the instructions document mode added. */
export const shownPrompt = (prompt: string): string =>
  isAgentPrompt(prompt)
    ? (prompt.slice(AGENT_TAG.length).split("\n")[0] ?? "")
    : (prompt.split(DOCUMENT_MARKER)[0] ?? prompt);

const TITLE_LINE = /^\s*#\s+(.+?)\s*$/m;

/** Undefined when the answer gave itself no title. */
export function splitTitle(
  answer: string,
): { readonly title: string; readonly body: string } | undefined {
  const match = TITLE_LINE.exec(answer);
  const title = match?.[1]?.replace(/\*\*/g, "").trim();
  if (match === null || title === undefined || title === "") return undefined;
  return { title, body: answer.replace(TITLE_LINE, "").trim() };
}
