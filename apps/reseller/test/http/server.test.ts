import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatVoucherCode, minimumVoucherUsdCents, VOUCHER_BYTES } from "@payasyouask/core";
import { afterEach, describe, expect, it } from "vitest";
import type { RecycleReport, RecyclerState } from "#src/channels/channel-recycler.ts";
import { buildDashboard } from "#src/dashboard/dashboard.ts";
import { EMPTY_FEE_LEDGER, feeTotals } from "#src/channels/fee-ledger.ts";
import {
  createScriptedChannelClient,
  FAKE_PAYMENT_HASH,
  RECORDED_ACCEPTOR_CHANNEL,
  RESELLER_CHANNELS,
  TWO_WAY_USER_CHANNEL,
  FAKE_TWO_WAY_USER_PUBKEY,
  FAKE_SERVICE_PUBKEY,
  FAKE_USER_PUBKEYS,
} from "#test/fixtures/fnn-list-channels.ts";
import {
  createFakeVoucherWallet,
  type FakeVoucherWallet,
} from "#test/fixtures/fake-voucher-wallet.ts";
import { issueVouchers } from "#src/vouchers/issue-vouchers.ts";
import { createLogger } from "#src/logging/logger.ts";
import { checkGifts, summarizeGifts } from "#src/gifts/gift-status.ts";
import { GIFT_LINK_TTL_MS, makeGift } from "#src/gifts/make-gift.ts";
import type { RedeemCredit, RedeemCreditResult } from "#src/redeem/redeem-credit.ts";
import { createRedeemVoucher } from "#src/redeem/redeem-voucher.ts";
import { createResellerServer } from "#src/http/server.ts";
import { createMemoryBatchStore } from "#src/vouchers/voucher-batches.ts";
import {
  createVoucherStore,
  type VoucherFileWriter,
  type VoucherStore,
} from "#src/vouchers/voucher-store.ts";
import { createTransferQueue } from "#src/wallet/voucher-wallet.ts";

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

const NODE_CHANNELS = [
  ...RESELLER_CHANNELS.channels,
  RECORDED_ACCEPTOR_CHANNEL.channel,
  TWO_WAY_USER_CHANNEL.channel,
];

const RECYCLE_REPORT: RecycleReport = {
  node: "fresh",
  closes: { closed: 1, closing: 0, closedNotCooperative: 0, refusedByNode: 0 },
  refill: "notNeeded",
};
const RECYCLER_STATE: RecyclerState = {
  isRunning: false,
  lastReport: RECYCLE_REPORT,
  lastRunAtMs: 1_000,
};
const recycleRuns = { count: 0 };

