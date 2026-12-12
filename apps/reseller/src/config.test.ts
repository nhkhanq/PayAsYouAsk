import { describe, expect, it } from "vitest";
import { loadCkbConfig, loadResellerConfig, ResellerConfigError } from "#src/config.ts";

const OPERATOR_TOKEN = "operator-token-for-config-tests-0123456789";
const BASE_ENV = {
  CKB_NETWORK: "testnet",
  VOUCHER_WALLET_KEY_FILE: "/tmp/voucher-wallet-key",
  VOUCHER_STORE_FILE: "/tmp/vouchers.json",
  OPERATOR_TOKEN,
  FIBER_RPC_URL: "http://127.0.0.1:8227/",
  SERVICE_NODE_PUBKEY: `02${"5e".repeat(32)}`,
  FEE_LEDGER_FILE: "/tmp/fee-ledger.json",
};

function configError(env: Record<string, string | undefined>): ResellerConfigError {
  try {
    loadResellerConfig(env);
  } catch (error) {
    if (error instanceof ResellerConfigError) return error;
    throw error;
  }
  throw new Error("expected a configuration error");
}

describe("loadResellerConfig", () => {
  it("loads the defaults: loopback host, simulated rate, 90 s confirmation wait", () => {
    const config = loadResellerConfig(BASE_ENV);
    expect(config.host).toBe("127.0.0.1");
    expect(config.port).toBe(8090);
    expect(config.ckbRateMicroUsdCentsPerCkb).toBe(100_000n);
    expect(config.isRateSimulated).toBe(true);
    expect(config.redeemConfirmWaitMs).toBe(90_000);
    expect(config.ckbRpcUrl).toBeUndefined();
    expect(config.secretValues).toContain(OPERATOR_TOKEN);
  });

  it.each([
    "CKB_NETWORK",
    "VOUCHER_WALLET_KEY_FILE",
    "VOUCHER_STORE_FILE",
    "OPERATOR_TOKEN",
    "FIBER_RPC_URL",
    "SERVICE_NODE_PUBKEY",
    "FEE_LEDGER_FILE",
  ])("refuses a missing %s with CONFIG_MISSING naming it", (variable) => {
    const error = configError({ ...BASE_ENV, [variable]: undefined });
    expect(error.code).toBe("CONFIG_MISSING");
    expect(error.variable).toBe(variable);
    expect(error.message).toContain(variable);
  });

  it("refuses any network other than testnet", () => {
    const error = configError({ ...BASE_ENV, CKB_NETWORK: "mainnet" });
    expect(error.code).toBe("CONFIG_INVALID");
    expect(error.variable).toBe("CKB_NETWORK");
  });

  it("refuses a short operator token without echoing it", () => {
    const error = configError({ ...BASE_ENV, OPERATOR_TOKEN: "short-secret" });
    expect(error.code).toBe("CONFIG_INVALID");
    expect(error.message).not.toContain("short-secret");
  });

  it("refuses a plain http RPC URL beyond loopback and redacts an accepted one", () => {
    expect(configError({ ...BASE_ENV, CKB_RPC_URL: "http://testnet.example/" }).variable).toBe(
      "CKB_RPC_URL",
    );
    const config = loadResellerConfig({ ...BASE_ENV, CKB_RPC_URL: "https://testnet.ckb.dev/" });
    expect(config.ckbRpcUrl).toBe("https://testnet.ckb.dev/");
    expect(config.secretValues).toContain("https://testnet.ckb.dev/");
  });

  it.each([
    ["VOUCHER_CKB_RATE_MICRO_USD_CENTS_PER_CKB", "0"],
    ["VOUCHER_CKB_RATE_MICRO_USD_CENTS_PER_CKB", "1.5"],
    ["RESELLER_PORT", "70000"],
    ["REDEEM_CONFIRM_WAIT_SEC", "0"],
    ["APP_ORIGIN", "https://app.example/path"],
  ])("refuses %s=%s with CONFIG_INVALID", (variable, value) => {
    const error = configError({ ...BASE_ENV, [variable]: value });
    expect(error.code).toBe("CONFIG_INVALID");
    expect(error.variable).toBe(variable);
  });

  it("reads a configured rate, port, wait and app origin", () => {
    const config = loadResellerConfig({
      ...BASE_ENV,
      VOUCHER_CKB_RATE_MICRO_USD_CENTS_PER_CKB: "700000",
      RESELLER_PORT: "9000",
      REDEEM_CONFIRM_WAIT_SEC: "30",
      APP_ORIGIN: "https://app.example",
    });
    expect(config.ckbRateMicroUsdCentsPerCkb).toBe(700_000n);
    expect(config.port).toBe(9000);
    expect(config.redeemConfirmWaitMs).toBe(30_000);
    expect(config.appOrigin).toBe("https://app.example");
  });
});

