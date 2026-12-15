export const QUERY_MAX_CHARS = 500;
const URL_IN_TEXT = /https?:\/\/[^\s<>()"']+/i;

export const urlIn = (text: string): string => URL_IN_TEXT.exec(text)?.[0] ?? "";

export function queryIn(text: string): string {
  return text.replace(URL_IN_TEXT, "").replace(/\s+/g, " ").trim().slice(0, QUERY_MAX_CHARS);
}
