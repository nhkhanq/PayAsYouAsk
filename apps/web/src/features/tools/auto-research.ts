// A question researched before it is sent: searched on the web and its best page read, each a
// paid tool use like one picked by hand, its result attached to the message so the model answers
// from it. Any use that does not end done stops the research and stays with the runner, which
// shows it: a payment that cannot be confirmed yet is checked again, never paid twice.
import { queryIn, urlIn } from "#src/features/tools/tool-query.ts";
import { toolAttachment } from "#src/features/tools/tool-attachment.ts";
import type { ToolName, ToolOutput, ToolQuote } from "#src/features/tools/tool-client.ts";
import type { ToolRunner, ToolStatus } from "#src/features/tools/tool-run.ts";

export type ResearchSkill = Extract<ToolName, "web-search" | "summarize-page">;
export type ResearchStep = "search" | "read";

export type ResearchResult =
  | { readonly files: readonly { readonly name: string; readonly content: string }[] }
  /** A use ended other than done; the runner holds its state. */
  | { readonly stopped: Exclude<ToolStatus, "done"> };

const firstSourceUrl = (output: ToolOutput): string => {
  const sources = Array.isArray(output.sources) ? (output.sources as readonly unknown[]) : [];
  for (const source of sources) {
    if (typeof source !== "object" || source === null) continue;
    const { url } = source as Readonly<Record<string, unknown>>;
    if (typeof url === "string" && /^https?:\/\//i.test(url)) return url;
  }
  return "";
};

export async function research(input: {
  readonly runner: ToolRunner;
  readonly text: string;
  readonly skills: ReadonlySet<ResearchSkill>;
  readonly quotes: readonly ToolQuote[];
  readonly onStep: (step: ResearchStep, url?: string) => void;
}): Promise<ResearchResult> {
  const { runner, skills, quotes } = input;
  const files: { name: string; content: string }[] = [];
  const quoteOf = (name: ResearchSkill): ToolQuote | undefined =>
    skills.has(name) ? quotes.find((quote) => quote.name === name) : undefined;

  const runOne = async (
    quote: ToolQuote,
    toolInput: Readonly<Record<string, string>>,
  ): Promise<ToolOutput | Exclude<ToolStatus, "done">> => {
    await runner.run(quote, toolInput);
    const state = runner.getState();
    if (state.status !== "done" || state.output === undefined) {
      return state.status === "done" ? "paid-refused" : state.status;
    }
    const { output } = state;
    const { fileName, content } = toolAttachment(quote.name, output);
    files.push({ name: fileName, content });
    runner.reset();
    return output;
  };

  let pageUrl = urlIn(input.text);
  const search = quoteOf("web-search");
  const query = queryIn(input.text);
  if (search !== undefined && query !== "") {
    input.onStep("search");
    const output = await runOne(search, { query });
    if (typeof output === "string") return { stopped: output };
    if (pageUrl === "") pageUrl = firstSourceUrl(output);
  }
  const summarize = quoteOf("summarize-page");
  if (summarize !== undefined && pageUrl !== "") {
    input.onStep("read", pageUrl);
    const output = await runOne(summarize, { url: pageUrl });
    if (typeof output === "string") return { stopped: output };
  }
  return { files };
}