async function startKit(
  write?: VoucherFileWriter,
  now: () => number = () => Date.now(),
  redeemCredit?: RedeemCredit,
): Promise<{
  readonly url: string;
  readonly lines: string[];
  readonly wallet: FakeVoucherWallet;
  readonly store: VoucherStore;
}> {
  const channels = await createScriptedChannelClient(() => NODE_CHANNELS).listChannels({
    include_closed: true,
  });
  const lines: string[] = [];
  const logger = createLogger({ secrets: [OPERATOR_TOKEN], write: (line) => lines.push(line) });
  const store = createVoucherStore({
    path: join(mkdtempSync(join(tmpdir(), "reseller-server-")), "vouchers.json"),
    ...(write === undefined ? {} : { write }),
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
      now,
    }),
    issue: ({ count, valueUsdCents }) =>
      issueVouchers({
        count,
        valueUsdCents,
        randomBytes: (size) => new Uint8Array(randomBytes(size)),
        nowMs: Date.now(),
        store,
      }),
    gift: ({ code }) =>
      makeGift({
        code,
        randomBytes: (size) => new Uint8Array(randomBytes(size)),
        nowMs: now(),
        store,
      }),
    giftStatus: (codes) => checkGifts({ codes, store, nowMs: now() }),
    minVoucherUsdCents: () => minimumVoucherUsdCents(100_000n),
    ...(redeemCredit === undefined ? {} : { redeemCredit }),
    operatorToken: OPERATOR_TOKEN,
    appOrigin: APP_ORIGIN,
    isRateSimulated: true,
    batches: createMemoryBatchStore(),
    voucherStateOf: (voucherId) => {
      const state = store.get(voucherId)?.state;
      if (state === undefined) return undefined;
      return state === "issued" ? "unused" : state === "redeemed" ? "used" : "busy";
    },
    dashboard: () =>
      buildDashboard({
        vouchers: store.list(),
        gifts: summarizeGifts(store, Date.now()),
        monitor: { status: "fresh", channels, readAtMs: Date.now(), errorCode: undefined },
        fees: feeTotals(EMPTY_FEE_LEDGER, Date.now()),
        servicePubkey: FAKE_SERVICE_PUBKEY,
        lowFloatThresholdShannons: 100_000_000_000n,
        isRateSimulated: true,
        nowMs: Date.now(),
      }),
    recycler: {
      run: () => {
        recycleRuns.count += 1;
        return Promise.resolve(RECYCLE_REPORT);
      },
      state: () => RECYCLER_STATE,
    },
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${String(port)}`, lines, wallet, store };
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
    { count, valueUsdCents: "200" },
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
      { count: 101, valueUsdCents: "200" },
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
      amountShannons: "200000000000",
      reserveShannons: "10000000000",
      valueUsdCents: "200",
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

/** Signs in through the dashboard's form; the session cookie, to send with each page. */
async function signIn(url: string, token = OPERATOR_TOKEN): Promise<Response> {
  return fetch(`${url}/dashboard/login`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "sec-fetch-site": "same-origin",
    },
    body: new URLSearchParams({ token }).toString(),
  });
}

async function sessionOf(url: string): Promise<{ readonly cookie: string }> {
  const response = await signIn(url);
  const cookie = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  return { cookie };
}

describe("/v1/recycle", () => {
  it("starts a pass on POST and shows the last report on GET, for the operator only", async () => {
    const { url } = await startKit();
    const auth = { authorization: `Bearer ${OPERATOR_TOKEN}` };
    expect((await post(`${url}/v1/recycle`, {})).status).toBe(401);
    expect((await fetch(`${url}/v1/recycle`)).status).toBe(401);
    expect((await fetch(`${url}/v1/recycle`, { method: "PUT", headers: auth })).status).toBe(405);
    const before = recycleRuns.count;
    const started = await post(`${url}/v1/recycle`, {}, auth);
    expect(started.status).toBe(202);
    expect(recycleRuns.count).toBe(before + 1);
    const shown = await fetch(`${url}/v1/recycle`, { headers: auth });
    expect(shown.status).toBe(200);
    expect(await shown.json()).toEqual(RECYCLER_STATE);
  });
});

describe("GET /dashboard and /v1/dashboard", () => {
  it("shows a sign-in page until the operator signs in, and refuses a wrong token", async () => {
    const { url, lines } = await startKit();
    const signedOut = await (await fetch(`${url}/dashboard`)).text();
    expect(signedOut).toContain("Sign in");
    expect(signedOut).not.toContain("Make vouchers");
    const bearer = await fetch(`${url}/dashboard`, {
      headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
    });
    expect(await bearer.text()).not.toContain("Make vouchers");
    const wrong = await signIn(url, `${OPERATOR_TOKEN}x`);
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).toContain("not this kit&#39;s operator token");
    const right = await signIn(url);
    expect(right.status).toBe(303);
    expect(right.headers.get("location")).toBe("../dashboard");
    const cookie = right.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(
      /^paya_operator=[\w-]{43}; HttpOnly; Secure; SameSite=Strict; Path=\/; Max-Age=43200$/,
    );
    const page = await fetch(`${url}/dashboard`, {
      headers: { cookie: cookie.split(";")[0] ?? "" },
    });
    expect(await page.text()).toContain("Make vouchers");
    expect(lines.join("\n")).not.toContain(OPERATOR_TOKEN);
  });

  it("signs out, and the old cookie opens nothing", async () => {
    const { url } = await startKit();
    const { cookie } = await sessionOf(url);
    const out = await fetch(`${url}/dashboard/logout`, {
      method: "POST",
      redirect: "manual",
      headers: { cookie, "sec-fetch-site": "same-origin" },
    });
    expect(out.status).toBe(303);
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(await (await fetch(`${url}/dashboard`, { headers: { cookie } })).text()).toContain(
      "Sign in",
    );
  });

  it("makes a client wait after too many wrong tokens", async () => {
    const { url } = await startKit();
    for (let tries = 0; tries < 10; tries += 1) await signIn(url, "wrong-token");
    const blocked = await signIn(url);
    expect(blocked.status).toBe(429);
  });

  it("serves the operator the page as HTML with a strict CSP, no caching, no framing", async () => {
    const { url } = await startKit();
    const { cookie } = await sessionOf(url);
    const response = await fetch(`${url}/dashboard`, { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toContain("Reseller dashboard");
  });

  it("refuses the JSON without the right Bearer token; answers amounts as strings", async () => {
    const { url } = await startKit();
    expect((await fetch(`${url}/v1/dashboard`)).status).toBe(401);
    const wrong = await fetch(`${url}/v1/dashboard`, {
      headers: { authorization: `Bearer ${OPERATOR_TOKEN}x` },
    });
    expect(wrong.status).toBe(401);
    const response = await fetch(`${url}/v1/dashboard`, {
      headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      channels: {
        userChannelsOpenCount: 3,
        takingsLockedShannons: "11700000000",
        floatShannons: "220000000000",
      },
      fees: { feesEstimated: true },
      rateSimulated: true,
      isFloatLow: false,
    });
  });

  it("answers 405 to a POST on either route", async () => {
    const { url } = await startKit();
    const page = await post(`${url}/dashboard`, {}, await sessionOf(url));
    const json = await post(
      `${url}/v1/dashboard`,
      {},
      { authorization: `Bearer ${OPERATOR_TOKEN}` },
    );
    expect([page.status, json.status]).toEqual([405, 405]);
  });

  it("sends no CORS headers on either route, even to the app's origin", async () => {
    const { url } = await startKit();
    for (const path of ["/dashboard", "/v1/dashboard"]) {
      const preflight = await fetch(`${url}${path}`, {
        method: "OPTIONS",
        headers: { origin: APP_ORIGIN },
      });
      expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
      const get = await fetch(`${url}${path}`, {
        headers: { origin: APP_ORIGIN, authorization: `Bearer ${OPERATOR_TOKEN}` },
      });
      expect(get.headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  it("shows no user key, address, transaction, payment hash, outpoint or voucher id", async () => {
    // The voucher file is not under test here.
    const { url, store, lines } = await startKit(() => Promise.resolve());
    const issued = await post(
      `${url}/v1/vouchers`,
      { count: 1, valueUsdCents: "200" },
      { authorization: `Bearer ${OPERATOR_TOKEN}` },
    );
    const { vouchers } = (await issued.json()) as {
      vouchers: { code: string; voucherId: string }[];
    };
    const [voucher] = vouchers;
    await post(`${url}/v1/redeem`, { code: voucher?.code, address: ADDRESS_A });
    const [record] = store.list();
    expect(record?.state).toBe("redeemed");
    const html = await (await fetch(`${url}/dashboard`, { headers: await sessionOf(url) })).text();
    const json = await (
      await fetch(`${url}/v1/dashboard`, {
        headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
      })
    ).text();
    const forbidden = [
      ...FAKE_USER_PUBKEYS,
      RECORDED_ACCEPTOR_CHANNEL.channel.pubkey,
      FAKE_TWO_WAY_USER_PUBKEY,
      ADDRESS_A,
      voucher?.voucherId ?? "missing",
      FAKE_PAYMENT_HASH,
      RECORDED_ACCEPTOR_CHANNEL.channel.pending_tlcs[0].payment_hash,
      RECORDED_ACCEPTOR_CHANNEL.channel.channel_outpoint,
      ...(record?.state === "redeemed" ? [record.txHash, record.signedTx] : ["missing"]),
    ];
    for (const value of forbidden) {
      expect(html).not.toContain(value);
      expect(json).not.toContain(value);
      expect(html).not.toContain(value.replace(/^0x/, ""));
      expect(json).not.toContain(value.replace(/^0x/, ""));
    }
    expect(json).toContain('"redeemedCount":1');
    expect(lines.join("\n")).not.toContain(OPERATOR_TOKEN);
  });
});

// The dashboard's own logic, not the voucher file: written in memory, which also keeps these tests
// off a disk that refuses fsync (Windows).
const IN_MEMORY: VoucherFileWriter = () => Promise.resolve();

describe("POST /dashboard/vouchers", () => {
  const BATCH = "0123456789abcdef0123456789abcdef";
  const mint = async (
    url: string,
    form: Record<string, string>,
    headers: Record<string, string> = {},
  ) => {
    const { cookie } = await sessionOf(url);
    return fetch(`${url}/dashboard/vouchers`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "sec-fetch-site": "same-origin",
        cookie,
        ...headers,
      },
      body: new URLSearchParams(form).toString(),
    });
  };

  it("puts a one-time batch id in the dashboard's form", async () => {
    const { url } = await startKit(IN_MEMORY);
    const { cookie } = await sessionOf(url);
    const page = async () => (await fetch(`${url}/dashboard`, { headers: { cookie } })).text();
    const [first, second] = [await page(), await page()];
    const batchOf = (html: string) => /name="batch" value="([0-9a-f]{32})"/.exec(html)?.[1];
    expect(batchOf(first)).toBeDefined();
    expect(batchOf(first)).not.toBe(batchOf(second));
  });

  it("makes the vouchers and shows each code once, with a QR code of its redeem link", async () => {
    const { url, store, lines } = await startKit(IN_MEMORY);
    const response = await mint(url, { batch: BATCH, count: "3", valueUsd: "2.5" });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    const html = await response.text();
    const codes = html.match(/PAYA(?:-[0-9A-Z]+)+/g) ?? [];
    expect(new Set(codes).size).toBe(3);
    expect(html.match(/<div class="qr"[^>]*><svg/g)).toHaveLength(3);
    expect(html).toContain("$2.50");
    expect(store.list().map((record) => record.valueUsdCents)).toEqual([250n, 250n, 250n]);
    for (const code of codes) expect(lines.join("\n")).not.toContain(code);
  });

  it("keeps the batch sealed, lists it, and opens its sheet again with each code's state", async () => {
    const { url } = await startKit(IN_MEMORY);
    const response = await mint(url, { batch: BATCH, count: "2", valueUsd: "3" });
    expect(response.url).toContain(`/dashboard/batches/${BATCH}`);
    const sheet = await response.text();
    const codes = sheet.match(/PAYA(?:-[0-9A-Z]+)+/g) ?? [];
    expect(new Set(codes).size).toBe(2);
    expect(sheet).toContain("Unused");
    expect(sheet).toContain("Print or save as PDF");
    expect(response.headers.get("content-security-policy")).toMatch(/script-src 'nonce-[^']+'/);
    const [first = ""] = codes;
    await post(`${url}/v1/redeem`, { code: first, address: ADDRESS_A });
    const { cookie } = await sessionOf(url);
    const dashboard = await (await fetch(`${url}/dashboard`, { headers: { cookie } })).text();
    expect(dashboard).toContain("Voucher batches");
    expect(dashboard).toContain("1 unused");
    const again = await (
      await fetch(`${url}/dashboard/batches/${BATCH}`, { headers: { cookie } })
    ).text();
    expect(again.match(/PAYA(?:-[0-9A-Z]+)+/g)).toEqual(codes);
    expect(again).toMatch(/Used|Being redeemed/);
    const signedOut = await fetch(`${url}/dashboard/batches/${BATCH}`);
    expect(await signedOut.text()).not.toContain(first);
  });

  it("makes nothing when the same form is sent again", async () => {
    const { url, store } = await startKit(IN_MEMORY);
    expect((await mint(url, { batch: BATCH, count: "2", valueUsd: "1" })).status).toBe(200);
    const again = await mint(url, { batch: BATCH, count: "2", valueUsd: "1" });
    expect(again.status).toBe(409);
    expect(await again.text()).not.toMatch(/PAYA-/);
    expect(store.list()).toHaveLength(2);
  });

  it("refuses a post from another site, a wrong password and a bad value; makes nothing", async () => {
    const { url, store } = await startKit(IN_MEMORY);
    const form = { batch: BATCH, count: "1", valueUsd: "1" };
    expect((await mint(url, form, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await mint(url, form, { cookie: "paya_operator=not-a-session" })).status).toBe(401);
    expect((await mint(url, { ...form, valueUsd: "1.234" })).status).toBe(400);
    expect((await mint(url, { ...form, valueUsd: "100.01" })).status).toBe(400);
    expect((await mint(url, { ...form, count: "101" })).status).toBe(400);
    expect(store.list()).toHaveLength(0);
  });

  it("refuses vouchers worth less than the smallest that redeems at the rate, and says it", async () => {
    const { url, store } = await startKit(IN_MEMORY);
    const response = await mint(url, { batch: BATCH, count: "1", valueUsd: "0.80" });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("at least $0.81");
    expect(store.list()).toHaveLength(0);
    expect(
      (
        await post(
          `${url}/v1/vouchers`,
          { count: 1, valueUsdCents: "80" },
          { authorization: `Bearer ${OPERATOR_TOKEN}` },
        )
      ).status,
    ).toBe(400);
  });

  it("names the smallest voucher on the form", async () => {
    const { url } = await startKit(IN_MEMORY);
    const html = await (await fetch(`${url}/dashboard`, { headers: await sessionOf(url) })).text();
    expect(html).toContain("At least $0.81 each");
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

describe("POST /v1/gifts", () => {
  // The atomic writer flushes the directory, which some systems refuse; these tests are about
  // the routes, not the flush.
  const plainWrite: VoucherFileWriter = (path, body) => {
    writeFileSync(path, body);
    return Promise.resolve();
  };

  async function startGiftKit() {
    let nowMs = 1_000_000;
    const kit = await startKit(plainWrite, () => nowMs);
    const setNow = (ms: number): void => {
      nowMs = ms;
    };
    return { ...kit, setNow, madeAtMs: 1_000_000 };
  }

  async function makeGiftCode(url: string, code: string): Promise<string> {
    const response = await post(`${url}/v1/gifts`, { code });
    expect(response.status).toBe(201);
    const body = (await response.json()) as { giftCode: string };
    return body.giftCode;
  }

  it("answers 201 with a gift code and expiry, never cached, without operator token", async () => {
    const { url, madeAtMs } = await startGiftKit();
    const [code = ""] = await issue(url, 1);
    const response = await post(`${url}/v1/gifts`, { code });
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as { giftCode: string; expiresAtMs: number };
    expect(body.giftCode).toMatch(/^PAYA(-[0-9A-Z]{4}){7}$/);
    expect(body.giftCode).not.toBe(code);
    expect(body.expiresAtMs).toBe(madeAtMs + GIFT_LINK_TTL_MS);
  });

  it("maps each refused request to its status and code", async () => {
    const { url } = await startGiftKit();
    const [used = "", fresh = ""] = await issue(url, 2);
    await post(`${url}/v1/redeem`, { code: used, address: ADDRESS_A });
    const giftCode = await makeGiftCode(url, fresh);
    const cases: readonly (readonly [unknown, number, string])[] = [
      [{ code: used }, 409, "VOUCHER_USED"],
      [{ code: giftCode }, 409, "GIFT_NOT_REGIFTABLE"],
      [{ code: fresh }, 409, "GIFT_ALREADY_MADE"],
      [{ code: formatVoucherCode(new Uint8Array(VOUCHER_BYTES)) }, 404, "VOUCHER_UNKNOWN"],
      [{ code: mistype(fresh) }, 400, "VOUCHER_CHECKSUM_INVALID"],
      [{ code: "PAYA-1234" }, 400, "VOUCHER_FORMAT_INVALID"],
      [{ code: "x".repeat(101) }, 400, "BODY_INVALID"],
      [{}, 400, "BODY_INVALID"],
      ["not json", 400, "BODY_INVALID"],
    ];
    for (const [body, status, code] of cases) {
      const response = await post(`${url}/v1/gifts`, body);
      expect([response.status, ((await response.json()) as { error: string }).error]).toEqual([
        status,
        code,
      ]);
    }
  });

  it("answers 405 to anything but POST", async () => {
    const { url } = await startGiftKit();
    expect((await fetch(`${url}/v1/gifts`)).status).toBe(405);
    expect((await fetch(`${url}/v1/gifts/status`)).status).toBe(405);
  });

  it("refuses a second link while the first is live, says until when, and makes one after", async () => {
    const { url, setNow, madeAtMs } = await startGiftKit();
    const [code = ""] = await issue(url, 1);
    await makeGiftCode(url, code);
    const again = await post(`${url}/v1/gifts`, { code });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({
      error: "GIFT_ALREADY_MADE",
      message:
        "This voucher already has a gift link that has not expired. Use that link, or make a new one after it expires.",
      expiresAtMs: madeAtMs + GIFT_LINK_TTL_MS,
    });
    setNow(madeAtMs + GIFT_LINK_TTL_MS);
    expect((await post(`${url}/v1/gifts`, { code })).status).toBe(201);
  });

  it("answers each gift link's state in order, without operator token", async () => {
    const { url, madeAtMs } = await startGiftKit();
    const [first = "", second = ""] = await issue(url, 2);
    const waiting = await makeGiftCode(url, first);
    const used = await makeGiftCode(url, second);
    await post(`${url}/v1/redeem`, { code: used, address: ADDRESS_A });
    const response = await post(`${url}/v1/gifts/status`, { codes: [waiting, used, first] });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      gifts: [
        { state: "waiting", expiresAtMs: madeAtMs + GIFT_LINK_TTL_MS },
        { state: "used", expiresAtMs: madeAtMs + GIFT_LINK_TTL_MS },
        { state: "unknown", expiresAtMs: null },
      ],
    });
  });

  it("refuses a status request without a list of 1 to 50 codes", async () => {
    const { url } = await startGiftKit();
    const bodies: readonly unknown[] = [
      {},
      { codes: [] },
      { codes: "PAYA" },
      { codes: [1] },
      { codes: ["x".repeat(101)] },
      { codes: Array.from({ length: 51 }, () => "PAYA") },
    ];
    for (const body of bodies) {
      const response = await post(`${url}/v1/gifts/status`, body);
      expect([response.status, ((await response.json()) as { error: string }).error]).toEqual([
        400,
        "BODY_INVALID",
      ]);
    }
  });

  it("redeems a gift code once and refuses it after with 409", async () => {
    const { url } = await startGiftKit();
    const [code = ""] = await issue(url, 1);
    const giftCode = await makeGiftCode(url, code);
    expect((await post(`${url}/v1/redeem`, { code: giftCode, address: ADDRESS_A })).status).toBe(
      200,
    );
    const second = await post(`${url}/v1/redeem`, { code: giftCode, address: ADDRESS_B });
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ error: "VOUCHER_USED" });
  });

  it("refuses an expired gift with 410 and says to ask the sender for a new link", async () => {
    const { url, setNow, madeAtMs, wallet } = await startGiftKit();
    const [code = ""] = await issue(url, 1);
    const giftCode = await makeGiftCode(url, code);
    setNow(madeAtMs + GIFT_LINK_TTL_MS);
    const response = await post(`${url}/v1/redeem`, { code: giftCode, address: ADDRESS_A });
    expect(response.status).toBe(410);
    expect(await response.json()).toEqual({
      error: "VOUCHER_EXPIRED",
      message: "This gift link has expired. Ask the person who sent it for a new one.",
    });
    expect(wallet.prepared).toHaveLength(0);
  });

  it("sends CORS headers to the app's origin only", async () => {
    const { url } = await startGiftKit();
    const preflight = (origin: string, path = "/v1/gifts") =>
      fetch(`${url}${path}`, { method: "OPTIONS", headers: { origin } });
    expect((await preflight(APP_ORIGIN)).headers.get("access-control-allow-origin")).toBe(
      APP_ORIGIN,
    );
    expect(
      (await preflight(APP_ORIGIN, "/v1/gifts/status")).headers.get("access-control-allow-origin"),
    ).toBe(APP_ORIGIN);
    expect(
      (await preflight("https://elsewhere.example")).headers.get("access-control-allow-origin"),
    ).toBeNull();
  });

  it("logs the path and the voucher id, never the giver's code or the gift code", async () => {
    const { url, lines } = await startGiftKit();
    const [code = ""] = await issue(url, 1);
    const giftCode = await makeGiftCode(url, code);
    await post(`${url}/v1/gifts`, { code: giftCode });
    await post(`${url}/v1/gifts/status`, { codes: [giftCode] });
    await post(`${url}/v1/redeem`, { code: giftCode, address: ADDRESS_A });
    const logged = lines.join("\n");
    expect(logged).toContain('"path":"/v1/gifts"');
    expect(logged).toContain('"msg":"gift made"');
    for (const secret of [code, giftCode]) {
      for (const form of [secret, secret.replaceAll("-", ""), secret.slice(5)]) {
        expect(logged).not.toContain(form);
      }
    }
  });
});

describe("POST /v1/redeem-credit", () => {
  const ACCOUNT = "a".repeat(64);

  // Stands in for the redeemer, whose flow redeem-credit.test.ts covers: it answers in turn.
  async function startCredit(...results: readonly RedeemCreditResult[]) {
    const calls: { code: string; accountId: string }[] = [];
    const redeemCredit: RedeemCredit = (input) => {
      calls.push(input);
      return Promise.resolve(results[calls.length - 1] ?? { refuse: "VOUCHER_UNKNOWN" });
    };
    const kit = await startKit(undefined, undefined, redeemCredit);
    return { ...kit, calls };
  }

  it("answers 200 credited with the balance, held by PayAsYouAsk", async () => {
    const { url, calls } = await startCredit({
      credited: { valueUsdCents: 500n, balanceUsdMicros: 7_000_000n },
    });
    const response = await post(`${url}/v1/redeem-credit`, { code: "PAYA-X", accountId: ACCOUNT });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "credited",
      valueUsdCents: "500",
      balanceUsdMicros: "7000000",
      heldBy: "PayAsYouAsk",
    });
    expect(calls).toEqual([{ code: "PAYA-X", accountId: ACCOUNT }]);
  });

  it("answers 202 unconfirmed with Retry-After, and 503 when nothing was paid", async () => {
    const { url } = await startCredit(
      { unconfirmed: { valueUsdCents: 500n } },
      { unavailable: "SERVICE_UNAVAILABLE" },
    );
    const body = { code: "PAYA-X", accountId: ACCOUNT };
    const waiting = await post(`${url}/v1/redeem-credit`, body);
    expect(waiting.status).toBe(202);
    expect(waiting.headers.get("retry-after")).toBe("10");
    expect(await waiting.json()).toMatchObject({ status: "unconfirmed", heldBy: "PayAsYouAsk" });
    const unavailable = await post(`${url}/v1/redeem-credit`, body);
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toMatchObject({ error: "SERVICE_UNAVAILABLE" });
  });

  it("answers a refusal with its code and status", async () => {
    const { url } = await startCredit(
      { refuse: "CREDIT_CAP_REACHED" },
      { refuse: "ACCOUNT_INVALID" },
      { refuse: "CREDIT_PAYMENT_FAILED" },
    );
    const body = { code: "PAYA-X", accountId: ACCOUNT };
    const statuses = [];
    for (const code of ["CREDIT_CAP_REACHED", "ACCOUNT_INVALID", "CREDIT_PAYMENT_FAILED"]) {
      const response = await post(`${url}/v1/redeem-credit`, body);
      expect(await response.json()).toMatchObject({ error: code });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([409, 400, 409]);
  });

  it("refuses a body without a code or account, and allows the app origin", async () => {
    const { url, calls } = await startCredit();
    expect((await post(`${url}/v1/redeem-credit`, { code: "PAYA-X" })).status).toBe(400);
    expect(calls).toHaveLength(0);
    const preflight = await fetch(`${url}/v1/redeem-credit`, {
      method: "OPTIONS",
      headers: { origin: APP_ORIGIN },
    });
    expect(preflight.headers.get("access-control-allow-origin")).toBe(APP_ORIGIN);
  });

  it("does not exist without a service to credit", async () => {
    const { url } = await startKit();
    const response = await post(`${url}/v1/redeem-credit`, { code: "x", accountId: ACCOUNT });
    expect(response.status).toBe(404);
  });
});
