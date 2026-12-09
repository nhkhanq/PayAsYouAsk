import { describe, expect, it } from "vitest";
import { loadCkbConfig, loadResellerConfig, ResellerConfigError } from "#src/config.ts";

const OPERATOR_TOKEN = "operator-token-for-config-tests-0123456789";
const BASE_ENV = {
  CKB_NETWORK: "testnet",
  VOUCHER_WALLET_KEY_FILE: "/tmp/voucher-wallet-key",
  VOUCHER_STORE_FILE: "/tmp/vouchers.json",
  OPERATOR_TOKEN,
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

  it.each(["CKB_NETWORK", "VOUCHER_WALLET_KEY_FILE", "VOUCHER_STORE_FILE", "OPERATOR_TOKEN"])(
    "refuses a missing %s with CONFIG_MISSING naming it",
    (variable) => {
      const error = configError({ ...BASE_ENV, [variable]: undefined });
      expect(error.code).toBe("CONFIG_MISSING");
      expect(error.variable).toBe(variable);
      expect(error.message).toContain(variable);
    },
  );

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

describe("loadCkbConfig", () => {
  it("needs no operator token, for the smoke run", () => {
    expect(loadCkbConfig({ ...BASE_ENV, OPERATOR_TOKEN: undefined }).voucherStoreFile).toBe(
      "/tmp/vouchers.json",
    );
  });
});
