// Document mode in chat: what the user typed, followed by fixed instructions. The instructions
// travel inside the paid prompt, so a reloaded or saved chat still knows the answer is a document,
// and they are cut off again wherever the prompt is shown.
export const DOCUMENT_MARKER = "\n\n[Document mode]";

const DOCUMENT_INSTRUCTIONS =
  " Reply with the complete document only, in Markdown and in the user's language: a title on " +
  'the first line starting with "# ", then sections with "## " headings, paragraphs, lists and ' +
  "tables where they help. Do not ask questions: assume what is missing and say so in one " +
  "sentence. Never say you cannot create files: the app turns this text into a Word or PDF file.";

// A document use is capped at 4096 tokens; a message at 1024. Words are kept well under each.
const LENGTH_LONG = " Write it in full, as long as the request needs, at most about 2000 words.";
const LENGTH_SHORT = " Keep it within about 500 words, so it fits in one answer.";

// An agent step starts with this tag and a short label, so a chat shows the label in place of the
// long prompt the agent wrote.
export const AGENT_TAG = "[Agent] ";

export const isAgentPrompt = (prompt: string): boolean => prompt.startsWith(AGENT_TAG);

/** The first line of an agent's prompt: the tag and a label of at most 200 characters. */
export const agentLabelLine = (label: string): string =>
  `${AGENT_TAG}${label.replace(/\s+/g, " ").trim().slice(0, 200)}\n\n`;

/** `isLong`: sent as a document use, with room for a long document. */
export const documentPrompt = (typed: string, isLong = false): string =>
  `${typed.trim()}${DOCUMENT_MARKER}${DOCUMENT_INSTRUCTIONS}${isLong ? LENGTH_LONG : LENGTH_SHORT}`;

export const isDocumentPrompt = (prompt: string): boolean => prompt.includes(DOCUMENT_MARKER);

/** What the user typed, without the instructions document mode added; an agent step's label. */
export const shownPrompt = (prompt: string): string =>
  isAgentPrompt(prompt)
    ? (prompt.slice(AGENT_TAG.length).split("\n")[0] ?? "")
    : (prompt.split(DOCUMENT_MARKER)[0] ?? prompt);

const TITLE_LINE = /^\s*#\s+(.+?)\s*$/m;

/** The title the answer gave itself, and the rest of it, or undefined when it gave none. */
export function splitTitle(
  answer: string,
): { readonly title: string; readonly body: string } | undefined {
  const match = TITLE_LINE.exec(answer);
  const title = match?.[1]?.replace(/\*\*/g, "").trim();
  if (match === null || title === undefined || title === "") return undefined;
  return { title, body: answer.replace(TITLE_LINE, "").trim() };
}
