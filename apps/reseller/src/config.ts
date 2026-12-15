import { resolve } from "node:path";
import { SHANNONS_PER_CKB } from "@payasyouask/core";

export type CkbConfig = {
  readonly ckbRpcUrl?: string;
  readonly voucherWalletKeyFile: string;
  readonly voucherStoreFile: string;
  readonly ckbRateMicroUsdCentsPerCkb: bigint;
  /** True while the rate is a configured constant rather than a live market reading. */
  readonly isRateSimulated: true;
};

export type RecycleConfig = {
  readonly intervalMs: number;
  readonly closeWaitMs: number;
  readonly dustBelowShannons: bigint;
  readonly idleAfterMs: number;
  readonly minOutboundShannons: bigint;
  /** Without it, the kit never opens a channel to the service. */
  readonly refillFundingShannons?: bigint;
};

export type ResellerConfig = CkbConfig & {
  readonly host: string;
  readonly port: number;
  readonly operatorToken: string;
  readonly redeemConfirmWaitMs: number;
  readonly appOrigin?: string;
  readonly fiberRpcUrl: string;
  readonly fiberRpcToken?: string;
  /** Lowercase hex without 0x, as fnn reports a channel's counterparty. */
  readonly serviceNodePubkey: string;
  readonly lowFloatThresholdShannons: bigint;
  readonly serviceChannelMaxInFlight: number;
  readonly channelPollIntervalMs: number;
  readonly feeLedgerFile: string;
  readonly recycle: RecycleConfig;
  /** Without it, vouchers cannot be redeemed to credit. */
  readonly serviceUrl?: string;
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
// A CKB transfer is usually committed within a minute; past this the answer is "can't confirm yet"
// (202), and the app follows the transaction on chain. Under the 60 s a proxy in front commonly
// allows a request: a reply cut off there reads as no answer at all.
const DEFAULT_REDEEM_CONFIRM_WAIT_SEC = 45;
const REDEEM_CONFIRM_WAIT_SEC_RANGE = { min: 1, max: 600 };
// A placeholder until resellers tell us what float they keep; see the README.
const DEFAULT_LOW_FLOAT_THRESHOLD_CKB = 1000n;
const LOW_FLOAT_THRESHOLD_CKB_MAX = 10_000_000n;
// 40 in flight on one channel passed a testnet load test with no failure; fnn's practical limit
// is below 125. The alert fires below the tested load.
const DEFAULT_SERVICE_CHANNEL_MAX_IN_FLIGHT = 30;
const SERVICE_CHANNEL_MAX_IN_FLIGHT_RANGE = { min: 1, max: 120 };
const DEFAULT_CHANNEL_POLL_INTERVAL_SEC = 60;
const CHANNEL_POLL_INTERVAL_SEC_RANGE = { min: 5, max: 3600 };
const DAY_MS = 86_400_000;
const DEFAULT_RECYCLE_INTERVAL_SEC = 3600n;
const DEFAULT_RECYCLE_CLOSE_WAIT_SEC = 120n;
// 1 CKB buys no use at any price the service charges today; see the README.
const DEFAULT_RECYCLE_DUST_BELOW_SHANNONS = 100_000_000n;
const DEFAULT_RECYCLE_IDLE_DAYS = 30n;
const REFILL_FUNDING_CKB_RANGE = { min: 200n, max: 10_000_000n };
const PUBKEY_PATTERN = /^(?:0x)?0[23][0-9a-f]{64}$/i;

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

function readFiberRpcUrl(env: Env, hasToken: boolean): string {
  const value = required(env, "FIBER_RPC_URL");
  const url = URL.parse(value);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw invalid("FIBER_RPC_URL", "an http or https URL");
  }
  if (url.username !== "" || url.password !== "") {
    throw invalid("FIBER_RPC_URL", "a URL without a username or password");
  }
  // A bearer token sent over plain http beyond loopback could be read on the way.
  if (hasToken && url.protocol === "http:" && !isLoopbackHost(url.hostname)) {
    throw invalid("FIBER_RPC_URL", "https, or a loopback address, when FIBER_RPC_TOKEN is set");
  }
  return value;
}

