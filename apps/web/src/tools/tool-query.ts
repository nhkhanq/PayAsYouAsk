// What a tool reads from a message: its first link, or the message as a search without its links.
export const QUERY_MAX_CHARS = 500;
const URL_IN_TEXT = /https?:\/\/[^\s<>()"']+/i;

/** The first link in a message, for a tool that reads a page. */
export const urlIn = (text: string): string => URL_IN_TEXT.exec(text)?.[0] ?? "";

/** A message as a search: without its links. */
export function queryIn(text: string): string {
  return text.replace(URL_IN_TEXT, "").replace(/\s+/g, " ").trim().slice(0, QUERY_MAX_CHARS);
}
