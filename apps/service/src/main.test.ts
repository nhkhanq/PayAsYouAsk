import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { describe, expect, it } from "vitest";

const MAIN_PATH = new URL("main.ts", import.meta.url).pathname;
const TEST_ROOT_KEY_HEX = "ef".repeat(32);
const TEST_RPC_TOKEN = "test-rpc-token-for-main";

type Run = { readonly exitCode: number | null; readonly stdout: string; readonly stderr: string };

function runMain(env: Record<string, string>): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN_PATH], { env, stdio: "pipe" });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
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

describe("service entry point", () => {
  it("exits with code 1 and names FIBER_RPC_URL when it is missing", async () => {
    const run = await runMain({ L402_ROOT_KEY: TEST_ROOT_KEY_HEX });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("FIBER_RPC_URL");
    expect(run.stderr).not.toMatch(/\bat /);
  });

  it("exits with code 1 naming a missing L402_ROOT_KEY, without echoing the token", async () => {
    const run = await runMain({
      FIBER_RPC_URL: "http://127.0.0.1:1",
      FIBER_RPC_TOKEN: TEST_RPC_TOKEN,
    });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("L402_ROOT_KEY");
    expect(run.stderr).not.toContain(TEST_RPC_TOKEN);
  });

  it("exits with code 1 naming SERVICE_HOST and SERVICE_PORT when the port is taken", async () => {
    const holder = createServer();
    await new Promise<void>((resolve) => holder.listen(0, "127.0.0.1", resolve));
    const address = holder.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    try {
      const run = await runMain({
        FIBER_RPC_URL: "http://127.0.0.1:1",
        FIBER_CURRENCY: "Fibd",
        L402_ROOT_KEY: TEST_ROOT_KEY_HEX,
        SERVICE_PORT: String(address.port),
      });
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toContain("SERVICE_HOST");
      expect(run.stderr).toContain("SERVICE_PORT");
      expect(run.stderr).not.toMatch(/\bat /);
    } finally {
      await new Promise<void>((resolve) => {
        holder.close(() => {
          resolve();
        });
      });
    }
  });

  it("starts, logs without secrets and reports a stopped node as unreachable", async () => {
    const port = await freePort();
    const child = spawn(process.execPath, [MAIN_PATH], {
      env: {
        FIBER_RPC_URL: `http://127.0.0.1:${String(await freePort())}`,
        FIBER_RPC_TOKEN: TEST_RPC_TOKEN,
        FIBER_CURRENCY: "Fibd",
        L402_ROOT_KEY: TEST_ROOT_KEY_HEX,
        SERVICE_PORT: String(port),
      },
      stdio: "pipe",
    });
    try {
      let stdout = "";
      child.stdout.setEncoding("utf8");
      await new Promise<void>((resolve, reject) => {
        child.on("exit", () => {
          reject(new Error("service exited"));
        });
        child.stdout.on("data", (chunk: string) => {
          stdout += chunk;
          if (stdout.includes("service started")) resolve();
        });
      });
      const response = await fetch(`http://127.0.0.1:${String(port)}/health`);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ service: "ok", node: "unreachable" });
      const started = JSON.parse(stdout.split("\n")[0] ?? "") as unknown;
      expect(started).toMatchObject({ level: "info", msg: "service started", port });
      expect(stdout).not.toContain(TEST_RPC_TOKEN);
      expect(stdout).not.toContain(TEST_ROOT_KEY_HEX);
    } finally {
      child.kill();
    }
  });
});
