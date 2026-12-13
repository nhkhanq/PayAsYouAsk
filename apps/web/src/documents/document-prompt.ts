// Document mode in chat: what the user typed, followed by fixed instructions. The instructions
// travel inside the paid prompt, so a reloaded or saved chat still knows the answer is a document,
// and they are cut off again wherever the prompt is shown.
export const DOCUMENT_MARKER = "\n\n[Document mode]";

const DOCUMENT_INSTRUCTIONS =
  " Reply with the complete document only, in Markdown and in the user's language: a title on " +
  'the first line starting with "# ", then sections with "## " headings, paragraphs, lists and ' +
  "tables where they help. Do not ask questions: assume what is missing and say so in one " +
  "sentence. Never say you cannot create files: the app turns this text into a Word or PDF file.";

export const documentPrompt = (typed: string): string =>
  `${typed.trim()}${DOCUMENT_MARKER}${DOCUMENT_INSTRUCTIONS}`;

export const isDocumentPrompt = (prompt: string): boolean => prompt.includes(DOCUMENT_MARKER);

/** What the user typed, without the instructions document mode added. */
export const shownPrompt = (prompt: string): string => prompt.split(DOCUMENT_MARKER)[0] ?? prompt;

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
