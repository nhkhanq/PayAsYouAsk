// A tool's result, made into a file attached to the next message: the user sees and pays for exactly
// what the model reads, as with a file picked from the device.
import { promptByteLength } from "@payasyouask/core";
import type { ToolName, ToolOutput } from "#src/features/tools/tool-client.ts";

/** A page's text is cut to this, leaving room in the message for the question and the context. */
export const PAGE_TEXT_MAX_BYTES = 1800;
export const CUT_NOTE = "\n[The page's text was cut here.]";

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

function fitted(content: string, maxBytes: number): string {
  if (promptByteLength(content) <= maxBytes) return content;
  let used = 0;
  let end = 0;
  for (const char of content) {
    used += promptByteLength(char);
    if (used > maxBytes) break;
    end += char.length;
  }
  return `${content.slice(0, end)}${CUT_NOTE}`;
}

const hostOf = (url: string | undefined): string => {
  try {
    return url === undefined ? "page" : new URL(url).hostname;
  } catch {
    return "page";
  }
};

function searchAttachment(output: ToolOutput): {
  readonly fileName: string;
  readonly content: string;
} {
  const query = text(output.query) ?? "";
  const sources = Array.isArray(output.sources) ? (output.sources as readonly unknown[]) : [];
  const listed = sources.flatMap((source, at) => {
    if (typeof source !== "object" || source === null) return [];
    const entry = source as Readonly<Record<string, unknown>>;
    const url = text(entry.url);
    if (url === undefined) return [];
    const snippet = text(entry.snippet);
    return [
      `${String(at + 1)}. ${text(entry.title) ?? hostOf(url)} (${url})` +
        (snippet === undefined ? "" : `\n   ${snippet}`),
    ];
  });
  const content =
    `Web search: ${query}\n\n${text(output.answer) ?? ""}` +
    (listed.length === 0 ? "" : `\n\nSources:\n${listed.join("\n")}`);
  return { fileName: "web-search.md", content: fitted(content, PAGE_TEXT_MAX_BYTES) };
}

export function toolAttachment(
  name: ToolName,
  output: ToolOutput,
): { readonly fileName: string; readonly content: string } {
  const url = text(output.url);
  const title = text(output.title);
  const error = text(output.error);
  const head = [title === undefined ? undefined : `Title: ${title}`, `URL: ${url ?? ""}`]
    .filter((line) => line !== undefined)
    .join("\n");
  if (name === "web-search") return searchAttachment(output);
  if (name === "ckb-price") {
    const usd = text(output.usdPerCkb) ?? "?";
    const at = text(output.observedAt) ?? "";
    const simulated = output.simulated === true ? " (simulated)" : "";
    return {
      fileName: "ckb-price.txt",
      content: `1 CKB = ${usd} USD${simulated}, read at ${at}.`,
    };
  }
  if (error !== undefined) {
    return {
      fileName: `${hostOf(url)}.txt`,
      content: `${head}\nThe page could not be read: ${error}.`,
    };
  }
  if (name === "summarize-page") {
    return {
      fileName: `${hostOf(url)}-summary.md`,
      content: `${head}\n\n${text(output.summary) ?? ""}`,
    };
  }
  return {
    fileName: `${hostOf(url)}.md`,
    content: `${head}\n\n${fitted(text(output.text) ?? "", PAGE_TEXT_MAX_BYTES)}`,
  };
}
