import { describe, expect, it } from "vitest";
import { loadServiceConfig, ServiceConfigError } from "#src/config.ts";

const TEST_ROOT_KEY_HEX = "ab".repeat(32);
const TEST_RPC_TOKEN = "test-rpc-token-not-a-secret";
const TEST_PROVIDER_API_KEY = "test-provider-api-key";

const fullEnv = {
  FIBER_RPC_URL: "http://127.0.0.1:8227",
  FIBER_CURRENCY: "Fibd",
  F402_ROOT_KEY: TEST_ROOT_KEY_HEX,
  FIBER_RPC_TOKEN: TEST_RPC_TOKEN,
  PROVIDER_EXAMPLE_API_KEY: TEST_PROVIDER_API_KEY,
};

function configErrorOf(env: Record<string, string | undefined>): ServiceConfigError {
  try {
    loadServiceConfig(env);
  } catch (error) {
    if (error instanceof ServiceConfigError) return error;
    throw error;
  }
  throw new Error("expected loadServiceConfig to throw");
}

describe("loadServiceConfig", () => {
  it("refuses an environment without FIBER_RPC_URL and names the variable", () => {
    const error = configErrorOf({ ...fullEnv, FIBER_RPC_URL: undefined });
    expect(error.code).toBe("CONFIG_MISSING");
    expect(error.variable).toBe("FIBER_RPC_URL");
    expect(error.message).toContain("FIBER_RPC_URL");
  });

  it("refuses a missing FIBER_CURRENCY, or one that is not Fibb, Fibt or Fibd", () => {
    expect(configErrorOf({ ...fullEnv, FIBER_CURRENCY: undefined })).toMatchObject({
      code: "CONFIG_MISSING",
      variable: "FIBER_CURRENCY",
    });
    for (const value of ["fibd", "CKB", "Fibx"]) {
      expect(configErrorOf({ ...fullEnv, FIBER_CURRENCY: value })).toMatchObject({
        code: "CONFIG_INVALID",
        variable: "FIBER_CURRENCY",
      });
    }
  });

  it("refuses a missing or empty F402_ROOT_KEY", () => {
    for (const value of [undefined, ""]) {
      const error = configErrorOf({ ...fullEnv, F402_ROOT_KEY: value });
      expect(error.code).toBe("CONFIG_MISSING");
      expect(error.variable).toBe("F402_ROOT_KEY");
      expect(error.message).toContain("F402_ROOT_KEY");
    }
  });

  it("reads the root key from the former name L402_ROOT_KEY when F402_ROOT_KEY is not set", () => {
    const config = loadServiceConfig({
      ...fullEnv,
      F402_ROOT_KEY: undefined,
      L402_ROOT_KEY: "cd".repeat(32),
    });
    expect(config.f402RootKey).toEqual(new Uint8Array(32).fill(0xcd));
    const error = configErrorOf({ ...fullEnv, F402_ROOT_KEY: undefined, L402_ROOT_KEY: "abc" });
    expect(error).toMatchObject({ code: "CONFIG_INVALID", variable: "L402_ROOT_KEY" });
  });

  it("prefers F402_ROOT_KEY when both names are set", () => {
    const config = loadServiceConfig({ ...fullEnv, L402_ROOT_KEY: "cd".repeat(32) });
    expect(config.f402RootKey).toEqual(new Uint8Array(32).fill(0xab));
  });

  it("refuses a short or non-hex F402_ROOT_KEY without echoing it", () => {
    for (const value of ["ab".repeat(31), "zz".repeat(32), "AB".repeat(32), "abc"]) {
      const error = configErrorOf({ ...fullEnv, F402_ROOT_KEY: value });
      expect(error.code).toBe("CONFIG_INVALID");
      expect(error.variable).toBe("F402_ROOT_KEY");
      expect(error.message).not.toContain(value);
    }
  });

  it("refuses a FIBER_RPC_URL that is not an http or https URL", () => {
    for (const value of ["not a url", "ftp://127.0.0.1:8227"]) {
      const error = configErrorOf({ ...fullEnv, FIBER_RPC_URL: value });
      expect(error.code).toBe("CONFIG_INVALID");
      expect(error.variable).toBe("FIBER_RPC_URL");
    }
  });

  it("refuses a FIBER_RPC_URL carrying a username or password without echoing it", () => {
    for (const value of [
      "http://test-user:test-pass@127.0.0.1:8227",
      "http://test-user@127.0.0.1:8227",
    ]) {
      const error = configErrorOf({ ...fullEnv, FIBER_RPC_URL: value });
      expect(error.code).toBe("CONFIG_INVALID");
      expect(error.variable).toBe("FIBER_RPC_URL");
      expect(error.message).not.toContain("test-user");
      expect(error.message).not.toContain("test-pass");
    }
  });

  it("refuses a token sent over plain http to a host that is not loopback", () => {
    const error = configErrorOf({ ...fullEnv, FIBER_RPC_URL: "http://node.example:8227" });
    expect(error.code).toBe("CONFIG_INVALID");
    expect(error.variable).toBe("FIBER_RPC_URL");
    expect(error.message).not.toContain("node.example");
  });

  it("accepts a token over https, or over http to a loopback host", () => {
    for (const url of [
      "https://node.example:8227",
      "http://127.0.0.1:8227",
      "http://localhost:8227",
      "http://[::1]:8227",
    ]) {
      expect(loadServiceConfig({ ...fullEnv, FIBER_RPC_URL: url }).fiberRpcUrl).toBe(url);
    }
  });

  it("accepts plain http to a host that is not loopback without a token", () => {
    const env = {
      ...fullEnv,
      FIBER_RPC_URL: "http://node.example:8227",
      FIBER_RPC_TOKEN: undefined,
    };
    expect(loadServiceConfig(env).fiberRpcUrl).toBe("http://node.example:8227");
  });

  it("refuses a SERVICE_PORT outside 1 to 65535 or not an integer", () => {
    for (const value of ["0", "70000", "80a", "-1", "8.5"]) {
      const error = configErrorOf({ ...fullEnv, SERVICE_PORT: value });
      expect(error.code).toBe("CONFIG_INVALID");
      expect(error.variable).toBe("SERVICE_PORT");
    }
  });

  it("reads a full environment with defaults for the host and port", () => {
    const config = loadServiceConfig(fullEnv);
    expect(config.host).toBe("127.0.0.1");
    expect(config.port).toBe(8080);
    expect(config.fiberRpcUrl).toBe("http://127.0.0.1:8227");
    expect(config.fiberRpcToken).toBe(TEST_RPC_TOKEN);
    expect(config.fiberCurrency).toBe("Fibd");
    expect(config.f402RootKey).toEqual(new Uint8Array(32).fill(0xab));
    expect(config.providerApiKeys).toEqual({ example: TEST_PROVIDER_API_KEY });
  });

  it("reads SERVICE_HOST and SERVICE_PORT when set", () => {
    const config = loadServiceConfig({ ...fullEnv, SERVICE_HOST: "0.0.0.0", SERVICE_PORT: "9000" });
    expect(config.host).toBe("0.0.0.0");
    expect(config.port).toBe(9000);
  });

  it("leaves the RPC token out when it is not set", () => {
    const config = loadServiceConfig({ ...fullEnv, FIBER_RPC_TOKEN: undefined });
    expect(config.fiberRpcToken).toBeUndefined();
  });

  it("lists every secret value for the logger to redact", () => {
    const config = loadServiceConfig(fullEnv);
    expect([...config.secretValues].sort()).toEqual(
      [TEST_ROOT_KEY_HEX, TEST_RPC_TOKEN, TEST_PROVIDER_API_KEY].sort(),
    );
  });

  it("holds an image payment for at most 600 s unless IMAGE_HOLD_LIMIT_SEC is set", () => {
    expect(loadServiceConfig(fullEnv).imageHoldLimitMs).toBe(600_000);
    const config = loadServiceConfig({ ...fullEnv, IMAGE_HOLD_LIMIT_SEC: "180" });
    expect(config.imageHoldLimitMs).toBe(180_000);
  });

  it("refuses an IMAGE_HOLD_LIMIT_SEC outside 180 to 3600 or not an integer", () => {
    for (const value of ["179", "3601", "60.5", "-600", "ten"]) {
      expect(configErrorOf({ ...fullEnv, IMAGE_HOLD_LIMIT_SEC: value })).toMatchObject({
        code: "CONFIG_INVALID",
        variable: "IMAGE_HOLD_LIMIT_SEC",
      });
    }
  });

  it("defaults to a 120 s staleness limit, 60 s validity, 30 s refresh and a 10% fee", () => {
    const config = loadServiceConfig(fullEnv);
    expect(config).toMatchObject({
      rateStaleAfterMs: 120_000,
      quoteValiditySec: 60,
      rateRefreshMs: 30_000,
      resellerFeePpm: 100_000n,
      rateSources: [],
    });
  });

  it("reads the rate limits, the fee and the sources from the environment", () => {
    const config = loadServiceConfig({
      ...fullEnv,
      RATE_STALE_AFTER_SEC: "300",
      QUOTE_VALID_SEC: "30",
      RATE_REFRESH_SEC: "10",
      RESELLER_FEE_PPM: "50000",
      RATE_SOURCE_URL: "https://rates.example.invalid/a?key=k1",
      RATE_SOURCE_FIELD: "ckb.usd",
      RATE_FALLBACK_SOURCE_URL: "https://rates.example.invalid/b",
      RATE_FALLBACK_SOURCE_FIELD: "price",
    });
    expect(config).toMatchObject({
      rateStaleAfterMs: 300_000,
      quoteValiditySec: 30,
      rateRefreshMs: 10_000,
      resellerFeePpm: 50_000n,
      rateSources: [
        { url: "https://rates.example.invalid/a?key=k1", fieldPath: ["ckb", "usd"] },
        { url: "https://rates.example.invalid/b", fieldPath: ["price"] },
      ],
    });
    expect(config.secretValues).toContain("https://rates.example.invalid/a?key=k1");
  });

  it("refuses an out-of-range rate setting with CONFIG_INVALID naming the variable", () => {
    const cases: [string, string][] = [
      ["RATE_STALE_AFTER_SEC", "5"],
      ["RATE_STALE_AFTER_SEC", "abc"],
      ["RATE_REFRESH_SEC", "0"],
      ["QUOTE_VALID_SEC", "99999"],
      ["RESELLER_FEE_PPM", "1000001"],
      ["RESELLER_FEE_PPM", "-1"],
      ["RATE_SOURCE_URL", "ftp://rates.example.invalid"],
    ];
    for (const [variable, value] of cases) {
      const env = { ...fullEnv, RATE_SOURCE_FIELD: "ckb.usd", [variable]: value };
      expect(configErrorOf(env)).toMatchObject({ code: "CONFIG_INVALID", variable });
    }
  });

  it("refuses a RATE_REFRESH_SEC that is not smaller than RATE_STALE_AFTER_SEC", () => {
    for (const refresh of ["120", "200"]) {
      expect(configErrorOf({ ...fullEnv, RATE_REFRESH_SEC: refresh })).toMatchObject({
        code: "CONFIG_INVALID",
        variable: "RATE_REFRESH_SEC",
      });
    }
    expect(configErrorOf({ ...fullEnv, RATE_STALE_AFTER_SEC: "20" })).toMatchObject({
      variable: "RATE_REFRESH_SEC",
    });
  });

  it("refuses a rate source URL without its field, and a fallback without a primary", () => {
    expect(
      configErrorOf({ ...fullEnv, RATE_SOURCE_URL: "https://rates.example.invalid" }),
    ).toMatchObject({
      code: "CONFIG_INVALID",
      variable: "RATE_SOURCE_FIELD",
    });
    expect(
      configErrorOf({
        ...fullEnv,
        RATE_FALLBACK_SOURCE_URL: "https://rates.example.invalid",
        RATE_FALLBACK_SOURCE_FIELD: "ckb.usd",
      }),
    ).toMatchObject({ code: "CONFIG_INVALID", variable: "RATE_FALLBACK_SOURCE_URL" });
  });

  it("defaults to five free tries and placeholder caps", () => {
    const { usageLimits, usageFile, usedTokensFile, operatorToken } = loadServiceConfig(fullEnv);
    expect(usageLimits).toMatchObject({
      freeTriesPerDevicePerDay: 5,
      freeTriesPerClientPerDay: 50,
      freeTryDailyCap: 200,
      defaultModelDailyCap: 500,
      globalDailyCap: 1000,
      freeTryModel: "test-model",
    });
    expect(usageFile).toBe("data/usage.json");
    expect(usedTokensFile).toBe("data/used-tokens.json");
    expect(operatorToken).toBeUndefined();
  });

  it("reads caps, per-model caps, the usage and used tokens files from the environment", () => {
    const config = loadServiceConfig({
      ...fullEnv,
      GLOBAL_DAILY_CAP: "0",
      MODEL_DAILY_CAPS: "a:1,b/c:2",
      USAGE_FILE: "/var/usage.json",
      USED_TOKENS_FILE: "/var/used-tokens.json",
    });
    expect(config.usageLimits.globalDailyCap).toBe(0);
    expect([...config.usageLimits.modelDailyCaps]).toEqual([
      ["a", 1],
      ["b/c", 2],
      ["grok-video-lite", 10],
      ["veo-3.1-lite", 10],
      ["veo-3.1-fast", 10],
    ]);
    expect(config.usageFile).toBe("/var/usage.json");
    expect(config.usedTokensFile).toBe("/var/used-tokens.json");
  });

  it("caps each video model at VIDEO_DAILY_CAP a day unless MODEL_DAILY_CAPS names it", () => {
    const caps = loadServiceConfig({
      ...fullEnv,
      VIDEO_DAILY_CAP: "3",
      MODEL_DAILY_CAPS: "veo-3.1-fast:1",
    }).usageLimits.modelDailyCaps;
    expect(caps.get("veo-3.1-fast")).toBe(1);
    expect(caps.get("veo-3.1-lite")).toBe(3);
    expect(caps.get("grok-video-lite")).toBe(3);
    expect(loadServiceConfig(fullEnv).usageLimits.modelDailyCaps.get("veo-3.1-lite")).toBe(10);
    expect(configErrorOf({ ...fullEnv, VIDEO_DAILY_CAP: "x" })).toMatchObject({
      code: "CONFIG_INVALID",
      variable: "VIDEO_DAILY_CAP",
    });
  });

  it("caps each tool at TOOL_DAILY_CAP paid calls a day, 1000 unless set", () => {
    expect(loadServiceConfig(fullEnv).toolDailyCap).toBe(1000);
    expect(loadServiceConfig({ ...fullEnv, TOOL_DAILY_CAP: "0" }).toolDailyCap).toBe(0);
    expect(configErrorOf({ ...fullEnv, TOOL_DAILY_CAP: "-1" })).toMatchObject({
      code: "CONFIG_INVALID",
      variable: "TOOL_DAILY_CAP",
    });
  });

  it("keeps shared apps in data/shares unless SHARE_DIR names another folder", () => {
    expect(loadServiceConfig(fullEnv).shareDir).toBe("data/shares");
    expect(loadServiceConfig({ ...fullEnv, SHARE_DIR: "/var/shares" }).shareDir).toBe(
      "/var/shares",
    );
  });

  it("defaults the credit cap to 1000 US cents and the credit file to data/credit.json", () => {
    const { creditCapUsdCents, creditFile } = loadServiceConfig(fullEnv);
    expect(creditCapUsdCents).toBe(1000n);
    expect(creditFile).toBe("data/credit.json");
  });

  it("reads CREDIT_CAP_USD_CENTS and CREDIT_FILE from the environment", () => {
    const config = loadServiceConfig({
      ...fullEnv,
      CREDIT_CAP_USD_CENTS: "2500",
      CREDIT_FILE: "/var/credit.json",
    });
    expect(config.creditCapUsdCents).toBe(2500n);
    expect(config.creditFile).toBe("/var/credit.json");
  });

  it("bounds unpaid top-ups at 20 per client and 10000 in all by default, or as set", () => {
    expect(loadServiceConfig(fullEnv).topUpLimits).toEqual({
      unpaidPerClient: 20,
      unpaidMax: 10_000,
    });
    const config = loadServiceConfig({
      ...fullEnv,
      CREDIT_UNPAID_TOPUPS_PER_CLIENT: "3",
      CREDIT_UNPAID_TOPUPS_MAX: "50",
    });
    expect(config.topUpLimits).toEqual({ unpaidPerClient: 3, unpaidMax: 50 });
    for (const variable of ["CREDIT_UNPAID_TOPUPS_PER_CLIENT", "CREDIT_UNPAID_TOPUPS_MAX"]) {
      for (const value of ["0", "-1", "x", "1000001"]) {
        expect(configErrorOf({ ...fullEnv, [variable]: value })).toMatchObject({
          code: "CONFIG_INVALID",
          variable,
        });
      }
    }
  });

  it("refuses a CREDIT_CAP_USD_CENTS outside 1 to 100000", () => {
    for (const value of ["0", "-1", "1.5", "ten", "100001"]) {
      expect(configErrorOf({ ...fullEnv, CREDIT_CAP_USD_CENTS: value })).toMatchObject({
        code: "CONFIG_INVALID",
        variable: "CREDIT_CAP_USD_CENTS",
      });
    }
  });

  it("names the variable of an invalid cap", () => {
    for (const variable of [
      "FREE_TRIES_PER_DEVICE_PER_DAY",
      "FREE_TRY_DAILY_CAP",
      "MODEL_DAILY_CAP",
      "GLOBAL_DAILY_CAP",
    ]) {
      for (const value of ["-1", "1.5", "many", "1000001"]) {
        expect(configErrorOf({ ...fullEnv, [variable]: value })).toMatchObject({
          code: "CONFIG_INVALID",
          variable,
        });
      }
    }
  });

  it("refuses a bad MODEL_DAILY_CAPS entry", () => {
    for (const value of ["a", "a:x", ":3", "a:1:2", "a:1,"]) {
      expect(configErrorOf({ ...fullEnv, MODEL_DAILY_CAPS: value })).toMatchObject({
        code: "CONFIG_INVALID",
        variable: "MODEL_DAILY_CAPS",
      });
    }
  });

  it("refuses a FREE_TRY_MODEL that has no price", () => {
    expect(configErrorOf({ ...fullEnv, FREE_TRY_MODEL: "gpt-5-typo" })).toMatchObject({
      code: "CONFIG_INVALID",
      variable: "FREE_TRY_MODEL",
    });
  });

  it("follows OpenRouter's model lists hourly by default, with the default models blocked", () => {
    const { modelCatalog } = loadServiceConfig(fullEnv);
    expect(modelCatalog.autoUpdate).toBe(true);
    expect(modelCatalog.refreshMs).toBe(3_600_000);
    expect(modelCatalog.blocked.has("x-ai/grok-4.7")).toBe(true);
    const custom = loadServiceConfig({
      ...fullEnv,
      MODEL_AUTO_UPDATE: "off",
      MODEL_REFRESH_MIN: "30",
      MODEL_BLOCKLIST: "gpt-5.5, openai/gpt-5.6-sol",
    }).modelCatalog;
    expect(custom).toMatchObject({ autoUpdate: false, refreshMs: 1_800_000 });
    expect([...custom.blocked]).toEqual(expect.arrayContaining(["gpt-5.5", "openai/gpt-5.6-sol"]));
  });

  it("refuses a bad MODEL_AUTO_UPDATE, MODEL_REFRESH_MIN or MODEL_BLOCKLIST", () => {
    for (const [variable, value] of [
      ["MODEL_AUTO_UPDATE", "yes"],
      ["MODEL_REFRESH_MIN", "5"],
      ["MODEL_REFRESH_MIN", "2000"],
      ["MODEL_REFRESH_MIN", "1.5"],
      ["MODEL_BLOCKLIST", "a b"],
    ] as const) {
      expect(configErrorOf({ ...fullEnv, [variable]: value })).toMatchObject({
        code: "CONFIG_INVALID",
        variable,
      });
    }
  });

  it("pauses new uses below $0.50 of provider credit by default; reads a floor in dollars", () => {
    expect(loadServiceConfig(fullEnv).providerCreditFloorUsdMicros).toBe(500_000n);
    const floor = (value: string) =>
      loadServiceConfig({ ...fullEnv, PROVIDER_CREDIT_FLOOR_USD: value })
        .providerCreditFloorUsdMicros;
    expect([floor("2"), floor("1.5"), floor("0")]).toEqual([2_000_000n, 1_500_000n, 0n]);
    for (const value of ["-1", "0.505", "abc", "10000"]) {
      expect(configErrorOf({ ...fullEnv, PROVIDER_CREDIT_FLOOR_USD: value })).toMatchObject({
        code: "CONFIG_INVALID",
        variable: "PROVIDER_CREDIT_FLOOR_USD",
      });
    }
  });

  it("accepts a provider model as FREE_TRY_MODEL once its provider key is set", () => {
    const config = loadServiceConfig({
      ...fullEnv,
      PROVIDER_OPENROUTER_API_KEY: "test-openrouter-key",
      FREE_TRY_MODEL: "claude-haiku-5.5",
    });
    expect(config.usageLimits.freeTryModel).toBe("claude-haiku-5.5");
  });

  it("refuses a provider model as FREE_TRY_MODEL while its provider key is missing", () => {
    expect(configErrorOf({ ...fullEnv, FREE_TRY_MODEL: "claude-haiku-5.5" })).toMatchObject({
      code: "CONFIG_INVALID",
      variable: "FREE_TRY_MODEL",
    });
  });

  it("allows ten unpaid challenges per client by default; reads the limit and header", () => {
    const defaults = loadServiceConfig(fullEnv);
    expect(defaults.usageLimits.unpaidChallengesPerClient).toBe(10);
    expect(defaults.clientAddressHeader).toBeUndefined();
    const config = loadServiceConfig({
      ...fullEnv,
      UNPAID_CHALLENGES_PER_CLIENT: "3",
      CLIENT_ADDRESS_HEADER: "X-Forwarded-For",
    });
    expect(config.usageLimits.unpaidChallengesPerClient).toBe(3);
    expect(config.clientAddressHeader).toBe("x-forwarded-for");
  });

  it("refuses UNPAID_CHALLENGES_PER_CLIENT=0 and a CLIENT_ADDRESS_HEADER not a header name", () => {
    for (const value of ["0", "-1", "many"]) {
      expect(configErrorOf({ ...fullEnv, UNPAID_CHALLENGES_PER_CLIENT: value })).toMatchObject({
        code: "CONFIG_INVALID",
        variable: "UNPAID_CHALLENGES_PER_CLIENT",
      });
    }
    expect(configErrorOf({ ...fullEnv, CLIENT_ADDRESS_HEADER: "bad header" })).toMatchObject({
      code: "CONFIG_INVALID",
      variable: "CLIENT_ADDRESS_HEADER",
    });
  });

  it("reads GEMINI_API_KEYS in order, each one redacted, and none when unset", () => {
    expect(loadServiceConfig(fullEnv).geminiApiKeys).toEqual([]);
    const first = "AQ.first-test-key-not-a-real-one";
    const second = "AIzaSecond_test-key-not-a-real-one";
    const config = loadServiceConfig({ ...fullEnv, GEMINI_API_KEYS: ` ${first} ,${second}` });
    expect(config.geminiApiKeys).toEqual([first, second]);
    expect(config.secretValues).toContain(first);
    expect(config.secretValues).toContain(second);
  });

  it("refuses GEMINI_API_KEYS with an empty, malformed, repeated or eleventh key", () => {
    const key = (n: number): string => `AQ.test-key-number-${String(n).padStart(2, "0")}-abcdef`;
    for (const value of [
      `${key(1)},`,
      `${key(1)},,${key(2)}`,
      "short",
      `${key(1)} ${key(2)}`,
      `${key(1)},${key(1)}`,
      Array.from({ length: 11 }, (_, index) => key(index)).join(","),
    ]) {
      expect(configErrorOf({ ...fullEnv, GEMINI_API_KEYS: value })).toMatchObject({
        code: "CONFIG_INVALID",
        variable: "GEMINI_API_KEYS",
      });
    }
  });

  it("never puts a Gemini key in its error message", () => {
    const secret = "AQ.a-secret-key-that-is-valid-enough";
    const error = configErrorOf({ ...fullEnv, GEMINI_API_KEYS: `${secret},${secret}` });
    expect(error.message).not.toContain(secret);
  });

  it("refuses an OPERATOR_TOKEN under 32 characters and redacts a valid one", () => {
    expect(configErrorOf({ ...fullEnv, OPERATOR_TOKEN: "short" })).toMatchObject({
      code: "CONFIG_INVALID",
      variable: "OPERATOR_TOKEN",
    });
    const token = "t".repeat(32);
    const config = loadServiceConfig({ ...fullEnv, OPERATOR_TOKEN: token });
    expect(config.operatorToken).toBe(token);
    expect(config.secretValues).toContain(token);
  });

  it("turns moderation on with a provider key and refuses a missing key or a plain URL", () => {
    expect(loadServiceConfig(fullEnv).moderation).toBeUndefined();
    const env = { ...fullEnv, MODERATION_PROVIDER: "openai", PROVIDER_OPENAI_API_KEY: "sk-mod" };
    expect(loadServiceConfig(env).moderation).toEqual({
      baseUrl: "https://api.openai.com/v1",
      providerApiKey: "sk-mod",
    });
    expect(loadServiceConfig(env).secretValues).toContain("sk-mod");
    expect(configErrorOf({ ...fullEnv, MODERATION_PROVIDER: "openai" })).toMatchObject({
      code: "CONFIG_INVALID",
      variable: "MODERATION_PROVIDER",
    });
    for (const bad of [
      { ...env, MODERATION_BASE_URL: "http://m.example/v1" },
      { ...env, MODERATION_BASE_URL: "https://m.example/v1?x=1" },
      { ...fullEnv, MODERATION_BASE_URL: "https://m.example/v1" },
    ]) {
      expect(configErrorOf(bad)).toMatchObject({
        code: "CONFIG_INVALID",
        variable: "MODERATION_BASE_URL",
      });
    }
  });
});