function readServiceUrl(env: Env): string | undefined {
  const value = optional(env, "SERVICE_URL");
  if (value === undefined) return undefined;
  const url = URL.parse(value);
  const isAllowed =
    url !== null &&
    url.username === "" &&
    url.password === "" &&
    (url.protocol === "https:" || (url.protocol === "http:" && isLoopbackHost(url.hostname)));
  if (!isAllowed) {
    throw invalid("SERVICE_URL", "an https URL, or http on a loopback address, with no user name");
  }
  return value.replace(/\/+$/, "");
}

function readServicePubkey(env: Env): string {
  const value = required(env, "SERVICE_NODE_PUBKEY");
  if (!PUBKEY_PATTERN.test(value)) {
    throw invalid(
      "SERVICE_NODE_PUBKEY",
      "a compressed public key: 66 hex digits starting 02 or 03",
    );
  }
  return value.replace(/^0x/i, "").toLowerCase();
}

function readLowFloatThresholdShannons(env: Env): bigint {
  const value = optional(env, "LOW_FLOAT_THRESHOLD_CKB");
  if (value === undefined) return DEFAULT_LOW_FLOAT_THRESHOLD_CKB * SHANNONS_PER_CKB;
  const thresholdCkb = /^\d{1,9}$/.test(value) ? BigInt(value) : -1n;
  if (thresholdCkb < 0n || thresholdCkb > LOW_FLOAT_THRESHOLD_CKB_MAX) {
    throw invalid(
      "LOW_FLOAT_THRESHOLD_CKB",
      `a whole number of CKB from 0 to ${LOW_FLOAT_THRESHOLD_CKB_MAX.toString()}`,
    );
  }
  return thresholdCkb * SHANNONS_PER_CKB;
}

function readServiceChannelMaxInFlight(env: Env): number {
  const value = optional(env, "SERVICE_CHANNEL_MAX_IN_FLIGHT");
  if (value === undefined) return DEFAULT_SERVICE_CHANNEL_MAX_IN_FLIGHT;
  const { min, max } = SERVICE_CHANNEL_MAX_IN_FLIGHT_RANGE;
  const count = /^\d{1,3}$/.test(value) ? Number(value) : 0;
  if (count < min || count > max) {
    throw invalid(
      "SERVICE_CHANNEL_MAX_IN_FLIGHT",
      `an integer from ${String(min)} to ${String(max)}`,
    );
  }
  return count;
}

function readChannelPollIntervalMs(env: Env): number {
  const value = optional(env, "CHANNEL_POLL_INTERVAL_SEC");
  if (value === undefined) return DEFAULT_CHANNEL_POLL_INTERVAL_SEC * 1000;
  const { min, max } = CHANNEL_POLL_INTERVAL_SEC_RANGE;
  const seconds = /^\d{1,5}$/.test(value) ? Number(value) : 0;
  if (seconds < min || seconds > max) {
    throw invalid("CHANNEL_POLL_INTERVAL_SEC", `an integer from ${String(min)} to ${String(max)}`);
  }
  return seconds * 1000;
}

// The ledger is rewritten on every read of the node; on the voucher file or the key it would
// destroy the records that keep used codes used, or the wallet's key.
function readFeeLedgerFile(env: Env, ckb: CkbConfig): string {
  const value = required(env, "FEE_LEDGER_FILE");
  const path = resolve(value);
  if (path === resolve(ckb.voucherStoreFile) || path === resolve(ckb.voucherWalletKeyFile)) {
    throw invalid(
      "FEE_LEDGER_FILE",
      "a file of its own, not VOUCHER_STORE_FILE or VOUCHER_WALLET_KEY_FILE",
    );
  }
  return value;
}

