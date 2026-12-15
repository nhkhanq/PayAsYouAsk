import { F402_ROOT_KEY_MIN_BYTES, type FiberCurrency } from "@payasyouask/core";
import { CHAT_MODELS, offeredChatModels } from "#src/chat/chat-models.ts";
import type { TopUpLimits } from "#src/credit/credit-ledger.ts";
import { DEFAULT_BLOCKED } from "#src/catalog/model-catalog.ts";
import type { LedgerLimits } from "#src/usage/usage-ledger.ts";
import { VIDEO_MODELS } from "#src/media/video-models.ts";

export type ServiceConfig = {
  readonly host: string;
  readonly port: number;
  readonly fiberRpcUrl: string;
  readonly fiberRpcToken?: string;
  readonly fiberCurrency: FiberCurrency;
  readonly f402RootKey: Uint8Array;
  readonly imageHoldLimitMs: number;
  readonly rateStaleAfterMs: number;
  readonly rateRefreshMs: number;
  readonly quoteValiditySec: number;
  readonly resellerFeePpm: bigint;
  readonly priceMarkupPercent: number;
  readonly modelCatalog: ModelCatalogConfig;
  readonly providerCreditFloorUsdMicros: bigint;
  readonly rateSources: readonly RateSourceConfig[];
  readonly providerApiKeys: Readonly<Record<string, string>>;
  /** Google keys that answer Gemini models directly, tried in order; empty: OpenRouter answers. */
  readonly geminiApiKeys: readonly string[];
  /** Unset: prompts are not checked before they are charged. */
  readonly moderation?: ModerationConfig;
  readonly usageFile: string;
  readonly usedTokensFile: string;
  /** Simulated: a placeholder for the price of one large voucher until voucher sizes are set. */
  readonly creditCapUsdCents: bigint;
  readonly creditFile: string;
  /** Where shared apps are kept, one file each, until they expire. */
  readonly shareDir: string;
  /** Where sealed sync snapshots are kept. */
  readonly syncDir: string;
  readonly topUpLimits: TopUpLimits;
  readonly usageLimits: LedgerLimits;
  /** Paid calls per tool per UTC day; 0 takes the tools off sale. Counted in memory only. */
  readonly toolDailyCap: number;
  readonly operatorToken?: string;
  /**
   * Header a trusted proxy in front of the service sets to the caller's address, lowercase. Unset:
   * the TCP peer is the caller. Only its last value is used, the one the nearest proxy appended.
   */
  readonly clientAddressHeader?: string;
  readonly secretValues: readonly string[];
};

export type ModelCatalogConfig = {
  readonly autoUpdate: boolean;
  readonly refreshMs: number;
  /** Model names or OpenRouter ids never offered, the defaults included. */
  readonly blocked: ReadonlySet<string>;
};

export type ModerationConfig = { readonly baseUrl: string; readonly providerApiKey: string };

