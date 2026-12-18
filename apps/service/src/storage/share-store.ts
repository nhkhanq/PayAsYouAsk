// A page is someone's own code: serve it only under a sandbox that gives it no origin.
import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const SHARE_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

export type ShareLimits = {
  readonly maxBytes: number;
  readonly ttlMs: number;
  /** A new page is refused past it. */
  readonly maxShares: number;
  /** Every page is also kept in memory, so together they stay under it. */
  readonly maxTotalBytes: number;
  readonly perClientPerHour: number;
};

export const DEFAULT_SHARE_LIMITS: ShareLimits = {
  maxBytes: 512 * 1024,
  ttlMs: 7 * 24 * 3_600_000,
  maxShares: 2000,
  maxTotalBytes: 128 * 1024 * 1024,
  perClientPerHour: 20,
};

export type StoredShare = {
  readonly id: string;
  readonly html: string;
  readonly expiresAtMs: number;
};

export type ShareFiles = {
  readonly load: () => readonly StoredShare[];
  readonly save: (share: StoredShare) => void;
  readonly remove: (id: string) => void;
};

export type ShareRefusalCode = "SHARE_TOO_LARGE" | "SHARE_RATE_LIMITED" | "SHARE_STORE_FULL";

export type SharePutResult =
  | { readonly ok: { readonly id: string; readonly expiresAtMs: number } }
  | { readonly refuse: ShareRefusalCode };

export type ShareStore = {
  /** Why `put` would refuse this page now, without keeping anything. */
  readonly refusalOf: (html: string, client: string | undefined) => ShareRefusalCode | undefined;
  readonly put: (html: string, client: string | undefined) => SharePutResult;
  readonly get: (id: string) => StoredShare | undefined;
};

const HOUR_MS = 3_600_000;
const MAX_TRACKED_CLIENTS = 10_000;

export function createShareStore(options: {
  readonly limits: ShareLimits;
  readonly now: () => number;
  /** 22 characters of [A-Za-z0-9_-], drawn at random. */
  readonly randomId: () => string;
  readonly files: ShareFiles;
}): ShareStore {
  const { limits, now, files } = options;
  const shares = new Map<string, StoredShare>();
  const clients = new Map<string, number[]>();
  let totalBytes = 0;
  const keep = (share: StoredShare): void => {
    shares.set(share.id, share);
    totalBytes += Buffer.byteLength(share.html);
  };
  for (const share of files.load()) {
    if (share.expiresAtMs > now() && SHARE_ID_PATTERN.test(share.id)) keep(share);
  }

  const forget = (id: string): void => {
    const share = shares.get(id);
    if (share !== undefined) totalBytes -= Buffer.byteLength(share.html);
    shares.delete(id);
    files.remove(id);
  };

  const dropExpired = (): void => {
    const nowMs = now();
    for (const share of [...shares.values()]) if (share.expiresAtMs <= nowMs) forget(share.id);
  };

  const recentOf = (client: string): number[] => {
    const since = now() - HOUR_MS;
    const recent = (clients.get(client) ?? []).filter((atMs) => atMs > since);
    if (clients.size > MAX_TRACKED_CLIENTS) clients.clear();
    clients.set(client, recent);
    return recent;
  };

  const refusalOf = (html: string, client: string | undefined): ShareRefusalCode | undefined => {
    const sizeBytes = Buffer.byteLength(html);
    if (sizeBytes > limits.maxBytes) return "SHARE_TOO_LARGE";
    if (recentOf(client ?? "unknown").length >= limits.perClientPerHour) {
      return "SHARE_RATE_LIMITED";
    }
    dropExpired();
    const isFull = shares.size >= limits.maxShares || totalBytes + sizeBytes > limits.maxTotalBytes;
    return isFull ? "SHARE_STORE_FULL" : undefined;
  };

  return {
    refusalOf,
    put(html, client) {
      const refuse = refusalOf(html, client);
      if (refuse !== undefined) return { refuse };
      const share = { id: options.randomId(), html, expiresAtMs: now() + limits.ttlMs };
      files.save(share);
      keep(share);
      recentOf(client ?? "unknown").push(now());
      return { ok: { id: share.id, expiresAtMs: share.expiresAtMs } };
    },
    get(id) {
      const share = shares.get(id);
      if (share === undefined) return undefined;
      if (share.expiresAtMs > now()) return share;
      forget(id);
      return undefined;
    },
  };
}

const isStoredShare = (value: unknown): value is StoredShare => {
  if (typeof value !== "object" || value === null) return false;
  const { id, html, expiresAtMs } = value as Record<string, unknown>;
  return (
    typeof id === "string" &&
    SHARE_ID_PATTERN.test(id) &&
    typeof html === "string" &&
    typeof expiresAtMs === "number"
  );
};

/** A file that cannot be read is skipped, never fatal. */
export function createShareFiles(dir: string): ShareFiles {
  const pathOf = (id: string): string => join(dir, `${id}.json`);
  return {
    load() {
      const loaded: StoredShare[] = [];
      for (const name of readdirSync(dir)) {
        if (!name.endsWith(".json")) continue;
        try {
          const parsed: unknown = JSON.parse(readFileSync(join(dir, name), "utf8"));
          if (isStoredShare(parsed) && name === `${parsed.id}.json`) loaded.push(parsed);
        } catch {
          // A broken file only loses that one shared page.
        }
      }
      return loaded;
    },
    save(share) {
      const temporary = `${pathOf(share.id)}.tmp`;
      writeFileSync(temporary, JSON.stringify(share));
      renameSync(temporary, pathOf(share.id));
    },
    remove(id) {
      rmSync(pathOf(id), { force: true });
    },
  };
}

export const MEMORY_SHARE_FILES: ShareFiles = {
  load: () => [],
  save: () => undefined,
  remove: () => undefined,
};
