// The same transport contract over fiber-js `invokeCommand`, which runs the node in a Worker.
import { FiberRpcError } from "#src/rpc-error.ts";
import {
  redact,
  type FiberRpcCall,
  type FiberRpcLogger,
  type FiberRpcTransport,
} from "#src/rpc-transport.ts";

export type FiberJsCommands = {
  readonly invokeCommand: (name: string, args?: unknown[]) => Promise<unknown>;
};

export type FiberJsTransportOptions = {
  readonly node: FiberJsCommands;
  readonly logger?: FiberRpcLogger;
};

// fiber-js index.ts:44-51,111-187: the worker or its lifecycle failed, so the command may have run.
const OUTCOME_UNKNOWN_MESSAGES = [
  /Fiber not started/i,
  /Fiber is stopping or stopped/i,
  /Fiber stopped/i,
  /Fiber worker failed/i,
  /Unable to deserialize Fiber worker response/i,
  /stop timed out/i,
];

// The wasm's error text is free-form: strip any 32-byte hex (maybe a preimage) and any invoice.
const SECRET_LIKE_PATTERNS = [/(?:0x)?[0-9a-f]{64}/gi, /\bfib[bdt][0-9a-z]{20,}/gi];

function toRpcError(method: string, error: unknown, secrets: readonly string[]): FiberRpcError {
  if (error instanceof FiberRpcError) return error;
  const text = SECRET_LIKE_PATTERNS.reduce(
    (redacted, pattern) => redacted.replace(pattern, "[redacted]"),
    redact(error instanceof Error ? error.message : String(error), secrets),
  );
  const isUnknown = OUTCOME_UNKNOWN_MESSAGES.some((pattern) => pattern.test(text));
  return isUnknown
    ? new FiberRpcError("RPC_NETWORK", `${method}: ${text}, the outcome is unknown`)
    : new FiberRpcError("RPC_ERROR", `${method}: ${text}`);
}

export function createFiberJsTransport(options: FiberJsTransportOptions): FiberRpcTransport {
  const { node, logger } = options;
  let nextId = 1;
  return {
    async call<T>(call: FiberRpcCall<T>): Promise<T> {
      const id = nextId++;
      const secrets = call.secrets ?? [];
      const startedAtMs = Date.now();
      try {
        let reply: unknown;
        try {
          reply = await node.invokeCommand(call.method, [call.params]);
        } catch (error) {
          // Caught to give the rejection a stable code and strip secrets from its text.
          throw toRpcError(call.method, error, secrets);
        }
        const result = call.read(reply ?? null, `${call.method}.result`);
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
            message: error.message,
          });
        }
        throw error;
      }
    },
  };
}