describe("loadResellerConfig: the service for credit", () => {
  it("leaves SERVICE_URL unset by default, so redeeming to credit is off", () => {
    expect(loadResellerConfig(BASE_ENV).serviceUrl).toBeUndefined();
  });

  it("reads an https SERVICE_URL, or http on loopback, without a trailing slash", () => {
    expect(
      loadResellerConfig({ ...BASE_ENV, SERVICE_URL: "https://service.example/" }).serviceUrl,
    ).toBe("https://service.example");
    expect(
      loadResellerConfig({ ...BASE_ENV, SERVICE_URL: "http://127.0.0.1:8080" }).serviceUrl,
    ).toBe("http://127.0.0.1:8080");
  });

  it("refuses plain http beyond loopback, a username or not a URL", () => {
    for (const value of ["http://service.example", "https://user:pw@service.example", "nope"]) {
      const error = configError({ ...BASE_ENV, SERVICE_URL: value });
      expect(error).toMatchObject({ code: "CONFIG_INVALID", variable: "SERVICE_URL" });
      expect(error.message).not.toContain(value);
    }
  });
});

describe("loadResellerConfig: the node and the dashboard", () => {
  it("defaults the low-float alert to 1,000 CKB in shannons and the poll to 60 s", () => {
    const config = loadResellerConfig(BASE_ENV);
    expect(config.lowFloatThresholdShannons).toBe(100_000_000_000n);
    expect(config.channelPollIntervalMs).toBe(60_000);
    expect(config.fiberRpcUrl).toBe("http://127.0.0.1:8227/");
    expect(config.feeLedgerFile).toBe("/tmp/fee-ledger.json");
  });

  it("reads the service pubkey with or without 0x, in any case, as lowercase hex", () => {
    const config = loadResellerConfig({
      ...BASE_ENV,
      SERVICE_NODE_PUBKEY: `0x03${"AB".repeat(32)}`,
    });
    expect(config.serviceNodePubkey).toBe(`03${"ab".repeat(32)}`);
  });

  it.each([
    ["SERVICE_NODE_PUBKEY", `04${"5e".repeat(32)}`],
    ["SERVICE_NODE_PUBKEY", `02${"5e".repeat(31)}`],
    ["SERVICE_NODE_PUBKEY", `02${"zz".repeat(32)}`],
    ["FIBER_RPC_URL", "http://user:pass@127.0.0.1:8227/"],
    ["FIBER_RPC_URL", "ws://127.0.0.1:8227/"],
    ["FIBER_RPC_URL", "not a url"],
    ["SERVICE_CHANNEL_MAX_IN_FLIGHT", "0"],
    ["SERVICE_CHANNEL_MAX_IN_FLIGHT", "121"],
    ["SERVICE_CHANNEL_MAX_IN_FLIGHT", "2.5"],
    ["LOW_FLOAT_THRESHOLD_CKB", "1.5"],
    ["LOW_FLOAT_THRESHOLD_CKB", "-1"],
    ["LOW_FLOAT_THRESHOLD_CKB", "10000001"],
    ["CHANNEL_POLL_INTERVAL_SEC", "4"],
    ["CHANNEL_POLL_INTERVAL_SEC", "3601"],
  ])("refuses %s=%s with CONFIG_INVALID", (variable, value) => {
    const error = configError({ ...BASE_ENV, [variable]: value });
    expect(error.code).toBe("CONFIG_INVALID");
    expect(error.variable).toBe(variable);
  });

  it("refuses plain http beyond loopback when a node token is set, and redacts the token", () => {
    const token = "fiber-node-token-value";
    const error = configError({
      ...BASE_ENV,
      FIBER_RPC_URL: "http://node.example:8227/",
      FIBER_RPC_TOKEN: token,
    });
    expect(error.variable).toBe("FIBER_RPC_URL");
    expect(error.message).not.toContain(token);
    const config = loadResellerConfig({ ...BASE_ENV, FIBER_RPC_TOKEN: token });
    expect(config.fiberRpcToken).toBe(token);
    expect(config.secretValues).toContain(token);
  });

  it.each(["VOUCHER_STORE_FILE", "VOUCHER_WALLET_KEY_FILE"])(
    "refuses a FEE_LEDGER_FILE that is the %s, written or not the same way",
    (variable) => {
      const path =
        variable === "VOUCHER_STORE_FILE" ? "/tmp/vouchers.json" : "/tmp/voucher-wallet-key";
      for (const same of [path, path.replace("/tmp/", "/tmp/./")]) {
        const error = configError({ ...BASE_ENV, FEE_LEDGER_FILE: same });
        expect(error.code).toBe("CONFIG_INVALID");
        expect(error.variable).toBe("FEE_LEDGER_FILE");
      }
    },
  );

  it("reads the in-flight limit per service channel, default 30", () => {
    expect(loadResellerConfig(BASE_ENV).serviceChannelMaxInFlight).toBe(30);
    expect(
      loadResellerConfig({ ...BASE_ENV, SERVICE_CHANNEL_MAX_IN_FLIGHT: "40" })
        .serviceChannelMaxInFlight,
    ).toBe(40);
  });

  it("reads a configured threshold, zero included, and poll interval", () => {
    expect(
      loadResellerConfig({ ...BASE_ENV, LOW_FLOAT_THRESHOLD_CKB: "0" }).lowFloatThresholdShannons,
    ).toBe(0n);
    const config = loadResellerConfig({
      ...BASE_ENV,
      LOW_FLOAT_THRESHOLD_CKB: "2500",
      CHANNEL_POLL_INTERVAL_SEC: "5",
    });
    expect(config.lowFloatThresholdShannons).toBe(250_000_000_000n);
    expect(config.channelPollIntervalMs).toBe(5000);
  });
});

