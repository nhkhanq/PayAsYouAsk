import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MAIN_PATH = new URL("../src/main.ts", import.meta.url).pathname;
const THROWAWAY_KEY = "5e".repeat(32);
const OPERATOR_TOKEN = "operator-token-for-main-tests-0123456789";

type Run = { readonly exitCode: number | null; readonly stdout: string; readonly stderr: string };

function runMain(
  env: Record<string, string>,
  stopWhen?: (stdout: string) => boolean,
): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN_PATH], { env, stdio: "pipe" });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
      if (stopWhen?.(stdout) === true) child.kill("SIGTERM");
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (exitCode) => {
      resolve({ exitCode, stdout, stderr });
    });
  });
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise<void>((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
  if (address === null || typeof address === "string") throw new Error("no port");
  return address.port;
}

function baseEnv(keyMode = 0o600, key = THROWAWAY_KEY): Record<string, string> {
  const dir = mkdtempSync(join(tmpdir(), "reseller-main-"));
  const keyFile = join(dir, "key");
  writeFileSync(keyFile, key);
  chmodSync(keyFile, keyMode);
  return {
    CKB_NETWORK: "testnet",
    CKB_RPC_URL: "http://127.0.0.1:1/",
    VOUCHER_WALLET_KEY_FILE: keyFile,
    VOUCHER_STORE_FILE: join(dir, "vouchers.json"),
    OPERATOR_TOKEN,
    // Nothing listens there: the kit starts anyway and reports that it cannot read the node.
    FIBER_RPC_URL: "http://127.0.0.1:1/",
    SERVICE_NODE_PUBKEY: `02${"5e".repeat(32)}`,
    FEE_LEDGER_FILE: join(dir, "fee-ledger.json"),
  };
}

describe("reseller kit entry point", () => {
  it("exits with code 1 naming CKB_NETWORK when it is missing", async () => {
    const run = await runMain({ ...baseEnv(), CKB_NETWORK: "" });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("CKB_NETWORK");
    expect(run.stderr).not.toMatch(/\bat /);
  });

  it("refuses mainnet without echoing the operator token", async () => {
    const run = await runMain({ ...baseEnv(), CKB_NETWORK: "mainnet" });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("CKB_NETWORK must be testnet");
    expect(run.stderr).not.toContain(OPERATOR_TOKEN);
  });

  it("refuses a key file other users can read, naming the path and never the key", async () => {
    const env = baseEnv(0o644);
    const run = await runMain(env);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("KEY_FILE_PERMISSIONS_TOO_OPEN");
    expect(run.stderr).toContain(env.VOUCHER_WALLET_KEY_FILE);
    expect(run.stderr).not.toContain(THROWAWAY_KEY);
  });

  it("refuses a corrupt voucher file instead of starting empty", async () => {
    const env = baseEnv();
    writeFileSync(env.VOUCHER_STORE_FILE ?? "", "{truncated");
    const run = await runMain(env);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("VOUCHER_FILE_CORRUPT");
  });

  it("refuses a corrupt fee ledger file instead of starting the fee count again", async () => {
    const env = baseEnv();
    writeFileSync(env.FEE_LEDGER_FILE ?? "", "{truncated");
    const run = await runMain(env);
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("FEE_LEDGER_FILE_CORRUPT");
  });

  it("exits with code 1 naming SERVICE_NODE_PUBKEY when it is missing", async () => {
    const run = await runMain({ ...baseEnv(), SERVICE_NODE_PUBKEY: "" });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("SERVICE_NODE_PUBKEY");
  });

  it("starts on testnet, rate marked simulated, logging neither key nor token", async () => {
    const env = { ...baseEnv(), RESELLER_PORT: String(await freePort()) };
    const run = await runMain(env, (stdout) => stdout.includes("reseller kit started"));
    const started = JSON.parse(run.stdout.split("\n")[0] ?? "") as Record<string, unknown>;
    expect(started).toMatchObject({ network: "testnet", rateSimulated: true, vouchers: 0 });
    expect(String(started.voucherWalletAddress)).toMatch(/^ckt1/);
    expect(run.stdout).not.toContain(THROWAWAY_KEY);
    expect(run.stdout).not.toContain(OPERATOR_TOKEN);
  });
});