function readWhole(
  env: Env,
  variable: string,
  range: { readonly min: bigint; readonly max: bigint },
): bigint | undefined {
  const value = optional(env, variable);
  if (value === undefined) return undefined;
  const parsed = /^\d{1,15}$/.test(value) ? BigInt(value) : -1n;
  if (parsed < range.min || parsed > range.max) {
    throw invalid(variable, `a whole number from ${String(range.min)} to ${String(range.max)}`);
  }
  return parsed;
}

function readRecycleConfig(env: Env, lowFloatThresholdShannons: bigint): RecycleConfig {
  const intervalSec =
    readWhole(env, "RECYCLE_INTERVAL_SEC", { min: 60n, max: 86_400n }) ??
    DEFAULT_RECYCLE_INTERVAL_SEC;
  const closeWaitSec =
    readWhole(env, "RECYCLE_CLOSE_WAIT_SEC", { min: 10n, max: 3600n }) ??
    DEFAULT_RECYCLE_CLOSE_WAIT_SEC;
  const idleDays =
    readWhole(env, "RECYCLE_IDLE_DAYS", { min: 1n, max: 365n }) ?? DEFAULT_RECYCLE_IDLE_DAYS;
  const minOutboundCkb = readWhole(env, "REFILL_MIN_OUTBOUND_CKB", {
    min: 0n,
    max: LOW_FLOAT_THRESHOLD_CKB_MAX,
  });
  const refillFundingCkb = readWhole(env, "REFILL_FUNDING_CKB", REFILL_FUNDING_CKB_RANGE);
  return {
    intervalMs: Number(intervalSec) * 1000,
    closeWaitMs: Number(closeWaitSec) * 1000,
    dustBelowShannons:
      readWhole(env, "RECYCLE_DUST_BELOW_SHANNONS", { min: 0n, max: SHANNONS_PER_CKB * 1000n }) ??
      DEFAULT_RECYCLE_DUST_BELOW_SHANNONS,
    idleAfterMs: Number(idleDays) * DAY_MS,
    minOutboundShannons:
      minOutboundCkb === undefined ? lowFloatThresholdShannons : minOutboundCkb * SHANNONS_PER_CKB,
    ...(refillFundingCkb === undefined
      ? {}
      : { refillFundingShannons: refillFundingCkb * SHANNONS_PER_CKB }),
  };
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
  const fiberRpcToken = optional(env, "FIBER_RPC_TOKEN");
  const fiberRpcUrl = readFiberRpcUrl(env, fiberRpcToken !== undefined);
  const serviceUrl = readServiceUrl(env);
  const lowFloatThresholdShannons = readLowFloatThresholdShannons(env);
  // An RPC URL may carry an API key, so it is redacted like a secret.
  const secretValues = [
    operatorToken,
    fiberRpcUrl,
    ...(ckb.ckbRpcUrl === undefined ? [] : [ckb.ckbRpcUrl]),
    ...(fiberRpcToken === undefined ? [] : [fiberRpcToken]),
  ];
  return {
    ...ckb,
    host: optional(env, "RESELLER_HOST") ?? DEFAULT_HOST,
    port: readPort(env),
    operatorToken,
    redeemConfirmWaitMs: readConfirmWaitMs(env),
    ...(appOrigin === undefined ? {} : { appOrigin }),
    fiberRpcUrl,
    ...(fiberRpcToken === undefined ? {} : { fiberRpcToken }),
    serviceNodePubkey: readServicePubkey(env),
    lowFloatThresholdShannons,
    serviceChannelMaxInFlight: readServiceChannelMaxInFlight(env),
    channelPollIntervalMs: readChannelPollIntervalMs(env),
    feeLedgerFile: readFeeLedgerFile(env, ckb),
    recycle: readRecycleConfig(env, lowFloatThresholdShannons),
    ...(serviceUrl === undefined ? {} : { serviceUrl }),
    secretValues,
  };
}