export type RateSourceConfig = {
  readonly url: string;
  /** Path to the USD price of one CKB in the JSON answer, as `ckb.usd`. */
  readonly fieldPath: readonly string[];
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
const DEFAULT_RATE_STALE_AFTER_SEC = 120;
const RATE_STALE_AFTER_SEC_RANGE = { min: 10, max: 86_400 };
const DEFAULT_RATE_REFRESH_SEC = 30;
const RATE_REFRESH_SEC_RANGE = { min: 5, max: 3600 };
const DEFAULT_QUOTE_VALID_SEC = 60;
const QUOTE_VALID_SEC_RANGE = { min: 5, max: 3600 };
const DEFAULT_RESELLER_FEE_PPM = 100_000;
// It pays the provider's top-up fee, the CKB rate moving before the CKB is sold, free tries and
// images the provider billed but that were not delivered.
const DEFAULT_PRICE_MARKUP_PERCENT = 20;
const PRICE_MARKUP_PERCENT_MAX = 300;
const RATE_SOURCE_VARIABLES = [
  { url: "RATE_SOURCE_URL", field: "RATE_SOURCE_FIELD" },
  { url: "RATE_FALLBACK_SOURCE_URL", field: "RATE_FALLBACK_SOURCE_FIELD" },
] as const;
const FIBER_CURRENCIES: readonly FiberCurrency[] = ["Fibb", "Fibt", "Fibd"];
const DEFAULT_USAGE_FILE = "data/usage.json";
const DEFAULT_USED_TOKENS_FILE = "data/used-tokens.json";
const DEFAULT_CREDIT_FILE = "data/credit.json";
const DEFAULT_SHARE_DIR = "data/shares";
const DEFAULT_SYNC_DIR = "data/sync";
const DEFAULT_CREDIT_CAP_USD_CENTS = 1000;
const CREDIT_CAP_USD_CENTS_RANGE = { min: 1, max: 100_000 };
// A reseller pays a top-up within seconds; these bound top-ups asked for and never paid.
const DEFAULT_UNPAID_TOPUPS_PER_CLIENT = 20;
const DEFAULT_UNPAID_TOPUPS_MAX = 10_000;
const OPERATOR_TOKEN_MIN_LENGTH = 32;
const MAX_CAP = 1_000_000;
// The default of five free tries is the product promise but can be set by environment; the caps
// below are placeholders until real prices exist.
const DEFAULT_FREE_TRIES_PER_DEVICE_PER_DAY = 5;
const DEFAULT_FREE_TRY_DAILY_CAP = 200;
const DEFAULT_MODEL_DAILY_CAP = 500;
// A video costs the provider up to 40 cents, so each is capped far below the other models.
const DEFAULT_VIDEO_DAILY_CAP = 10;
const DEFAULT_TOOL_DAILY_CAP = 1000;
const DEFAULT_GLOBAL_DAILY_CAP = 1000;
// Enough for a person retrying or opening a few tabs; low enough that one client cannot fill a cap.
const DEFAULT_UNPAID_CHALLENGES_PER_CLIENT = 10;
// An HTTP header name (RFC 9110 token).
const HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
// Bounds the table of device hashes kept for the day.
const MAX_DEVICES_PER_DAY = 100_000;
const MODEL_NAME_PATTERN = /^[A-Za-z0-9._/-]{1,64}$/;
const DEFAULT_MODERATION_BASE_URL = "https://api.openai.com/v1";
const PROVIDER_NAME_PATTERN = /^[a-z0-9_]+$/;
const PROVIDER_API_KEY_PATTERN = /^PROVIDER_([A-Z0-9_]+)_API_KEY$/;
// Google API keys: `AIza...` and the newer `AQ.` form.
const GEMINI_API_KEY_PATTERN = /^[A-Za-z0-9._-]{20,256}$/;
const GEMINI_API_KEYS_MAX = 10;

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

// The variable was named L402_ROOT_KEY before the scheme was renamed F402: a deployment that
// still sets only the old name keeps the same key, so tokens it already issued stay valid.
const LEGACY_ROOT_KEY_VARIABLE = "L402_ROOT_KEY";

function readRootKey(env: Env): { readonly hex: string; readonly bytes: Uint8Array } {
  const variable =
    optional(env, "F402_ROOT_KEY") === undefined &&
    optional(env, LEGACY_ROOT_KEY_VARIABLE) !== undefined
      ? LEGACY_ROOT_KEY_VARIABLE
      : "F402_ROOT_KEY";
  const hex = required(env, variable);
  if (!/^(?:[0-9a-f]{2})+$/.test(hex) || hex.length / 2 < F402_ROOT_KEY_MIN_BYTES) {
    throw invalid(variable, `lowercase hex of at least ${String(F402_ROOT_KEY_MIN_BYTES)} bytes`);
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

function readWholeSeconds(
  env: Env,
  variable: string,
  defaultSec: number,
  range: { readonly min: number; readonly max: number },
): number {
  const value = optional(env, variable);
  if (value === undefined) return defaultSec;
  const seconds = /^\d{1,5}$/.test(value) ? Number(value) : 0;
  if (seconds < range.min || seconds > range.max) {
    throw invalid(variable, `an integer from ${String(range.min)} to ${String(range.max)}`);
  }
  return seconds;
}

function readCreditCapUsdCents(env: Env): bigint {
  const value = optional(env, "CREDIT_CAP_USD_CENTS");
  if (value === undefined) return BigInt(DEFAULT_CREDIT_CAP_USD_CENTS);
  const { min, max } = CREDIT_CAP_USD_CENTS_RANGE;
  const cents = /^\d{1,6}$/.test(value) ? Number(value) : 0;
  if (cents < min || cents > max) {
    throw invalid("CREDIT_CAP_USD_CENTS", `an integer from ${String(min)} to ${String(max)}`);
  }
  return BigInt(cents);
}

// Zero would refuse every top-up.
function readPositiveCount(env: Env, variable: string, fallback: number): number {
  const count = readCount(env, variable, fallback);
  if (count < 1) throw invalid(variable, `an integer from 1 to ${String(MAX_CAP)}`);
  return count;
}

function readResellerFeePpm(env: Env): bigint {
  const value = optional(env, "RESELLER_FEE_PPM");
  if (value === undefined) return BigInt(DEFAULT_RESELLER_FEE_PPM);
  const ppm = /^\d{1,7}$/.test(value) ? Number(value) : -1;
  if (ppm < 0 || ppm > 1_000_000) throw invalid("RESELLER_FEE_PPM", "an integer from 0 to 1000000");
  return BigInt(ppm);
}

function readRateSources(env: Env): RateSourceConfig[] {
  const sources: RateSourceConfig[] = [];
  if (
    optional(env, RATE_SOURCE_VARIABLES[0].url) === undefined &&
    optional(env, RATE_SOURCE_VARIABLES[1].url) !== undefined
  ) {
    throw invalid("RATE_FALLBACK_SOURCE_URL", "set together with RATE_SOURCE_URL");
  }
  for (const { url: urlVariable, field: fieldVariable } of RATE_SOURCE_VARIABLES) {
    const value = optional(env, urlVariable);
    if (value === undefined) continue;
    const url = URL.parse(value);
    if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) {
      throw invalid(urlVariable, "an http or https URL");
    }
    const field = optional(env, fieldVariable);
    if (field === undefined || !/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(field)) {
      throw invalid(fieldVariable, "a dotted path such as ckb.usd, set with the URL");
    }
    sources.push({ url: value, fieldPath: field.split(".") });
  }
  return sources;
}

function parseCount(value: string): number | undefined {
  const count = /^\d{1,7}$/.test(value) ? Number(value) : undefined;
  return count === undefined || count > MAX_CAP ? undefined : count;
}

function readCount(env: Env, variable: string, fallback: number): number {
  const value = optional(env, variable);
  if (value === undefined) return fallback;
  const count = parseCount(value);
  if (count === undefined) throw invalid(variable, `an integer from 0 to ${String(MAX_CAP)}`);
  return count;
}

function readModelCaps(env: Env): Map<string, number> {
  const caps = readNamedModelCaps(env);
  const videoCap = readCount(env, "VIDEO_DAILY_CAP", DEFAULT_VIDEO_DAILY_CAP);
  for (const { name } of VIDEO_MODELS) if (!caps.has(name)) caps.set(name, videoCap);
  return caps;
}

function readNamedModelCaps(env: Env): Map<string, number> {
  const caps = new Map<string, number>();
  const value = optional(env, "MODEL_DAILY_CAPS");
  if (value === undefined) return caps;
  for (const entry of value.split(",")) {
    const [model, count, ...rest] = entry.split(":");
    const cap = count === undefined ? undefined : parseCount(count);
    if (
      model === undefined ||
      !MODEL_NAME_PATTERN.test(model) ||
      cap === undefined ||
      rest.length > 0
    ) {
      throw invalid("MODEL_DAILY_CAPS", "a list of model:count pairs separated by commas");
    }
    caps.set(model, cap);
  }
  return caps;
}

const DEFAULT_MODEL_REFRESH_MIN = 60;
const MODEL_REFRESH_MIN_RANGE = { min: 10, max: 1440 };
const BLOCKED_MODEL_PATTERN = /^[A-Za-z0-9._/:-]{1,128}$/;

function readModelCatalog(env: Env): ModelCatalogConfig {
  const autoUpdate = optional(env, "MODEL_AUTO_UPDATE") ?? "on";
  if (autoUpdate !== "on" && autoUpdate !== "off") throw invalid("MODEL_AUTO_UPDATE", "on or off");
  const minutesText = optional(env, "MODEL_REFRESH_MIN");
  const minutes = minutesText === undefined ? DEFAULT_MODEL_REFRESH_MIN : Number(minutesText);
  if (
    !Number.isInteger(minutes) ||
    minutes < MODEL_REFRESH_MIN_RANGE.min ||
    minutes > MODEL_REFRESH_MIN_RANGE.max
  ) {
    throw invalid(
      "MODEL_REFRESH_MIN",
      `an integer from ${String(MODEL_REFRESH_MIN_RANGE.min)} to ${String(MODEL_REFRESH_MIN_RANGE.max)}`,
    );
  }
  const listed = (optional(env, "MODEL_BLOCKLIST") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  if (!listed.every((entry) => BLOCKED_MODEL_PATTERN.test(entry))) {
    throw invalid("MODEL_BLOCKLIST", "model names or OpenRouter ids separated by commas");
  }
  return {
    autoUpdate: autoUpdate === "on",
    refreshMs: minutes * 60_000,
    blocked: new Set([...DEFAULT_BLOCKED, ...listed]),
  };
}

const DEFAULT_PROVIDER_CREDIT_FLOOR_USD = "0.50";
const USD_AMOUNT_PATTERN = /^(\d{1,4})(?:\.(\d{1,2}))?$/;

function readProviderCreditFloor(env: Env): bigint {
  const text = optional(env, "PROVIDER_CREDIT_FLOOR_USD") ?? DEFAULT_PROVIDER_CREDIT_FLOOR_USD;
  const match = USD_AMOUNT_PATTERN.exec(text);
  if (match === null) throw invalid("PROVIDER_CREDIT_FLOOR_USD", "US dollars such as 0.50");
  const [, whole = "0", cents = ""] = match;
  return (BigInt(whole) * 100n + BigInt(cents.padEnd(2, "0"))) * 10_000n;
}

function readPriceMarkupPercent(env: Env): number {
  const value = optional(env, "PRICE_MARKUP_PERCENT");
  if (value === undefined) return DEFAULT_PRICE_MARKUP_PERCENT;
  const percent = /^\d{1,3}$/.test(value) ? Number(value) : -1;
  if (percent < 0 || percent > PRICE_MARKUP_PERCENT_MAX) {
    throw invalid(
      "PRICE_MARKUP_PERCENT",
      `an integer from 0 to ${String(PRICE_MARKUP_PERCENT_MAX)}`,
    );
  }
  return percent;
}

function readUsageLimits(
  env: Env,
  providerApiKeys: Readonly<Record<string, string>>,
): LedgerLimits {
  // A free try is served without a quote, so its model must be one that is priced and answered.
  // By default the first offered model: the cheapest provider model, or the simulated one.
  const offered = offeredChatModels(CHAT_MODELS, providerApiKeys, 0).map((model) => model.name);
  const freeTryModel = optional(env, "FREE_TRY_MODEL") ?? offered[0] ?? "";
  if (!MODEL_NAME_PATTERN.test(freeTryModel) || !offered.includes(freeTryModel)) {
    throw invalid(
      "FREE_TRY_MODEL",
      `an offered chat model (a provider model needs its provider key): ${offered.join(", ")}`,
    );
  }
  const unpaidChallengesPerClient = readCount(
    env,
    "UNPAID_CHALLENGES_PER_CLIENT",
    DEFAULT_UNPAID_CHALLENGES_PER_CLIENT,
  );
  // Zero would refuse every paid request.
  if (unpaidChallengesPerClient < 1) {
    throw invalid("UNPAID_CHALLENGES_PER_CLIENT", `an integer from 1 to ${String(MAX_CAP)}`);
  }
  return {
    freeTriesPerDevicePerDay: readCount(
      env,
      "FREE_TRIES_PER_DEVICE_PER_DAY",
      DEFAULT_FREE_TRIES_PER_DEVICE_PER_DAY,
    ),
    freeTryDailyCap: readCount(env, "FREE_TRY_DAILY_CAP", DEFAULT_FREE_TRY_DAILY_CAP),
    freeTryModel,
    modelDailyCaps: readModelCaps(env),
    defaultModelDailyCap: readCount(env, "MODEL_DAILY_CAP", DEFAULT_MODEL_DAILY_CAP),
    globalDailyCap: readCount(env, "GLOBAL_DAILY_CAP", DEFAULT_GLOBAL_DAILY_CAP),
    maxDevicesPerDay: MAX_DEVICES_PER_DAY,
    unpaidChallengesPerClient,
  };
}

function readClientAddressHeader(env: Env): string | undefined {
  const value = optional(env, "CLIENT_ADDRESS_HEADER");
  if (value === undefined) return undefined;
  if (!HEADER_NAME_PATTERN.test(value))
    throw invalid("CLIENT_ADDRESS_HEADER", "an HTTP header name");
  return value.toLowerCase();
}

function readOperatorToken(env: Env): string | undefined {
  const value = optional(env, "OPERATOR_TOKEN");
  if (value !== undefined && value.length < OPERATOR_TOKEN_MIN_LENGTH) {
    throw invalid("OPERATOR_TOKEN", `at least ${String(OPERATOR_TOKEN_MIN_LENGTH)} characters`);
  }
  return value;
}

// The message names the rule broken, never a key.
function readGeminiApiKeys(env: Env): string[] {
  const value = optional(env, "GEMINI_API_KEYS");
  if (value === undefined) return [];
  const keys = value.split(",").map((key) => key.trim());
  if (
    keys.length > GEMINI_API_KEYS_MAX ||
    keys.some((key) => !GEMINI_API_KEY_PATTERN.test(key)) ||
    new Set(keys).size !== keys.length
  ) {
    throw invalid(
      "GEMINI_API_KEYS",
      `up to ${String(GEMINI_API_KEYS_MAX)} different Google API keys separated by commas`,
    );
  }
  return keys;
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

function readModeration(
  env: Env,
  providerApiKeys: Readonly<Record<string, string>>,
): ModerationConfig | undefined {
  const provider = optional(env, "MODERATION_PROVIDER")?.toLowerCase();
  const baseUrl = optional(env, "MODERATION_BASE_URL");
  if (provider === undefined) {
    if (baseUrl !== undefined) throw invalid("MODERATION_BASE_URL", "set with MODERATION_PROVIDER");
    return undefined;
  }
  const providerApiKey =
    PROVIDER_NAME_PATTERN.test(provider) && Object.hasOwn(providerApiKeys, provider)
      ? providerApiKeys[provider]
      : undefined;
  if (providerApiKey === undefined) {
    throw invalid("MODERATION_PROVIDER", "a provider name with its PROVIDER_<NAME>_API_KEY set");
  }
  const url = URL.parse(baseUrl ?? DEFAULT_MODERATION_BASE_URL);
  // The provider key goes with every check, so it never travels over plain http.
  if (
    url?.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw invalid("MODERATION_BASE_URL", "an https URL without credentials, query or fragment");
  }
  return { baseUrl: url.href.replace(/\/+$/, ""), providerApiKey };
}

export function loadServiceConfig(env: Env): ServiceConfig {
  const fiberRpcToken = optional(env, "FIBER_RPC_TOKEN");
  const fiberRpcUrl = readRpcUrl(env, fiberRpcToken !== undefined);
  const rootKey = readRootKey(env);
  const fiberCurrency = readCurrency(env);
  const providerApiKeys = readProviderApiKeys(env);
  const geminiApiKeys = readGeminiApiKeys(env);
  const port = readPort(env);
  const imageHoldLimitMs = readImageHoldLimitMs(env);
  const rateStaleAfterSec = readWholeSeconds(
    env,
    "RATE_STALE_AFTER_SEC",
    DEFAULT_RATE_STALE_AFTER_SEC,
    RATE_STALE_AFTER_SEC_RANGE,
  );
  const rateRefreshSec = readWholeSeconds(
    env,
    "RATE_REFRESH_SEC",
    DEFAULT_RATE_REFRESH_SEC,
    RATE_REFRESH_SEC_RANGE,
  );
  const quoteValiditySec = readWholeSeconds(
    env,
    "QUOTE_VALID_SEC",
    DEFAULT_QUOTE_VALID_SEC,
    QUOTE_VALID_SEC_RANGE,
  );
  // A refresh no more often than the staleness limit lets every rate go stale before the next read.
  if (rateRefreshSec >= rateStaleAfterSec) {
    throw invalid("RATE_REFRESH_SEC", "smaller than RATE_STALE_AFTER_SEC");
  }
  const resellerFeePpm = readResellerFeePpm(env);
  const priceMarkupPercent = readPriceMarkupPercent(env);
  const modelCatalog = readModelCatalog(env);
  const providerCreditFloorUsdMicros = readProviderCreditFloor(env);
  const rateSources = readRateSources(env);
  const host = optional(env, "SERVICE_HOST") ?? DEFAULT_HOST;
  const usageLimits = readUsageLimits(env, providerApiKeys);
  const moderation = readModeration(env, providerApiKeys);
  const operatorToken = readOperatorToken(env);
  const clientAddressHeader = readClientAddressHeader(env);
  // A rate URL may carry an API key, so it is redacted like a secret.
  const secretValues = [
    rootKey.hex,
    ...Object.values(providerApiKeys),
    ...geminiApiKeys,
    ...rateSources.map((source) => source.url),
  ];
  if (fiberRpcToken !== undefined) secretValues.push(fiberRpcToken);
  if (operatorToken !== undefined) secretValues.push(operatorToken);
  return {
    host,
    port,
    fiberRpcUrl,
    ...(fiberRpcToken === undefined ? {} : { fiberRpcToken }),
    fiberCurrency,
    f402RootKey: rootKey.bytes,
    imageHoldLimitMs,
    rateStaleAfterMs: rateStaleAfterSec * 1000,
    rateRefreshMs: rateRefreshSec * 1000,
    quoteValiditySec,
    resellerFeePpm,
    priceMarkupPercent,
    modelCatalog,
    providerCreditFloorUsdMicros,
    rateSources,
    providerApiKeys,
    geminiApiKeys,
    ...(moderation === undefined ? {} : { moderation }),
    usageFile: optional(env, "USAGE_FILE") ?? DEFAULT_USAGE_FILE,
    usedTokensFile: optional(env, "USED_TOKENS_FILE") ?? DEFAULT_USED_TOKENS_FILE,
    creditCapUsdCents: readCreditCapUsdCents(env),
    creditFile: optional(env, "CREDIT_FILE") ?? DEFAULT_CREDIT_FILE,
    shareDir: optional(env, "SHARE_DIR") ?? DEFAULT_SHARE_DIR,
    syncDir: optional(env, "SYNC_DIR") ?? DEFAULT_SYNC_DIR,
    topUpLimits: {
      unpaidPerClient: readPositiveCount(
        env,
        "CREDIT_UNPAID_TOPUPS_PER_CLIENT",
        DEFAULT_UNPAID_TOPUPS_PER_CLIENT,
      ),
      unpaidMax: readPositiveCount(env, "CREDIT_UNPAID_TOPUPS_MAX", DEFAULT_UNPAID_TOPUPS_MAX),
    },
    usageLimits,
    toolDailyCap: readCount(env, "TOOL_DAILY_CAP", DEFAULT_TOOL_DAILY_CAP),
    ...(operatorToken === undefined ? {} : { operatorToken }),
    ...(clientAddressHeader === undefined ? {} : { clientAddressHeader }),
    secretValues,
  };
}
