// This package never imports fiber-js: the app passes it in.
import type { NodeKeys } from "@payasyouask/core";
import { createFiberClient, type FiberRpcClient } from "#src/fiber-rpc-client.ts";
import { createFiberJsTransport, type FiberJsCommands } from "#src/fiber-js-transport.ts";
import type { FiberRpcLogger } from "#src/rpc-transport.ts";
import type { Channel } from "#src/rpc-types.ts";

const SECRET_KEY_BYTES = 32;

export type FiberLogLevel = "trace" | "debug" | "info" | "error";

export type FiberJsInstance = FiberJsCommands & {
  readonly start: (
    config: string,
    fiberKeyPair: Uint8Array,
    ckbSecretKey?: Uint8Array,
    chainSpec?: string,
    logLevel?: FiberLogLevel,
    databasePrefix?: string,
    // eslint-disable-next-line max-params -- fiber-js's own signature
  ) => Promise<void>;
  readonly stop: () => Promise<void>;
};

export type StartInPageNodeInput = {
  readonly fiber: FiberJsInstance;
  /** The node's YAML config; it must not list the reseller as a bootnode. */
  readonly config: string;
  readonly keys: NodeKeys;
  readonly databasePrefix: string;
  readonly chainSpec?: string;
  readonly logLevel?: FiberLogLevel;
  readonly startTimeoutMs: number;
  /** Channel ids the app saw before: one missing means the node's storage was lost. */
  readonly knownChannelIds: readonly string[];
  readonly logger?: FiberRpcLogger;
};

export type InPageNode = {
  readonly client: FiberRpcClient;
  readonly channels: readonly Channel[];
  readonly reconnect: (address: string) => Promise<undefined>;
  readonly stop: () => Promise<void>;
};

export type StopResult = { readonly ok: true } | { readonly error: InPageNodeError };

export type StartInPageNodeResult =
  | { readonly started: InPageNode }
  | { readonly refuse: "NODE_STORAGE_LOST"; readonly missingChannelIds: readonly string[] }
  | { readonly timeout: "NODE_START_TIMEOUT"; readonly stopped: Promise<StopResult> };

export type InPageNodeErrorCode = "NODE_START_FAILED" | "NODE_STOP_FAILED";

export class InPageNodeError extends Error {
  override readonly name = "InPageNodeError";
  readonly code: InPageNodeErrorCode;

  constructor(code: InPageNodeErrorCode, message: string, options?: { readonly cause: unknown }) {
    super(message, options);
    this.code = code;
  }
}

const TIMED_OUT = Symbol("timed out");

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => {
      resolve(TIMED_OUT);
    }, ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function stopNode(fiber: FiberJsInstance): Promise<void> {
  try {
    await fiber.stop();
  } catch (error) {
    // Caught to give it a stable code; uncommitted writes may be lost (fiber-js README:31-35).
    throw new InPageNodeError("NODE_STOP_FAILED", "the node did not stop cleanly", {
      cause: error,
    });
  }
}

async function settleStop(fiber: FiberJsInstance): Promise<StopResult> {
  try {
    await stopNode(fiber);
    return { ok: true };
  } catch (error) {
    // Caught to report, not throw: the caller is already handling another outcome.
    return {
      error:
        error instanceof InPageNodeError
          ? error
          : new InPageNodeError("NODE_STOP_FAILED", "stop failed", { cause: error }),
    };
  }
}

export async function startInPageNode(input: StartInPageNodeInput): Promise<StartInPageNodeResult> {
  const { fiber, keys, databasePrefix, startTimeoutMs } = input;
  if (keys.nodeKey.length !== SECRET_KEY_BYTES || keys.ckbKey.length !== SECRET_KEY_BYTES) {
    throw new RangeError("node and CKB keys must be 32 bytes each");
  }
  if (databasePrefix === "") throw new RangeError("databasePrefix must not be empty");
  if (!Number.isFinite(startTimeoutMs) || startTimeoutMs <= 0) {
    throw new RangeError("startTimeoutMs must be a finite number above 0");
  }

  let started: boolean | typeof TIMED_OUT;
  try {
    started = await withTimeout(
      fiber
        .start(
          input.config,
          keys.nodeKey,
          keys.ckbKey,
          input.chainSpec,
          input.logLevel ?? "info",
          databasePrefix,
        )
        .then(() => true),
      startTimeoutMs,
    );
  } catch (error) {
    // Caught to give it a stable code; the message is not shown since it may echo the config.
    throw new InPageNodeError("NODE_START_FAILED", "the node did not start", { cause: error });
  }
  // fiber-js stop() waits for a late start to finish, then stops it: no node runs unseen.
  if (started === TIMED_OUT) return { timeout: "NODE_START_TIMEOUT", stopped: settleStop(fiber) };

  const transportOptions = input.logger === undefined ? {} : { logger: input.logger };
  const client = createFiberClient(createFiberJsTransport({ node: fiber, ...transportOptions }));
  let channels: readonly Channel[];
  try {
    channels = await client.listChannels({ include_closed: true });
  } catch (error) {
    // Caught to stop the node first: unchecked storage must not stay online. Rethrown unchanged.
    await settleStop(fiber);
    throw error;
  }
  const listed = new Set(channels.map((channel) => channel.channel_id));
  const missingChannelIds = input.knownChannelIds.filter((id) => !listed.has(id));
  // A wiped node that reconnects with its old key gets its channels force-closed by the peer.
  if (missingChannelIds.length > 0) {
    await stopNode(fiber);
    return { refuse: "NODE_STORAGE_LOST", missingChannelIds };
  }

  return {
    started: {
      client,
      channels,
      reconnect: (address) => client.connectPeer({ address }),
      stop: () => stopNode(fiber),
    },
  };
}
