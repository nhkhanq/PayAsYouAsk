import { randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { parseVoucherCode, voucherRecordId } from "@payasyouask/core";
import {
  type BatchRow,
  formatUsdCents,
  renderDashboardPage,
  renderLoginPage,
} from "#src/dashboard/dashboard-page.ts";
import { dashboardJson } from "#src/dashboard/dashboard.ts";
import {
  cookieValue,
  createLoginThrottle,
  createOperatorSessions,
  SESSION_COOKIE,
  SESSION_TTL_MS,
} from "#src/dashboard/operator-sessions.ts";
import { renderMintNotice, renderVoucherSheet } from "#src/dashboard/voucher-sheet-page.ts";
import {
  clientOf,
  isOperator,
  isOperatorToken,
  isOwnForm,
  sessionCookie,
} from "#src/http/operator-auth.ts";
import { error, PAGE_HEADERS, readText, type Reply, type Route } from "#src/http/replies.ts";
import type { ResellerServerOptions } from "#src/http/server-options.ts";
import { openCodes, sealCodes } from "#src/vouchers/voucher-batches.ts";

const BATCH_PATTERN = /^[0-9a-f]{32}$/;
const COUNT_PATTERN = /^\d{1,3}$/;
const VALUE_USD_PATTERN = /^(\d{1,3})(?:\.(\d{1,2}))?$/;
const MINT_BATCHES_KEPT = 1000;

// A sheet's one script, its print button, runs only with this page's nonce.
const sheetHeaders = (nonce: string): Readonly<Record<string, string>> => ({
  ...PAGE_HEADERS,
  "content-security-policy":
    `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src data:; font-src 'self'; ` +
    "base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
});

/** The voucher file's key for a code: the same one redeeming reads. */
function recordIdOf(code: string): string {
  const parsed = parseVoucherCode(code);
  return "ok" in parsed ? voucherRecordId(parsed.ok) : "";
}

const BATCH_PATH = /^\/dashboard\/batches\/([0-9a-f]{32})$/;

function valueUsdCents(text: string): bigint | undefined {
  const match = VALUE_USD_PATTERN.exec(text);
  if (match === null) return undefined;
  const [, whole = "0", fraction = ""] = match;
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

const mintPage = (status: number, title: string, text: string): Reply => ({
  status,
  body: undefined,
  html: renderMintNotice(title, text),
  headers: PAGE_HEADERS,
});

/** The operator's side: the dashboard page with its sign-in and batches, its JSON, and recycling. */
export function dashboardRoutes(options: ResellerServerOptions): Route {
  const { logger } = options;
  const madeBatches = new Set<string>();
  const sessions =
    options.sessions ??
    createOperatorSessions({
      now: Date.now,
      randomId: () => randomBytes(32).toString("base64url"),
    });
  const loginThrottle = options.loginThrottle ?? createLoginThrottle({ now: Date.now });
  const isSignedIn = (request: IncomingMessage): boolean =>
    sessions.isValid(cookieValue(request.headers.cookie, SESSION_COOKIE));
  const loginPage = (status: number, error?: string): Reply => ({
    status,
    body: undefined,
    html: renderLoginPage(error),
    headers: PAGE_HEADERS,
  });
  const redirect = (location: string, cookie?: string): Reply => ({
    status: 303,
    body: undefined,
    html: "",
    headers: {
      ...PAGE_HEADERS,
      location,
      ...(cookie === undefined ? {} : { "set-cookie": cookie }),
    },
  });

  const batchRows = (): readonly BatchRow[] | undefined =>
    options.batches?.list().map((batch) => {
      const states = batch.voucherIds.map((id) => options.voucherStateOf?.(id));
      return {
        id: batch.id,
        createdAtMs: batch.createdAtMs,
        count: batch.voucherIds.length,
        valueUsdCents: batch.valueUsdCents,
        unused: states.filter((state) => state === "unused").length,
        used: states.filter((state) => state === "used").length,
        inProgress: states.filter((state) => state === "busy").length,
      };
    });

  const loginReply = async (request: IncomingMessage): Promise<Reply> => {
    if (!isOwnForm(request)) return error(403, "CROSS_SITE_FORM");
    const client = clientOf(request);
    if (!loginThrottle.isAllowed(client)) {
      return loginPage(429, "Too many wrong tokens. Wait a few minutes, then try again.");
    }
    const body = await readText(request);
    if (!("text" in body)) return body;
    const presented = new URLSearchParams(body.text).get("token") ?? "";
    if (!isOperatorToken(presented, options.operatorToken)) {
      loginThrottle.failed(client);
      logger.info("dashboard sign-in refused", { client });
      return loginPage(401, "That is not this kit's operator token.");
    }
    loginThrottle.succeeded(client);
    logger.info("dashboard signed in", { client });
    return redirect("../dashboard", sessionCookie(sessions.create(), SESSION_TTL_MS / 1000));
  };

  const batchSheetReply = (id: string): Reply => {
    const batch = options.batches?.get(id);
    const codes = batch === undefined ? undefined : openCodes(batch.sealed, options.operatorToken);
    if (batch === undefined || codes === undefined) {
      return mintPage(
        404,
        "Sheet not found",
        "This batch is not kept here, or it was sealed with an operator token that has since changed.",
      );
    }
    const nonce = randomBytes(16).toString("base64");
    return {
      status: 200,
      body: undefined,
      html: renderVoucherSheet({
        vouchers: codes.map((code, index) => ({
          code,
          voucherId: batch.voucherIds[index] ?? "",
          valueUsdCents: batch.valueUsdCents,
        })),
        appOrigin: options.appOrigin,
        createdAtMs: batch.createdAtMs,
        ...(options.voucherStateOf === undefined ? {} : { stateOf: options.voucherStateOf }),
        printNonce: nonce,
      }),
      headers: sheetHeaders(nonce),
    };
  };

  const mintReply = async (request: IncomingMessage): Promise<Reply> => {
    if (!isOwnForm(request)) return error(403, "CROSS_SITE_FORM");
    const body = await readText(request);
    if (!("text" in body)) return body;
    const form = new URLSearchParams(body.text);
    const batch = form.get("batch") ?? "";
    const count = form.get("count") ?? "";
    const value = valueUsdCents(form.get("valueUsd") ?? "");
    if (!BATCH_PATTERN.test(batch) || !COUNT_PATTERN.test(count) || value === undefined) {
      return mintPage(
        400,
        "Nothing made",
        "The form was not filled in right. No voucher was made.",
      );
    }
    const smallest = options.minVoucherUsdCents?.();
    if (smallest !== undefined && value < smallest) {
      return mintPage(
        400,
        "Nothing made",
        `Each voucher must be worth at least ${formatUsdCents(smallest)} at the current rate, so it ` +
          "can pay the user's 162 CKB channel deposit out of its own value. No voucher was made.",
      );
    }
    if (madeBatches.has(batch)) {
      return mintPage(
        409,
        "Already made",
        "This form was already sent, so no new vouchers were made. Its codes were shown once and " +
          "are not kept; make a new batch from the dashboard if they were lost.",
      );
    }
    madeBatches.add(batch);
    if (madeBatches.size > MINT_BATCHES_KEPT) {
      const [oldest] = madeBatches;
      if (oldest !== undefined) madeBatches.delete(oldest);
    }
    const result = await options.issue({ count: Number(count), valueUsdCents: value });
    if ("refuse" in result) {
      // Nothing was made, so the corrected form may be sent again.
      madeBatches.delete(batch);
      const text =
        result.refuse === "VOUCHER_COUNT_INVALID"
          ? "Make 1 to 100 vouchers at a time. No voucher was made."
          : "Each voucher is worth $0.01 to $100.00. No voucher was made.";
      return mintPage(400, "Nothing made", text);
    }
    logger.info("vouchers issued", {
      count: result.ok.length,
      valueUsdCents: value,
      voucherIds: result.ok.map((voucher) => voucher.voucherId),
      from: "dashboard",
    });
    if (options.batches !== undefined) {
      // Kept sealed, then shown from its own address: a reload shows the sheet, it makes nothing.
      options.batches.add({
        id: batch,
        createdAtMs: Date.now(),
        valueUsdCents: value,
        // The full record ids, as the voucher file keys them, so each code's state can be read.
        voucherIds: result.ok.map((voucher) => recordIdOf(voucher.code)),
        sealed: sealCodes(
          result.ok.map((voucher) => voucher.code),
          options.operatorToken,
        ),
      });
      return redirect(`batches/${batch}`);
    }
    return {
      status: 200,
      body: undefined,
      html: renderVoucherSheet({ vouchers: result.ok, appOrigin: options.appOrigin }),
      headers: PAGE_HEADERS,
    };
  };

  return async (request, path) => {
    const { method } = request;
    if (path === "/dashboard") {
      if (method !== "GET") return error(405, "METHOD_NOT_ALLOWED");
      if (!isSignedIn(request)) return loginPage(200);
      const minVoucher = options.minVoucherUsdCents?.();
      return {
        status: 200,
        body: undefined,
        html: renderDashboardPage(
          options.dashboard(),
          {
            batchId: randomUUID().replaceAll("-", ""),
            ...(minVoucher === undefined ? {} : { minValueUsdCents: minVoucher }),
          },
          batchRows(),
        ),
        headers: PAGE_HEADERS,
      };
    }
    if (path === "/dashboard/login") {
      if (method !== "POST") return error(405, "METHOD_NOT_ALLOWED");
      return loginReply(request);
    }
    if (path === "/dashboard/logout") {
      if (method !== "POST") return error(405, "METHOD_NOT_ALLOWED");
      if (!isOwnForm(request)) return error(403, "CROSS_SITE_FORM");
      sessions.end(cookieValue(request.headers.cookie, SESSION_COOKIE));
      return redirect("../dashboard", sessionCookie("", 0));
    }
    if (path === "/dashboard/vouchers") {
      if (method !== "POST") return error(405, "METHOD_NOT_ALLOWED");
      if (!isSignedIn(request)) return loginPage(401, "Sign in again: the session ended.");
      return mintReply(request);
    }
    const batchPath = BATCH_PATH.exec(path);
    if (batchPath?.[1] !== undefined) {
      if (method !== "GET") return error(405, "METHOD_NOT_ALLOWED");
      if (!isSignedIn(request)) return loginPage(401, "Sign in again: the session ended.");
      return batchSheetReply(batchPath[1]);
    }
    if (path === "/v1/dashboard") {
      if (method !== "GET") return error(405, "METHOD_NOT_ALLOWED");
      if (!isOperator(request, options.operatorToken)) return error(401, "UNAUTHORIZED");
      return { status: 200, body: dashboardJson(options.dashboard()) };
    }
    if (path === "/v1/recycle") {
      if (method !== "POST" && method !== "GET") return error(405, "METHOD_NOT_ALLOWED");
      if (!isOperator(request, options.operatorToken)) return error(401, "UNAUTHORIZED");
      if (method === "GET") return { status: 200, body: options.recycler.state() };
      options.recycler.run().catch((cause: unknown) => {
        // Recovered: the pass runs past this reply; the operator sees the crash in the log.
        logger.error("recycle pass crashed", { error: cause });
      });
      return { status: 202, body: options.recycler.state() };
    }
    return undefined;
  };
}
