import { DOCUMENT_SUFFIX } from "#src/chat/chat-models.ts";
import type { QuoteEntry, QuoteTable } from "#src/pricing/quote.ts";

export const AUTO_MODEL = "auto";
/** Auto for a long document: it picks the same way among the document variants. */
export const AUTO_DOCUMENT_MODEL = `${AUTO_MODEL}${DOCUMENT_SUFFIX}`;

// Cheapest first within each tier. A light prompt goes to a small fast model; code, maths,
// analysis or a long prompt goes to a stronger one. Only offered models are picked.
export const LIGHT_MODELS = ["deepseek-v4.1-flash", "claude-haiku-5.5", "gpt-5.6-luna"] as const;
export const STRONG_MODELS = ["deepseek-v4-pro", "gemini-3.8-flash", "gpt-5.4-mini"] as const;

const STRONG_PROMPT_CHARS = 1200;
const STRONG_HINT =
  /```|\b(code|function|debug|bug|error|stack trace|sql|regex|algorithm|prove|proof|math|equation|calculate|derive|analy[sz]e|compare|step by step|refactor|architecture)\b/i;

export const isStrongPrompt = (prompt: string): boolean =>
  prompt.length > STRONG_PROMPT_CHARS || STRONG_HINT.test(prompt);

export type AutoModel = {
  /** The model a prompt is sent to; the same prompt gets the same model while prices stand. */
  readonly resolve: (prompt: string, preferred?: string) => string | undefined;
  /** What `auto` is listed at: the dearest model it may pick, so a shown quote is never exceeded. */
  readonly ceiling: () => QuoteEntry | undefined;
};

export function createAutoModel(prices: QuoteTable, suffix = ""): AutoModel {
  const offered = (names: readonly string[]): string[] =>
    names.map((name) => `${name}${suffix}`).filter((name) => prices.has(name));
  const cheapest = (names: readonly string[]): string | undefined => {
    let best: { name: string; price: bigint } | undefined;
    for (const name of names) {
      const price = prices.get(name)?.priceUsdMicros;
      if (price !== undefined && (best === undefined || price < best.price)) best = { name, price };
    }
    return best?.name;
  };
  return {
    resolve(prompt, preferred) {
      const tier = offered(isStrongPrompt(prompt) ? STRONG_MODELS : LIGHT_MODELS);
      if (preferred !== undefined && tier.includes(preferred)) return preferred;
      return cheapest(tier) ?? cheapest(offered([...LIGHT_MODELS, ...STRONG_MODELS]));
    },
    ceiling() {
      let dearest: QuoteEntry | undefined;
      for (const name of offered([...LIGHT_MODELS, ...STRONG_MODELS])) {
        const entry = prices.get(name);
        if (
          entry !== undefined &&
          (dearest === undefined || entry.priceUsdMicros > dearest.priceUsdMicros)
        ) {
          dearest = entry;
        }
      }
      return dearest;
    },
  };
}

/** The price table with `auto` (or another alias) listed at its ceiling, for the quote list only. */
export function withAutoQuote(
  prices: QuoteTable,
  auto: AutoModel,
  alias: string = AUTO_MODEL,
): QuoteTable {
  const entries = (): [string, QuoteEntry][] => {
    const ceiling = auto.ceiling();
    return [
      ...(ceiling === undefined ? [] : [[alias, ceiling] as [string, QuoteEntry]]),
      ...prices,
    ];
  };
  const view: QuoteTable = {
    get: (name) => (name === alias ? auto.ceiling() : prices.get(name)),
    has: (name) => (name === alias ? auto.ceiling() !== undefined : prices.has(name)),
    get size() {
      return entries().length;
    },
    forEach: (callback) => {
      for (const [name, entry] of entries()) callback(entry, name, view);
    },
    entries: () => entries().values(),
    keys: () =>
      entries()
        .map(([name]) => name)
        .values(),
    values: () =>
      entries()
        .map(([, entry]) => entry)
        .values(),
    [Symbol.iterator]: () => entries().values(),
  };
  return view;
}
