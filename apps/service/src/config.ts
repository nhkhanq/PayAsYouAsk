import { L402_ROOT_KEY_MIN_BYTES, type FiberCurrency } from "@payasyouask/core";

export type ServiceConfig = {
  readonly host: string;
  readonly port: number;
  readonly fiberRpcUrl: string;
  readonly fiberRpcToken?: string;
  readonly fiberCurrency: FiberCurrency;
  readonly l402RootKey: Uint8Array;
  readonly imageHoldLimitMs: number;
  readonly providerApiKeys: Readonly<Record<string, string>>;
  readonly secretValues: readonly string[];
};

export type ServiceConfigErrorCode = "CONFIG_MISSING" | "CONFIG_INVALID";

export class ServiceConfigError extends Error {
  override readonly name = "ServiceConfigError";
  readonly code: ServiceConfigErrorCode;
  readonly variable: string;

  constructor(code: ServiceConfigErrorCode, variable: string, message: string) {
    super(message);
    this.code = code;
    this.variable = variable;
  }
}

type Env = Readonly<Record<string, string | undefined>>;

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 8080;
const DEFAULT_IMAGE_HOLD_LIMIT_SEC = 600;
// Above the 120 s image invoice expiry, so a payment arriving late still has time to generate.
const IMAGE_HOLD_LIMIT_SEC_RANGE = { min: 180, max: 3600 };
const FIBER_CURRENCIES: readonly FiberCurrency[] = ["Fibb", "Fibt", "Fibd"];
const PROVIDER_API_KEY_PATTERN = /^PROVIDER_([A-Z0-9_]+)_API_KEY$/;

function optional(env: Env, variable: string): string | undefined {
  const value = env[variable];
  return value === undefined || value === "" ? undefined : value;
}

function required(env: Env, variable: string): string {
  const value = optional(env, variable);
  if (value === undefined) {
    throw new ServiceConfigError("CONFIG_MISSING", variable, `${variable} is required but not set`);
  }
  return value;
}

function invalid(variable: string, expected: string): ServiceConfigError {
  return new ServiceConfigError("CONFIG_INVALID", variable, `${variable} must be ${expected}`);
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(hostname);
}

function readRpcUrl(env: Env, hasToken: boolean): string {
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

function readRootKey(env: Env): { readonly hex: string; readonly bytes: Uint8Array } {
  const hex = required(env, "L402_ROOT_KEY");
  if (!/^(?:[0-9a-f]{2})+$/.test(hex) || hex.length / 2 < L402_ROOT_KEY_MIN_BYTES) {
    throw invalid(
      "L402_ROOT_KEY",
      `lowercase hex of at least ${String(L402_ROOT_KEY_MIN_BYTES)} bytes`,
    );
  }
  return { hex, bytes: new Uint8Array(Buffer.from(hex, "hex")) };
}

function readCurrency(env: Env): FiberCurrency {
  const value = required(env, "FIBER_CURRENCY");
  const currency = FIBER_CURRENCIES.find((candidate) => candidate === value);
  if (currency === undefined) throw invalid("FIBER_CURRENCY", "Fibb, Fibt or Fibd");
  return currency;
}

function readPort(env: Env): number {
  const value = optional(env, "SERVICE_PORT");
  if (value === undefined) return DEFAULT_PORT;
  const port = /^\d{1,5}$/.test(value) ? Number(value) : 0;
  if (port < 1 || port > 65535) throw invalid("SERVICE_PORT", "an integer from 1 to 65535");
  return port;
}

function readImageHoldLimitMs(env: Env): number {
  const value = optional(env, "IMAGE_HOLD_LIMIT_SEC");
  if (value === undefined) return DEFAULT_IMAGE_HOLD_LIMIT_SEC * 1000;
  const { min, max } = IMAGE_HOLD_LIMIT_SEC_RANGE;
  const seconds = /^\d{1,4}$/.test(value) ? Number(value) : 0;
  if (seconds < min || seconds > max) {
    throw invalid("IMAGE_HOLD_LIMIT_SEC", `an integer from ${String(min)} to ${String(max)}`);
  }
  return seconds * 1000;
}

function readProviderApiKeys(env: Env): Record<string, string> {
  const providerApiKeys: Record<string, string> = {};
  for (const variable of Object.keys(env)) {
    const name = PROVIDER_API_KEY_PATTERN.exec(variable)?.[1];
    const providerApiKey = optional(env, variable);
    if (name !== undefined && providerApiKey !== undefined) {
      providerApiKeys[name.toLowerCase()] = providerApiKey;
    }
  }
  return providerApiKeys;
}

export function loadServiceConfig(env: Env): ServiceConfig {
  const fiberRpcToken = optional(env, "FIBER_RPC_TOKEN");
  const fiberRpcUrl = readRpcUrl(env, fiberRpcToken !== undefined);
  const rootKey = readRootKey(env);
  const fiberCurrency = readCurrency(env);
  const providerApiKeys = readProviderApiKeys(env);
  const port = readPort(env);
  const imageHoldLimitMs = readImageHoldLimitMs(env);
  const host = optional(env, "SERVICE_HOST") ?? DEFAULT_HOST;
  const secretValues = [rootKey.hex, ...Object.values(providerApiKeys)];
  if (fiberRpcToken !== undefined) secretValues.push(fiberRpcToken);
  return {
    host,
    port,
    fiberRpcUrl,
    ...(fiberRpcToken === undefined ? {} : { fiberRpcToken }),
    fiberCurrency,
    l402RootKey: rootKey.bytes,
    imageHoldLimitMs,
    providerApiKeys,
    secretValues,
  };
}
