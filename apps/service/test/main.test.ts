import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mintF402Token } from "@payasyouask/core";
import { describe, expect, it } from "vitest";

const MAIN_PATH = new URL("../src/main.ts", import.meta.url).pathname;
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

// A token this service's root key signs, for an invoice the fake node below reports Paid.
function paidToken(seed: number): { readonly tokenIdHex: string; readonly authorization: string } {
  const preimage = new Uint8Array(32).fill(seed);
  const tokenId = new Uint8Array(16).fill(seed);
  const token = mintF402Token({
    tokenId,
    f402RootKey: new Uint8Array(Buffer.from(TEST_ROOT_KEY_HEX, "hex")),
    paymentHash: new Uint8Array(createHash("sha256").update(preimage).digest()),
    model: "test-model",
    outputCapTokens: 1024,
    priceShannons: 100_000_000n,
    expiresAtMs: Date.now() + 3_600_000,
  });
  const preimageHex = Buffer.from(preimage).toString("hex");
  return {
    tokenIdHex: Buffer.from(tokenId).toString("hex"),
    authorization: `F402 ${token}:${preimageHex}`,
  };
}

// Fake fnn 0.10.1 JSON-RPC: get_invoice answers Paid in the shape of the recorded GET_INVOICE_OPEN
// fixture (packages/fiber/test/fixtures/fnn-0-10-1.ts); any other method gets an empty result.
async function startPaidInvoiceNode(): Promise<{
  readonly url: string;
  readonly server: Server;
  readonly invoiceReads: number;
}> {
  const state = { invoiceReads: 0 };
  const server = createHttpServer((request, response) => {
    let body = "";
    request.setEncoding("utf8").on("data", (chunk: string) => (body += chunk));
    request.on("end", () => {
      const call = JSON.parse(body) as {
        id: number;
        method: string;
        params: [{ payment_hash?: string }];
      };
      const isInvoiceRead = call.method === "get_invoice";
      if (isInvoiceRead) state.invoiceReads += 1;
      const result = isInvoiceRead
        ? {
            invoice_address: "fibd1000000001testinvoice",
            invoice: {
              currency: "Fibd",
              amount: "0x5f5e100",
              data: {
                timestamp: "0x1a242cbe930",
                payment_hash: call.params[0].payment_hash,
                attrs: [{ expiry_time: "0x258" }, { hash_algorithm: "sha256" }],
              },
            },
            status: "Paid",
          }
        : {};
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: call.id, result }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return {
    url: `http://127.0.0.1:${String(address.port)}`,
    server,
    get invoiceReads() {
      return state.invoiceReads;
    },
  };
}

describe("service entry point", () => {
  it("exits with code 1 and names FIBER_RPC_URL when it is missing", async () => {
    const run = await runMain({ F402_ROOT_KEY: TEST_ROOT_KEY_HEX });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("FIBER_RPC_URL");
    expect(run.stderr).not.toMatch(/\bat /);
  });

  it("exits with code 1 naming a missing F402_ROOT_KEY, without echoing the token", async () => {
    const run = await runMain({
      FIBER_RPC_URL: "http://127.0.0.1:1",
      FIBER_RPC_TOKEN: TEST_RPC_TOKEN,
    });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("F402_ROOT_KEY");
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
        F402_ROOT_KEY: TEST_ROOT_KEY_HEX,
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
        F402_ROOT_KEY: TEST_ROOT_KEY_HEX,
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
      const startedLine = stdout.split("\n").find((line) => line.includes("service started"));
      const started = JSON.parse(startedLine ?? "") as unknown;
      expect(started).toMatchObject({ level: "info", msg: "service started", port });
      expect(stdout).not.toContain(TEST_RPC_TOKEN);
      expect(stdout).not.toContain(TEST_ROOT_KEY_HEX);
    } finally {
      child.kill();
    }
  });

  it("exits with code 1 naming a malformed USED_TOKENS_FILE, never echoing it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "service-main-"));
    const usedTokensFile = join(dir, "used-tokens.json");
    writeFileSync(usedTokensFile, "private-looking-content");
    const run = await runMain({
      FIBER_RPC_URL: "http://127.0.0.1:1",
      FIBER_CURRENCY: "Fibd",
      F402_ROOT_KEY: TEST_ROOT_KEY_HEX,
      USAGE_FILE: join(dir, "usage.json"),
      USED_TOKENS_FILE: usedTokensFile,
    });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("USED_TOKENS_FILE_CORRUPT");
    expect(run.stderr).toContain("USED_TOKENS_FILE");
    expect(run.stderr).not.toContain("private-looking-content");
    expect(run.stderr).not.toMatch(/\bat /);
  });

  it("exits with code 1 naming a malformed CREDIT_FILE, never echoing it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "service-main-"));
    const creditFile = join(dir, "credit.json");
    writeFileSync(creditFile, "private-looking-content");
    const run = await runMain({
      FIBER_RPC_URL: "http://127.0.0.1:1",
      FIBER_CURRENCY: "Fibd",
      F402_ROOT_KEY: TEST_ROOT_KEY_HEX,
      USAGE_FILE: join(dir, "usage.json"),
      USED_TOKENS_FILE: join(dir, "used-tokens.json"),
      CREDIT_FILE: creditFile,
    });
    expect(run.exitCode).toBe(1);
    expect(run.stderr).toContain("CREDIT_FILE_CORRUPT");
    expect(run.stderr).toContain("CREDIT_FILE");
    expect(run.stderr).not.toContain("private-looking-content");
    expect(run.stderr).not.toMatch(/\bat /);
  });

  it("refuses a token the last run saved, and saves one served just before a stop", async () => {
    const node = await startPaidInvoiceNode();
    const dir = mkdtempSync(join(tmpdir(), "service-main-"));
    const usedTokensFile = join(dir, "used-tokens.json");
    const saved = paidToken(1);
    const fresh = paidToken(2);
    writeFileSync(
      usedTokensFile,
      JSON.stringify({ served: { [saved.tokenIdHex]: Date.now() + 3_600_000 } }),
    );
    const port = await freePort();
    const child = spawn(process.execPath, [MAIN_PATH], {
      env: {
        FIBER_RPC_URL: node.url,
        FIBER_CURRENCY: "Fibd",
        F402_ROOT_KEY: TEST_ROOT_KEY_HEX,
        SERVICE_PORT: String(port),
        USAGE_FILE: join(dir, "usage.json"),
        USED_TOKENS_FILE: usedTokensFile,
        SHARE_DIR: join(dir, "shares"),
      },
      stdio: "pipe",
    });
    try {
      const exited = new Promise<number | null>((resolve) => child.on("exit", resolve));
      await new Promise<void>((resolve, reject) => {
        void exited.then(() => {
          reject(new Error("service exited"));
        });
        let stdout = "";
        child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
          stdout += chunk;
          if (stdout.includes("service started")) resolve();
        });
      });
      const chat = (authorization: string) =>
        fetch(`http://127.0.0.1:${String(port)}/v1/chat`, {
          method: "POST",
          headers: { authorization },
          body: JSON.stringify({ model: "test-model", prompt: "hi" }),
        });
      const refused = await chat(saved.authorization);
      expect(refused.status).toBe(401);
      expect(await refused.json()).toEqual({ error: "TOKEN_REUSED" });
      const served = await chat(fresh.authorization);
      expect(served.status).toBe(200);
      await served.text();
      const servedAtMs = Date.now();
      child.kill("SIGTERM");
      expect(await exited).toBe(0);
      // Exited before the 1 s background write was due: only the write at stop can have saved it.
      expect(Date.now() - servedAtMs).toBeLessThan(1000);
      expect(node.invoiceReads).toBe(1);
      const file = JSON.parse(readFileSync(usedTokensFile, "utf8")) as { served: object };
      expect(Object.keys(file.served).sort()).toEqual([saved.tokenIdHex, fresh.tokenIdHex].sort());
    } finally {
      child.kill();
      await new Promise<void>((resolve) =>
        node.server.close(() => {
          resolve();
        }),
      );
    }
  });
});