describe("loadCkbConfig", () => {
  it("needs no operator token, for the smoke run", () => {
    expect(loadCkbConfig({ ...BASE_ENV, OPERATOR_TOKEN: undefined }).voucherStoreFile).toBe(
      "/tmp/vouchers.json",
    );
  });

  it("needs none of the node variables, for the smoke run", () => {
    const env = {
      ...BASE_ENV,
      FIBER_RPC_URL: undefined,
      SERVICE_NODE_PUBKEY: undefined,
      FEE_LEDGER_FILE: undefined,
    };
    expect(loadCkbConfig(env).voucherStoreFile).toBe("/tmp/vouchers.json");
  });
});

describe("loadResellerConfig: recycling", () => {
  it("defaults to hourly passes, 1 CKB dust, 30 idle days and refill off", () => {
    expect(loadResellerConfig({ ...BASE_ENV, LOW_FLOAT_THRESHOLD_CKB: "500" }).recycle).toEqual({
      intervalMs: 3_600_000,
      closeWaitMs: 120_000,
      dustBelowShannons: 100_000_000n,
      idleAfterMs: 30 * 86_400_000,
      minOutboundShannons: 50_000_000_000n,
    });
  });

  it("reads refill funding and its minimum in CKB", () => {
    const { recycle } = loadResellerConfig({
      ...BASE_ENV,
      REFILL_FUNDING_CKB: "2000",
      REFILL_MIN_OUTBOUND_CKB: "300",
    });
    expect(recycle.refillFundingShannons).toBe(200_000_000_000n);
    expect(recycle.minOutboundShannons).toBe(30_000_000_000n);
  });

  it.each([
    ["RECYCLE_INTERVAL_SEC", "59"],
    ["RECYCLE_CLOSE_WAIT_SEC", "abc"],
    ["RECYCLE_IDLE_DAYS", "0"],
    ["RECYCLE_DUST_BELOW_SHANNONS", "-1"],
    ["REFILL_FUNDING_CKB", "199"],
  ])("refuses %s=%s with CONFIG_INVALID", (variable, value) => {
    const error = configError({ ...BASE_ENV, [variable]: value });
    expect(error.code).toBe("CONFIG_INVALID");
    expect(error.variable).toBe(variable);
  });
});
