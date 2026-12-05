import { describe, expect, it } from "vitest";
import { loadServiceConfig, ServiceConfigError } from "#src/config.ts";

const TEST_ROOT_KEY_HEX = "ab".repeat(32);
const TEST_RPC_TOKEN = "test-rpc-token-not-a-secret";
const TEST_PROVIDER_API_KEY = "test-provider-api-key";

const fullEnv = {
  FIBER_RPC_URL: "http://127.0.0.1:8227",
  FIBER_CURRENCY: "Fibd",
  L402_ROOT_KEY: TEST_ROOT_KEY_HEX,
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

  it("refuses a missing or empty L402_ROOT_KEY", () => {
    for (const value of [undefined, ""]) {
      const error = configErrorOf({ ...fullEnv, L402_ROOT_KEY: value });
      expect(error.code).toBe("CONFIG_MISSING");
      expect(error.variable).toBe("L402_ROOT_KEY");
      expect(error.message).toContain("L402_ROOT_KEY");
    }
  });

  it("refuses a short or non-hex L402_ROOT_KEY without echoing it", () => {
    for (const value of ["ab".repeat(31), "zz".repeat(32), "AB".repeat(32), "abc"]) {
      const error = configErrorOf({ ...fullEnv, L402_ROOT_KEY: value });
      expect(error.code).toBe("CONFIG_INVALID");
      expect(error.variable).toBe("L402_ROOT_KEY");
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
    expect(config.l402RootKey).toEqual(new Uint8Array(32).fill(0xab));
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
});
