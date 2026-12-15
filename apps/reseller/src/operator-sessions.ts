// Signing in to the dashboard: the operator token, typed once into a form, opens a session kept in
// memory and named by a random cookie. Restarting the kit signs everyone out.

export type OperatorSessions = {
  /** A new session's id, to set as the cookie. */
  readonly create: () => string;
  readonly isValid: (id: string | undefined) => boolean;
  readonly end: (id: string | undefined) => void;
};

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const SESSION_COOKIE = "paya_operator";

export function createOperatorSessions(options: {
  readonly now: () => number;
  readonly randomId: () => string;
  readonly ttlMs?: number;
}): OperatorSessions {
  const ttlMs = options.ttlMs ?? SESSION_TTL_MS;
  const sessions = new Map<string, number>();
  const prune = (nowMs: number): void => {
    for (const [id, expiresAtMs] of sessions) if (expiresAtMs <= nowMs) sessions.delete(id);
  };
  return {
    create() {
      const nowMs = options.now();
      prune(nowMs);
      const id = options.randomId();
      sessions.set(id, nowMs + ttlMs);
      return id;
    },
    isValid(id) {
      if (id === undefined || id === "") return false;
      const expiresAtMs = sessions.get(id);
      return expiresAtMs !== undefined && expiresAtMs > options.now();
    },
    end(id) {
      if (id !== undefined) sessions.delete(id);
    },
  };
}

export type LoginThrottle = {
  /** False once this client failed too often lately: it waits before trying again. */
  readonly isAllowed: (client: string) => boolean;
  readonly failed: (client: string) => void;
  readonly succeeded: (client: string) => void;
};

export const LOGIN_FAILURES_MAX = 10;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export function createLoginThrottle(options: {
  readonly now: () => number;
  readonly max?: number;
  readonly windowMs?: number;
}): LoginThrottle {
  const max = options.max ?? LOGIN_FAILURES_MAX;
  const windowMs = options.windowMs ?? LOGIN_WINDOW_MS;
  const failures = new Map<string, number[]>();
  const recent = (client: string): number[] => {
    const since = options.now() - windowMs;
    const kept = (failures.get(client) ?? []).filter((atMs) => atMs > since);
    if (kept.length === 0) failures.delete(client);
    else failures.set(client, kept);
    return kept;
  };
  return {
    isAllowed: (client) => recent(client).length < max,
    failed(client) {
      failures.set(client, [...recent(client), options.now()]);
    },
    succeeded(client) {
      failures.delete(client);
    },
  };
}

/** The value of one cookie in a Cookie header, or undefined. */
export function cookieValue(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}
