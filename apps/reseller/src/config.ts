export type CkbConfig = {
  readonly ckbRpcUrl?: string;
  readonly voucherWalletKeyFile: string;
  readonly voucherStoreFile: string;
  readonly ckbRateMicroUsdCentsPerCkb: bigint;
  /** True while the rate is a configured constant rather than a live market reading. */
  readonly isRateSimulated: true;
};

export type ResellerConfig = CkbConfig & {
  readonly host: string;
  readonly port: number;
  readonly operatorToken: string;
  readonly redeemConfirmWaitMs: number;
  readonly appOrigin?: string;
  readonly secretValues: readonly string[];
};

export type ResellerConfigErrorCode = "CONFIG_MISSING" | "CONFIG_INVALID";

export class ResellerConfigError extends Error {
  override readonly name = "ResellerConfigError";
  readonly code: ResellerConfigErrorCode;
  readonly variable: string;

  constructor(code: ResellerConfigErrorCode, variable: string, message: string) {
    super(message);
    this.code = code;
    this.variable = variable;
  }
}

type Env = Readonly<Record<string, string | undefined>>;

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 8090;
const OPERATOR_TOKEN_MIN_LENGTH = 32;
// Simulated: 0.1 US cent per CKB, the same placeholder the service uses until a live rate exists.
const DEFAULT_RATE_MICRO_USD_CENTS_PER_CKB = 100_000n;
// A CKB transfer is usually committed within a minute; past this the answer is "can't confirm yet".
const DEFAULT_REDEEM_CONFIRM_WAIT_SEC = 90;
const REDEEM_CONFIRM_WAIT_SEC_RANGE = { min: 1, max: 600 };

function optional(env: Env, variable: string): string | undefined {
  const value = env[variable];
  return value === undefined || value === "" ? undefined : value;
}

function required(env: Env, variable: string): string {
  const value = optional(env, variable);
  if (value === undefined) {
    throw new ResellerConfigError(
      "CONFIG_MISSING",
      variable,
      `${variable} is required but not set`,
    );
  }
  return value;
}

function invalid(variable: string, expected: string): ResellerConfigError {
  return new ResellerConfigError("CONFIG_INVALID", variable, `${variable} must be ${expected}`);
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(hostname);
}

function readNetwork(env: Env): void {
  if (required(env, "CKB_NETWORK") !== "testnet") throw invalid("CKB_NETWORK", "testnet");
}

function readRpcUrl(env: Env): string | undefined {
  const value = optional(env, "CKB_RPC_URL");
  if (value === undefined) return undefined;
  const url = URL.parse(value);
  const isAllowed =
    url !== null &&
    (url.protocol === "https:" || (url.protocol === "http:" && isLoopbackHost(url.hostname)));
  if (!isAllowed) throw invalid("CKB_RPC_URL", "an https URL, or http on a loopback address");
  return value;
}

function readRate(env: Env): bigint {
  const value = optional(env, "VOUCHER_CKB_RATE_MICRO_USD_CENTS_PER_CKB");
  if (value === undefined) return DEFAULT_RATE_MICRO_USD_CENTS_PER_CKB;
  const rate = /^\d{1,18}$/.test(value) ? BigInt(value) : 0n;
  if (rate <= 0n) {
    throw invalid("VOUCHER_CKB_RATE_MICRO_USD_CENTS_PER_CKB", "a positive integer");
  }
  return rate;
}

function readPort(env: Env): number {
  const value = optional(env, "RESELLER_PORT");
  if (value === undefined) return DEFAULT_PORT;
  const port = /^\d{1,5}$/.test(value) ? Number(value) : 0;
  if (port < 1 || port > 65535) throw invalid("RESELLER_PORT", "an integer from 1 to 65535");
  return port;
}

function readConfirmWaitMs(env: Env): number {
  const value = optional(env, "REDEEM_CONFIRM_WAIT_SEC");
  if (value === undefined) return DEFAULT_REDEEM_CONFIRM_WAIT_SEC * 1000;
  const { min, max } = REDEEM_CONFIRM_WAIT_SEC_RANGE;
  const seconds = /^\d{1,4}$/.test(value) ? Number(value) : 0;
  if (seconds < min || seconds > max) {
    throw invalid("REDEEM_CONFIRM_WAIT_SEC", `an integer from ${String(min)} to ${String(max)}`);
  }
  return seconds * 1000;
}

function readOperatorToken(env: Env): string {
  const value = required(env, "OPERATOR_TOKEN");
  if (value.length < OPERATOR_TOKEN_MIN_LENGTH) {
    throw invalid("OPERATOR_TOKEN", `at least ${String(OPERATOR_TOKEN_MIN_LENGTH)} characters`);
  }
  return value;
}

function readAppOrigin(env: Env): string | undefined {
  const value = optional(env, "APP_ORIGIN");
  if (value === undefined) return undefined;
  const url = URL.parse(value);
  if (
    url === null ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.origin !== value
  ) {
    throw invalid("APP_ORIGIN", "an origin such as https://app.example, without a path");
  }
  return value;
}

export function loadCkbConfig(env: Env): CkbConfig {
  readNetwork(env);
  const ckbRpcUrl = readRpcUrl(env);
  return {
    ...(ckbRpcUrl === undefined ? {} : { ckbRpcUrl }),
    voucherWalletKeyFile: required(env, "VOUCHER_WALLET_KEY_FILE"),
    voucherStoreFile: required(env, "VOUCHER_STORE_FILE"),
    ckbRateMicroUsdCentsPerCkb: readRate(env),
    isRateSimulated: true,
  };
}

export function loadResellerConfig(env: Env): ResellerConfig {
  const ckb = loadCkbConfig(env);
  const operatorToken = readOperatorToken(env);
  const appOrigin = readAppOrigin(env);
  // An RPC URL may carry an API key, so it is redacted like a secret.
  const secretValues =
    ckb.ckbRpcUrl === undefined ? [operatorToken] : [operatorToken, ckb.ckbRpcUrl];
  return {
    ...ckb,
    host: optional(env, "RESELLER_HOST") ?? DEFAULT_HOST,
    port: readPort(env),
    operatorToken,
    redeemConfirmWaitMs: readConfirmWaitMs(env),
    ...(appOrigin === undefined ? {} : { appOrigin }),
    secretValues,
  };
}
