export const FIBER_RPC_ERROR_CODES = [
  "RPC_ERROR",
  "RPC_UNAUTHORIZED",
  "RPC_HTTP_STATUS",
  "RPC_NETWORK",
  "RPC_TIMEOUT",
  "RPC_INVALID_RESPONSE",
  "RPC_INVALID_PARAMS",
  "RPC_INSECURE_TRANSPORT",
] as const;
export type FiberRpcErrorCode = (typeof FIBER_RPC_ERROR_CODES)[number];

export const OUTCOME_UNKNOWN_CODES: readonly FiberRpcErrorCode[] = [
  "RPC_TIMEOUT",
  "RPC_NETWORK",
  "RPC_HTTP_STATUS",
  "RPC_INVALID_RESPONSE",
];

export type FiberRpcErrorOptions = {
  readonly rpcCode?: number;
  readonly cause?: unknown;
};

export class FiberRpcError extends Error {
  override readonly name = "FiberRpcError";
  readonly code: FiberRpcErrorCode;
  readonly rpcCode: number | undefined;

  constructor(code: FiberRpcErrorCode, message: string, options: FiberRpcErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.code = code;
    this.rpcCode = options.rpcCode;
  }
}

export function isOutcomeUnknown(error: unknown): boolean {
  return error instanceof FiberRpcError && OUTCOME_UNKNOWN_CODES.includes(error.code);
}
