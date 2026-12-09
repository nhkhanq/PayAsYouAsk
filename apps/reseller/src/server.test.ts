import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatVoucherCode, VOUCHER_BYTES } from "@payasyouask/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  createFakeVoucherWallet,
  type FakeVoucherWallet,
} from "#src/fixtures/fake-voucher-wallet.ts";
import { issueVouchers } from "#src/issue-vouchers.ts";
import { createLogger } from "#src/logger.ts";
import { createRedeemVoucher } from "#src/redeem-voucher.ts";
import { createResellerServer } from "#src/server.ts";
import { createVoucherStore } from "#src/voucher-store.ts";
import { createTransferQueue } from "#src/voucher-wallet.ts";

const OPERATOR_TOKEN = "operator-token-for-server-tests-0123456789";
const APP_ORIGIN = "https://app.example";
const ADDRESS_A = "ckt1qyqaddressa";
const ADDRESS_B = "ckt1qyqaddressb";

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => {
            resolve();
          });
        }),
    ),
  );
});

async function startKit(): Promise<{
  readonly url: string;
  readonly lines: string[];
  readonly wallet: FakeVoucherWallet;
}> {
  const lines: string[] = [];
  const logger = createLogger({ secrets: [OPERATOR_TOKEN], write: (line) => lines.push(line) });
  const store = createVoucherStore({
    path: join(mkdtempSync(join(tmpdir(), "reseller-server-")), "vouchers.json"),
  });
  const wallet = createFakeVoucherWallet();
  const server = createResellerServer({
    logger,
    redeem: createRedeemVoucher({
      store,
      wallet,
      queue: createTransferQueue(),
      rate: () => 100_000n,
      logger,
      confirmWaitMs: 50,
      pollIntervalMs: 1,
      now: () => Date.now(),
    }),
    issue: ({ count, valueUsdCents }) =>
      issueVouchers({
        count,
        valueUsdCents,
        randomBytes: (size) => new Uint8Array(randomBytes(size)),
        nowMs: Date.now(),
        store,
      }),
    operatorToken: OPERATOR_TOKEN,
    appOrigin: APP_ORIGIN,
    isRateSimulated: true,
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${String(port)}`, lines, wallet };
}

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

async function issue(url: string, count: number): Promise<string[]> {
  const response = await post(
    `${url}/v1/vouchers`,
    { count, valueUsdCents: "10" },
    { authorization: `Bearer ${OPERATOR_TOKEN}` },
  );
  expect(response.status).toBe(201);
  const body = (await response.json()) as { vouchers: { code: string }[] };
  return body.vouchers.map((voucher) => voucher.code);
}

function mistype(code: string): string {
  return `${code.slice(0, -1)}${code.at(-1) === "0" ? "1" : "0"}`;
}

describe("POST /v1/vouchers", () => {
  it("refuses a missing or wrong bearer token with 401 and issues nothing", async () => {
    const { url, lines } = await startKit();
    const missing = await post(`${url}/v1/vouchers`, { count: 1, valueUsdCents: 10 });
    const wrong = await post(
      `${url}/v1/vouchers`,
      { count: 1, valueUsdCents: 10 },
      { authorization: `Bearer ${OPERATOR_TOKEN}x` },
    );
    expect([missing.status, wrong.status]).toEqual([401, 401]);
    expect(await missing.json()).toEqual({ error: "UNAUTHORIZED" });
    expect(lines.some((line) => line.includes("vouchers issued"))).toBe(false);
  });

  it("issues codes to the operator with 201, once", async () => {
    const { url } = await startKit();
    const codes = await issue(url, 2);
    expect(codes).toHaveLength(2);
    expect(codes[0]).toMatch(/^PAYA(?:-[0-9A-Z]{4}){7}$/);
  });

  it("refuses a count above the limit with its code", async () => {
    const { url } = await startKit();
    const response = await post(
      `${url}/v1/vouchers`,
      { count: 101, valueUsdCents: "10" },
      { authorization: `Bearer ${OPERATOR_TOKEN}` },
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "VOUCHER_COUNT_INVALID" });
  });
});

describe("POST /v1/redeem", () => {
  it("answers 200 confirmed, amounts as strings, rate marked simulated", async () => {
    const { url } = await startKit();
    const [code] = await issue(url, 1);
    const response = await post(`${url}/v1/redeem`, { code, address: ADDRESS_A });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "confirmed",
      txHash: `0x${"01".repeat(32)}`,
      amountShannons: "20000000000",
      reserveShannons: "10000000000",
      valueUsdCents: "10",
      rateSimulated: true,
    });
  });

  it("maps each refused request to its status and code", async () => {
    const { url } = await startKit();
    const [code = ""] = await issue(url, 1);
    await post(`${url}/v1/redeem`, { code, address: ADDRESS_A });
    const cases: [unknown, number, string][] = [
      [{ code, address: ADDRESS_B }, 409, "VOUCHER_USED"],
      [
        { code: formatVoucherCode(new Uint8Array(VOUCHER_BYTES)), address: ADDRESS_A },
        404,
        "VOUCHER_UNKNOWN",
      ],
      [{ code: mistype(code), address: ADDRESS_A }, 400, "VOUCHER_CHECKSUM_INVALID"],
      [{ code: "PAYA-12", address: ADDRESS_A }, 400, "VOUCHER_FORMAT_INVALID"],
      [{ code, address: "ckb1qyqmainnet" }, 400, "ADDRESS_NETWORK_MISMATCH"],
      [{ code, address: "nonsense" }, 400, "ADDRESS_INVALID"],
      [{ code }, 400, "BODY_INVALID"],
    ];
    for (const [body, status, errorCode] of cases) {
      const response = await post(`${url}/v1/redeem`, body);
      expect([response.status, ((await response.json()) as { error: string }).error]).toEqual([
        status,
        errorCode,
      ]);
    }
  });

  it("says in words that a used code was already used", async () => {
    const { url } = await startKit();
    const [code] = await issue(url, 1);
    await post(`${url}/v1/redeem`, { code, address: ADDRESS_A });
    const response = await post(`${url}/v1/redeem`, { code, address: ADDRESS_B });
    expect(await response.json()).toEqual({
      error: "VOUCHER_USED",
      message: "This code was already used.",
    });
  });

  it("refuses a body over the limit and a body that is not JSON", async () => {
    const { url } = await startKit();
    const large = await post(`${url}/v1/redeem`, { code: "x".repeat(5000), address: ADDRESS_A });
    expect([large.status, await large.json()]).toEqual([400, { error: "BODY_TOO_LARGE" }]);
    const notJson = await post(`${url}/v1/redeem`, "{not json");
    expect([notJson.status, await notJson.json()]).toEqual([400, { error: "BODY_INVALID" }]);
  });

  it("answers 202 unconfirmed with Retry-After when nothing commits in time", async () => {
    const { url, wallet } = await startKit();
    wallet.statuses = ["pending"];
    const [code] = await issue(url, 1);
    const response = await post(`${url}/v1/redeem`, { code, address: ADDRESS_A });
    expect(response.status).toBe(202);
    expect(response.headers.get("retry-after")).toBe("10");
    expect(await response.json()).toMatchObject({ status: "unconfirmed" });
  });

  it("pays once for two simultaneous requests of one code from different addresses", async () => {
    const { url, wallet } = await startKit();
    const [code] = await issue(url, 1);
    const responses = await Promise.all([
      post(`${url}/v1/redeem`, { code, address: ADDRESS_A }),
      post(`${url}/v1/redeem`, { code, address: ADDRESS_B }),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(wallet.prepared).toHaveLength(1);
    expect(wallet.broadcasts).toHaveLength(1);
  });
});

describe("logging and CORS", () => {
  it("never logs a voucher code or the operator token through a full run", async () => {
    const { url, lines } = await startKit();
    const codes = await issue(url, 2);
    const [first = "", second = ""] = codes;
    await post(`${url}/v1/redeem`, { code: first, address: ADDRESS_A });
    await post(`${url}/v1/redeem`, { code: first, address: ADDRESS_B });
    await post(`${url}/v1/redeem`, {
      code: formatVoucherCode(new Uint8Array(VOUCHER_BYTES)),
      address: ADDRESS_A,
    });
    await post(`${url}/v1/redeem`, { code: mistype(second), address: ADDRESS_A });
    await post(`${url}/v1/redeem`, { code: second.toLowerCase(), address: "ckb1qyqmainnet" });
    const logged = lines.join("\n");
    expect(lines.length).toBeGreaterThan(5);
    for (const code of [...codes, mistype(second)]) {
      for (const form of [code, code.replaceAll("-", ""), code.toLowerCase(), code.slice(5)]) {
        expect(logged).not.toContain(form);
      }
    }
    expect(logged).not.toContain(OPERATOR_TOKEN);
  });

  it("sends CORS headers to the app's origin only, and never on the operator route", async () => {
    const { url } = await startKit();
    const preflight = (origin: string, path: string) =>
      fetch(`${url}${path}`, { method: "OPTIONS", headers: { origin } });
    const allowed = await preflight(APP_ORIGIN, "/v1/redeem");
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-origin")).toBe(APP_ORIGIN);
    expect(allowed.headers.get("access-control-allow-methods")).toContain("POST");
    const other = await preflight("https://elsewhere.example", "/v1/redeem");
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
    const operator = await preflight(APP_ORIGIN, "/v1/vouchers");
    expect(operator.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("answers 400 to a request target that is not a URL, and keeps serving", async () => {
    const { url } = await startKit();
    const { port } = new URL(url);
    const raw = await new Promise<string>((resolve, reject) => {
      const socket = connect(Number(port), "127.0.0.1", () => {
        socket.end("GET //[ HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
      });
      let received = "";
      socket.setEncoding("utf8").on("data", (chunk: string) => (received += chunk));
      socket.on("end", () => {
        resolve(received);
      });
      socket.on("error", reject);
    });
    expect(raw).toMatch(/^HTTP\/1\.1 400 /);
    expect(raw).toContain('{"error":"PATH_INVALID"}');
    expect((await fetch(`${url}/health`)).status).toBe(200);
  });

  it("answers /health with the network and a request id", async () => {
    const { url } = await startKit();
    const response = await fetch(`${url}/health`);
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(await response.json()).toEqual({
      status: "ok",
      network: "testnet",
      rateSimulated: true,
    });
  });
});
