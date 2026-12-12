export const MODERATION_CATEGORIES = [
  "sexual",
  "hate",
  "harassment",
  "self-harm",
  "violence",
  "illicit",
  "other",
] as const;
export type ModerationCategory = (typeof MODERATION_CATEGORIES)[number];

export type ModerationResult =
  | { readonly allow: true }
  | { readonly refuse: "CONTENT_REFUSED"; readonly category: ModerationCategory };

/** Throws `ModerationUnavailableError` when no verdict could be read. */
export type Moderation = (prompt: string) => Promise<ModerationResult>;

/** Its message is fixed text: never the provider's body, the prompt or the key. */
export class ModerationUnavailableError extends Error {
  override readonly name = "ModerationUnavailableError";
  readonly code = "MODERATION_UNAVAILABLE";
  readonly httpStatus: number | undefined;

  constructor(options: { httpStatus?: number; cause?: unknown } = {}) {
    super(
      options.httpStatus === undefined
        ? "moderation unavailable"
        : `moderation unavailable (HTTP ${String(options.httpStatus)})`,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.httpStatus = options.httpStatus;
  }
}

export const MODERATION_MODEL = "omni-moderation-latest";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

// A provider category such as `self-harm/intent` is named by its family; unknown ones are `other`.
function categoryOf(providerCategory: string): ModerationCategory {
  const family = providerCategory.split("/")[0];
  return MODERATION_CATEGORIES.find((category) => category === family) ?? "other";
}

// The OpenAI moderation answer: `results[0].flagged` and `results[0].categories`. Checked against
// the provider's public API reference, not against a local primary source.
function readVerdict(body: unknown): ModerationResult {
  const results: unknown = isRecord(body) ? body.results : undefined;
  const result: unknown = Array.isArray(results) ? (results as unknown[])[0] : undefined;
  if (!isRecord(result) || typeof result.flagged !== "boolean") {
    throw new ModerationUnavailableError();
  }
  if (!result.flagged) return { allow: true };
  const categories = isRecord(result.categories) ? result.categories : {};
  const flagged = Object.keys(categories).filter((name) => categories[name] === true);
  const named = flagged.map(categoryOf).find((category) => category !== "other");
  return { refuse: "CONTENT_REFUSED", category: named ?? "other" };
}

export function createOpenAiCompatibleModeration(options: {
  readonly baseUrl: string;
  readonly providerApiKey: string;
  readonly fetch: typeof fetch;
  readonly timeoutMs: number;
}): Moderation {
  const { baseUrl, providerApiKey, timeoutMs } = options;
  return async (prompt) => {
    let body: unknown;
    try {
      const response = await options.fetch(`${baseUrl}/moderations`, {
        method: "POST",
        // A redirect could carry the key somewhere the operator did not configure.
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          authorization: `Bearer ${providerApiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ model: MODERATION_MODEL, input: prompt }),
      });
      if (!response.ok) throw new ModerationUnavailableError({ httpStatus: response.status });
      body = await response.json();
    } catch (error) {
      throw error instanceof ModerationUnavailableError
        ? error
        : new ModerationUnavailableError({ cause: error });
    }
    return readVerdict(body);
  };
}
