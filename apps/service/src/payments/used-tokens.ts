import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { UsageWriter } from "#src/usage/usage-writer.ts";

export type UsedTokenStore = {
  readonly isUsed: (tokenId: string) => boolean;
  /** Atomic insert-if-absent; refuses a token past its expiry. */
  readonly claim: (tokenId: string, expiresAtMs: number, nowMs: number) => boolean;
  readonly markServed: (tokenId: string) => void;
  /** Undoes a claim that was not served, so the same token may be retried. */
  readonly release: (tokenId: string) => void;
  readonly prune: (nowMs: number) => void;
  readonly exportServed: (nowMs: number) => readonly ServedToken[];
};

export type ServedToken = { readonly tokenId: string; readonly expiresAtMs: number };

export type UsedTokensFileErrorCode = "USED_TOKENS_FILE_CORRUPT" | "USED_TOKENS_FILE_UNWRITABLE";

export class UsedTokensFileError extends Error {
  override readonly name = "UsedTokensFileError";
  readonly code: UsedTokensFileErrorCode;

  constructor(code: UsedTokensFileErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

type Entry = { readonly expiresAtMs: number; isServed: boolean };

const TOKEN_ID_PATTERN = /^[0-9a-f]{32}$/;

// Only served tokens are saved: a claim still being served stays retryable if the process dies.
export function createMemoryUsedTokenStore(
  options: {
    readonly served?: readonly ServedToken[];
    readonly persistence?: Pick<UsageWriter, "request">;
  } = {},
): UsedTokenStore {
  const { persistence } = options;
  const entries = new Map<string, Entry>(
    (options.served ?? []).map(({ tokenId, expiresAtMs }) => [
      tokenId,
      { expiresAtMs, isServed: true },
    ]),
  );
  const prune = (nowMs: number): void => {
    for (const [tokenId, entry] of entries) {
      if (entry.expiresAtMs <= nowMs) entries.delete(tokenId);
    }
  };
  return {
    isUsed: (tokenId) => entries.has(tokenId),
    claim(tokenId, expiresAtMs, nowMs) {
      // Refused before pruning: pruning would forget this very token and let it be claimed again.
      if (expiresAtMs <= nowMs) return false;
      prune(nowMs);
      if (entries.has(tokenId)) return false;
      entries.set(tokenId, { expiresAtMs, isServed: false });
      return true;
    },
    markServed(tokenId) {
      const entry = entries.get(tokenId);
      if (entry === undefined) return;
      entry.isServed = true;
      persistence?.request();
    },
    release(tokenId) {
      if (entries.get(tokenId)?.isServed === false) entries.delete(tokenId);
    },
    prune,
    exportServed: (nowMs) =>
      [...entries]
        .filter(([, entry]) => entry.isServed && entry.expiresAtMs > nowMs)
        .map(([tokenId, { expiresAtMs }]) => ({ tokenId, expiresAtMs })),
  };
}

const corrupt = (message: string, cause?: unknown): UsedTokensFileError =>
  new UsedTokensFileError("USED_TOKENS_FILE_CORRUPT", message, { cause });

function parseServed(value: unknown): ServedToken[] | undefined {
  if (typeof value !== "object" || value === null || !("served" in value)) return undefined;
  const { served } = value;
  if (typeof served !== "object" || served === null || Array.isArray(served)) return undefined;
  const tokens = Object.entries(served).map(([tokenId, expiresAtMs]: [string, unknown]) =>
    TOKEN_ID_PATTERN.test(tokenId) && Number.isSafeInteger(expiresAtMs)
      ? { tokenId, expiresAtMs: Number(expiresAtMs) }
      : undefined,
  );
  return tokens.every((token) => token !== undefined) ? tokens : undefined;
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export function loadServedTokens(path: string, nowMs: number): readonly ServedToken[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (isMissing(error)) return [];
    throw corrupt("The used tokens file cannot be read", error);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw corrupt("The used tokens file is not valid JSON", error);
  }
  const tokens = parseServed(parsed);
  if (tokens === undefined) throw corrupt("The used tokens file has an unexpected shape");
  return tokens.filter((token) => token.expiresAtMs > nowMs);
}

// A temp file then a rename, so a crash leaves the old file or the new one.
export async function saveServedTokens(
  path: string,
  tokens: readonly ServedToken[],
): Promise<void> {
  const served = Object.fromEntries(
    tokens.map(({ tokenId, expiresAtMs }) => [tokenId, expiresAtMs]),
  );
  const temp = `${path}.tmp`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(temp, JSON.stringify({ served }), "utf8");
    await rename(temp, path);
  } catch (error) {
    throw new UsedTokensFileError(
      "USED_TOKENS_FILE_UNWRITABLE",
      "The used tokens file cannot be written",
      { cause: error },
    );
  }
}
