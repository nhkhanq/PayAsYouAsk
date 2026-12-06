import { readRecord, type JsonRecord, type Reader } from "#src/rpc-decode.ts";
import { FiberRpcError, type FiberRpcErrorCode } from "#src/rpc-error.ts";

export const DEFAULT_RPC_TIMEOUT_MS = 10_000;
// api-reference/index.mdx:88: fnn answers a missing, revoked or insufficient Biscuit token so.
const UNAUTHORIZED_RPC_CODE = -32999;
const REDACTED = "[redacted]";

export type FiberRpcLogEntry = {
  readonly method: string;
  readonly id: number;
  readonly durationMs: number;
  readonly outcome: "ok" | "error";
  readonly errorCode?: FiberRpcErrorCode;
  readonly rpcCode?: number;
  readonly message?: string;
};
export type FiberRpcLogger = (entry: FiberRpcLogEntry) => void;

export type FiberRpcTransportOptions = {
  readonly url: string;
  readonly authToken?: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
  readonly logger?: FiberRpcLogger;
};

export type FiberRpcCall<T> = {
  readonly method: string;
  readonly params: JsonRecord;
  readonly read: Reader<T>;
  readonly secrets?: readonly string[];
};

export type FiberRpcTransport = {
  readonly call: <T>(call: FiberRpcCall<T>) => Promise<T>;
};

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(hostname);
}

function parseEndpoint(url: string, hasAuthToken: boolean): URL {
  let endpoint: URL;
  try {
    endpoint = new URL(url);
  } catch (error) {
    throw new FiberRpcError("RPC_INVALID_PARAMS", "url: expected an absolute URL", {
      cause: error,
    });
  }
  if (endpoint.protocol !== "http:" && endpoint.protocol !== "https:") {
    throw new FiberRpcError("RPC_INVALID_PARAMS", "url: expected http or https");
  }
  if (hasAuthToken && endpoint.protocol === "http:" && !isLoopbackHost(endpoint.hostname)) {
    throw new FiberRpcError(
      "RPC_INSECURE_TRANSPORT",
      "url: an auth token is sent only over https or to a loopback address",
    );
  }
  return endpoint;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function redact(text: string, secrets: readonly string[]): string {
  return secrets
    .flatMap((secret) => [secret, secret.replace(/^0x/i, "")])
    .filter((secret) => secret.length > 0)
    .reduce(
      (redacted, secret) => redacted.replace(new RegExp(escapeRegExp(secret), "gi"), REDACTED),
      text,
    );
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === "TimeoutError";
}

function decodeEnvelope(
  body: string,
  id: number,
  method: string,
  secrets: readonly string[],
): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch (error) {
    throw new FiberRpcError("RPC_INVALID_RESPONSE", `${method}: reply is not JSON`, {
      cause: error,
    });
  }
  const envelope = readRecord(parsed, "reply");
  if (envelope.jsonrpc !== "2.0" || envelope.id !== id) {
    throw new FiberRpcError("RPC_INVALID_RESPONSE", `${method}: reply is not for this request`);
  }
  const hasResult = "result" in envelope;
  const hasError = "error" in envelope;
  if (hasResult === hasError) {
    throw new FiberRpcError(
      "RPC_INVALID_RESPONSE",
      `${method}: reply must carry exactly one of result and error`,
    );
  }
  if (hasResult) return envelope.result;
  const error = readRecord(envelope.error, "reply.error");
  const rpcCode = error.code;
  const message = error.message;
  if (typeof rpcCode !== "number" || !Number.isInteger(rpcCode) || typeof message !== "string") {
    throw new FiberRpcError("RPC_INVALID_RESPONSE", `${method}: reply.error is malformed`);
  }
  // `data` is dropped: fnn echoes the refused input there, which may be a preimage.
  throw new FiberRpcError(
    rpcCode === UNAUTHORIZED_RPC_CODE ? "RPC_UNAUTHORIZED" : "RPC_ERROR",
    `${method}: ${redact(message, secrets)}`,
    { rpcCode },
  );
}

export function createFiberRpcTransport(options: FiberRpcTransportOptions): FiberRpcTransport {
  const { authToken, logger } = options;
  const endpoint = parseEndpoint(options.url, authToken !== undefined);
  const timeoutMs = options.timeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0) {
    throw new FiberRpcError(
      "RPC_INVALID_PARAMS",
      "timeoutMs: expected a non-negative safe integer",
    );
  }
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (authToken !== undefined) headers.authorization = `Bearer ${authToken}`;
  let nextId = 1;

  async function exchange(
    call: FiberRpcCall<unknown>,
    id: number,
    secrets: readonly string[],
  ): Promise<unknown> {
    const body = JSON.stringify({ jsonrpc: "2.0", id, method: call.method, params: [call.params] });
    let response: Response;
    let text: string;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers,
        body,
        // A redirect would resend the body, which may carry a preimage, to another place.
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await response.text();
    } catch (error) {
      if (isTimeout(error)) {
        throw new FiberRpcError(
          "RPC_TIMEOUT",
          `${call.method}: no reply within ${String(timeoutMs)} ms, the outcome is unknown`,
          { cause: error },
        );
      }
      throw new FiberRpcError(
        "RPC_NETWORK",
        `${call.method}: no reply was read, the outcome is unknown`,
        { cause: error },
      );
    }
    if (!response.ok) {
      throw new FiberRpcError(
        "RPC_HTTP_STATUS",
        `${call.method}: HTTP ${String(response.status)}, the outcome is unknown`,
      );
    }
    return decodeEnvelope(text, id, call.method, secrets);
  }

  return {
    async call<T>(call: FiberRpcCall<T>): Promise<T> {
      const id = nextId++;
      const secrets = [...(call.secrets ?? []), ...(authToken === undefined ? [] : [authToken])];
      const startedAtMs = Date.now();
      try {
        const result = call.read(await exchange(call, id, secrets), `${call.method}.result`);
        logger?.({ method: call.method, id, durationMs: Date.now() - startedAtMs, outcome: "ok" });
        return result;
      } catch (error) {
        // Caught only to log; the error is rethrown unchanged.
        if (logger !== undefined && error instanceof FiberRpcError) {
          logger({
            method: call.method,
            id,
            durationMs: Date.now() - startedAtMs,
            outcome: "error",
            errorCode: error.code,
            ...(error.rpcCode === undefined ? {} : { rpcCode: error.rpcCode }),
            message: error.message,
          });
        }
        throw error;
      }
    },
  };
}
