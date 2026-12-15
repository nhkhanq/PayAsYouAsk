import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  constantTimeEqual,
  CREDIT_HELD_BY,
  type VoucherRedeemRefusalCode,
  parseVoucherCode,
  voucherRecordId,
} from "@payasyouask/core";
import { dashboardJson, type DashboardView } from "#src/dashboard/dashboard.ts";
import {
  formatUsdCents,
  renderDashboardPage,
  renderLoginPage,
  type BatchRow,
} from "#src/dashboard/dashboard-page.ts";
import {
  cookieValue,
  createLoginThrottle,
  createOperatorSessions,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  type LoginThrottle,
  type OperatorSessions,
} from "#src/dashboard/operator-sessions.ts";
import { openCodes, sealCodes, type BatchStore } from "#src/vouchers/voucher-batches.ts";
import type { IssueResult } from "#src/vouchers/issue-vouchers.ts";
import type { ChannelRecycler } from "#src/channels/channel-recycler.ts";
import type { Logger } from "#src/logging/logger.ts";
import type { GiftStatus } from "#src/gifts/gift-status.ts";
import type { GiftRefusalCode, MakeGiftResult } from "#src/gifts/make-gift.ts";
import type { RedeemCredit, RedeemCreditRefusalCode } from "#src/redeem/redeem-credit.ts";
import type { RedeemedTransfer, RedeemVoucher } from "#src/redeem/redeem-voucher.ts";
import {
  renderMintNotice,
  renderVoucherSheet,
  type SheetState,
} from "#src/dashboard/voucher-sheet-page.ts";

export type ResellerServerOptions = {
  readonly logger: Logger;
  readonly redeem: RedeemVoucher;
  readonly issue: (input: { count: number; valueUsdCents: bigint }) => Promise<IssueResult>;
  /** Swaps the giver's own voucher code for a gift code; public, like redeeming. */
  readonly gift: (input: { code: string }) => Promise<MakeGiftResult>;
  /** Where each gift link stands; public, since only a holder of the link knows its code. */
  readonly giftStatus: (codes: readonly string[]) => readonly GiftStatus[];
  /**
   * The smallest value a voucher may be made with, in US cents, at the current rate: below it a
   * voucher cannot pay its own channel deposit. Without it, or with no rate, any value is made.
   */
  readonly minVoucherUsdCents?: () => bigint | undefined;
  /** Without it, `/v1/redeem-credit` does not exist. */
  readonly redeemCredit?: RedeemCredit;
  readonly operatorToken: string;
  /** Without it, no CORS headers are sent and only same-origin pages can call the kit. */
  readonly appOrigin?: string;
  readonly isRateSimulated: boolean;
  /** Read only: counts and sums, never a user's key, address or request. */
  readonly dashboard: () => DashboardView;
  /** Closes spent or idle user channels and refills float; a pass may take minutes. */
  readonly recycler: Pick<ChannelRecycler, "run" | "state">;
  /** Signed-in dashboard sessions; a fresh set when left out. */
  readonly sessions?: OperatorSessions;
  readonly loginThrottle?: LoginThrottle;
  /** Batches made from the dashboard, kept sealed to open again; none kept when left out. */
  readonly batches?: BatchStore;
  /** Where a voucher stands, for the batch list and sheets. */
  readonly voucherStateOf?: (voucherId: string) => SheetState | undefined;
};

type Reply = {
  readonly status: number;
  readonly body: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  /** Sent as the page instead of `body` as JSON. */
  readonly html?: string;
};

const BODY_MAX_BYTES = 4 * 1024;
const UNAVAILABLE_RETRY_AFTER_SEC = 5;
const UNCONFIRMED_RETRY_AFTER_SEC = 10;
const CODE_MAX_LENGTH = 100;
const ADDRESS_MAX_LENGTH = 1000;
const VALUE_PATTERN = /^\d{1,7}$/;
const ACCOUNT_MAX_LENGTH = 64;
const BATCH_PATTERN = /^[0-9a-f]{32}$/;
const COUNT_PATTERN = /^\d{1,3}$/;
const VALUE_USD_PATTERN = /^(\d{1,3})(?:\.(\d{1,2}))?$/;
const MINT_BATCHES_KEPT = 1000;
const PUBLIC_PATHS = new Set([
  "/health",
  "/v1/redeem",
  "/v1/redeem-credit",
  "/v1/gifts",
  "/v1/gifts/status",
]);
// Enough for the links one person keeps on a device.
const GIFT_STATUS_MAX_CODES = 50;
// The page has no script and loads only the app's fonts from its own origin; its one style element
// is inline. Its one form posts to the kit itself.
const PAGE_HEADERS: Readonly<Record<string, string>> = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; base-uri 'none'; form-action 'self'; " +
    "frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

const REFUSAL_STATUS: Readonly<Record<VoucherRedeemRefusalCode, number>> = {
  VOUCHER_FORMAT_INVALID: 400,
  VOUCHER_CHECKSUM_INVALID: 400,
  ADDRESS_INVALID: 400,
  ADDRESS_NETWORK_MISMATCH: 400,
  VOUCHER_UNKNOWN: 404,
  VOUCHER_USED: 409,
  VOUCHER_EXPIRED: 410,
  VOUCHER_VALUE_TOO_SMALL: 422,
};

const REFUSAL_MESSAGE: Readonly<Record<VoucherRedeemRefusalCode, string>> = {
  VOUCHER_FORMAT_INVALID: "This is not a voucher code. Check what you typed.",
  VOUCHER_CHECKSUM_INVALID: "A character in this code is wrong. Check what you typed.",
  ADDRESS_INVALID: "This is not a CKB address.",
  ADDRESS_NETWORK_MISMATCH: "This address is not a testnet address.",
  VOUCHER_UNKNOWN: "This code was not issued by this reseller.",
  VOUCHER_USED: "This code was already used.",
  VOUCHER_EXPIRED: "This gift link has expired. Ask the person who sent it for a new one.",
  VOUCHER_VALUE_TOO_SMALL:
    "This voucher is worth too little to open a channel at today's rate. Nothing was sent; the code still works.",
};

const CREDIT_REFUSAL_STATUS: Readonly<Record<RedeemCreditRefusalCode, number>> = {
  VOUCHER_FORMAT_INVALID: 400,
  VOUCHER_CHECKSUM_INVALID: 400,
  ACCOUNT_INVALID: 400,
  VOUCHER_UNKNOWN: 404,
  VOUCHER_USED: 409,
  CREDIT_CAP_REACHED: 409,
  CREDIT_VALUE_INVALID: 409,
  CREDIT_PAYMENT_FAILED: 409,
  VOUCHER_EXPIRED: 410,
};

const CREDIT_REFUSAL_MESSAGE: Readonly<Record<RedeemCreditRefusalCode, string>> = {
  VOUCHER_FORMAT_INVALID: REFUSAL_MESSAGE.VOUCHER_FORMAT_INVALID,
  VOUCHER_CHECKSUM_INVALID: REFUSAL_MESSAGE.VOUCHER_CHECKSUM_INVALID,
  ACCOUNT_INVALID: "This is not a credit account.",
  VOUCHER_UNKNOWN: REFUSAL_MESSAGE.VOUCHER_UNKNOWN,
  VOUCHER_USED: REFUSAL_MESSAGE.VOUCHER_USED,
  CREDIT_CAP_REACHED:
    "This voucher would take your credit above its cap. Nothing was paid; the code still works.",
  CREDIT_VALUE_INVALID:
    "This voucher cannot become credit. Nothing was paid; the code still works.",
  CREDIT_PAYMENT_FAILED: "The payment did not go through. Nothing was paid; the code still works.",
  VOUCHER_EXPIRED: REFUSAL_MESSAGE.VOUCHER_EXPIRED,
};

const GIFT_REFUSAL_STATUS: Readonly<Record<GiftRefusalCode, number>> = {
  VOUCHER_FORMAT_INVALID: 400,
  VOUCHER_CHECKSUM_INVALID: 400,
  VOUCHER_UNKNOWN: 404,
  VOUCHER_USED: 409,
  GIFT_NOT_REGIFTABLE: 409,
  GIFT_ALREADY_MADE: 409,
};

const GIFT_REFUSAL_MESSAGE: Readonly<Record<GiftRefusalCode, string>> = {
  VOUCHER_FORMAT_INVALID: REFUSAL_MESSAGE.VOUCHER_FORMAT_INVALID,
  VOUCHER_CHECKSUM_INVALID: REFUSAL_MESSAGE.VOUCHER_CHECKSUM_INVALID,
  VOUCHER_UNKNOWN: REFUSAL_MESSAGE.VOUCHER_UNKNOWN,
  VOUCHER_USED: "This code was already used, so it cannot be given as a gift.",
  GIFT_NOT_REGIFTABLE: "This is a gift code. Redeem it; it cannot be given again.",
  GIFT_ALREADY_MADE:
    "This voucher already has a gift link that has not expired. Use that link, or make a new one after it expires.",
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const error = (status: number, code: string): Reply => ({ status, body: { error: code } });

async function readText(request: IncomingMessage): Promise<Reply | { readonly text: string }> {
  const chunks: Buffer[] = [];
  let sizeBytes = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    sizeBytes += chunk.length;
    if (sizeBytes > BODY_MAX_BYTES) return error(400, "BODY_TOO_LARGE");
    chunks.push(chunk);
  }
  return { text: Buffer.concat(chunks).toString("utf8") };
}

async function readJson(request: IncomingMessage): Promise<Reply | { readonly json: unknown }> {
  const body = await readText(request);
  if (!("text" in body)) return body;
  try {
    return { json: JSON.parse(body.text) as unknown };
  } catch {
    // Converted to an outcome: a body that is not JSON is the client's error.
    return error(400, "BODY_INVALID");
  }
}

function transferView(transfer: RedeemedTransfer, isRateSimulated: boolean) {
  return {
    txHash: transfer.txHash,
    amountShannons: String(transfer.amountShannons),
    reserveShannons: String(transfer.reserveShannons),
    valueUsdCents: String(transfer.valueUsdCents),
    rateSimulated: isRateSimulated,
  };
}

// JSON routes take the token as a Bearer; the page takes it as the Basic password, which a
// browser can ask for, with any user name.
function presentedToken(header: string, scheme: "Bearer" | "Basic"): string {
  if (!header.startsWith(`${scheme} `)) return "";
  const credential = header.slice(scheme.length + 1);
  if (scheme === "Bearer") return credential;
  const decoded = Buffer.from(credential, "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  return colon === -1 ? "" : decoded.slice(colon + 1);
}

function isOperatorToken(presented: string, operatorToken: string): boolean {
  const encoder = new TextEncoder();
  return constantTimeEqual(encoder.encode(presented), encoder.encode(operatorToken));
}

function isOperator(
  request: IncomingMessage,
  operatorToken: string,
  scheme: "Bearer" | "Basic" = "Bearer",
): boolean {
  return isOperatorToken(
    presentedToken(request.headers.authorization ?? "", scheme),
    operatorToken,
  );
}

// The caller, for slowing down guesses: the address the proxy in front reports, else the socket's.
function clientOf(request: IncomingMessage): string {
  const forwarded = request.headers["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0]?.trim();
  return first !== undefined && first !== "" ? first : (request.socket.remoteAddress ?? "unknown");
}

const sessionCookie = (id: string, maxAgeSec: number): string =>
  `${SESSION_COOKIE}=${id}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${String(maxAgeSec)}`;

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

// A browser marks where a form post came from; a cross-site post would carry the cached Basic
// credentials, so only the dashboard's own form, or a client that is not a browser, may mint.
function isOwnForm(request: IncomingMessage): boolean {
  const site = request.headers["sec-fetch-site"];
  if (site !== undefined) return site === "same-origin";
  return request.headers.origin === undefined;
}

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

export function createResellerServer(options: ResellerServerOptions): Server {
  const { logger, isRateSimulated } = options;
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

  const redeemReply = async (json: unknown): Promise<Reply> => {
    if (!isRecord(json)) return error(400, "BODY_INVALID");
    const { code, address } = json;
    if (
      typeof code !== "string" ||
      typeof address !== "string" ||
      code.length > CODE_MAX_LENGTH ||
      address.length > ADDRESS_MAX_LENGTH
    ) {
      return error(400, "BODY_INVALID");
    }
    const result = await options.redeem({ code, address });
    if ("refuse" in result) {
      return {
        status: REFUSAL_STATUS[result.refuse],
        body: { error: result.refuse, message: REFUSAL_MESSAGE[result.refuse] },
      };
    }
    if ("unavailable" in result) {
      return {
        status: 503,
        body: { error: result.unavailable, message: "Nothing was sent. Try again shortly." },
        headers: { "retry-after": String(UNAVAILABLE_RETRY_AFTER_SEC) },
      };
    }
    if ("confirmed" in result) {
      return {
        status: 200,
        body: { status: "confirmed", ...transferView(result.confirmed, isRateSimulated) },
      };
    }
    return {
      status: 202,
      body: {
        status: "unconfirmed",
        ...(result.isRejected ? { error: "TRANSFER_NOT_CONFIRMED" } : {}),
        message: "We can't confirm the transfer yet. Try again with the same code and address.",
        ...transferView(result.unconfirmed, isRateSimulated),
      },
      headers: { "retry-after": String(UNCONFIRMED_RETRY_AFTER_SEC) },
    };
  };

  const redeemCreditReply = async (redeemCredit: RedeemCredit, json: unknown): Promise<Reply> => {
    if (!isRecord(json)) return error(400, "BODY_INVALID");
    const { code, accountId } = json;
    if (
      typeof code !== "string" ||
      typeof accountId !== "string" ||
      code.length > CODE_MAX_LENGTH ||
      accountId.length > ACCOUNT_MAX_LENGTH
    ) {
      return error(400, "BODY_INVALID");
    }
    const result = await redeemCredit({ code, accountId });
    if ("refuse" in result) {
      return {
        status: CREDIT_REFUSAL_STATUS[result.refuse],
        body: { error: result.refuse, message: CREDIT_REFUSAL_MESSAGE[result.refuse] },
      };
    }
    if ("unavailable" in result) {
      return {
        status: 503,
        body: { error: result.unavailable, message: "Nothing was paid. Try again shortly." },
        headers: { "retry-after": String(UNAVAILABLE_RETRY_AFTER_SEC) },
      };
    }
    if ("credited" in result) {
      return {
        status: 200,
        body: {
          status: "credited",
          valueUsdCents: String(result.credited.valueUsdCents),
          balanceUsdMicros: String(result.credited.balanceUsdMicros),
          heldBy: CREDIT_HELD_BY,
        },
      };
    }
    return {
      status: 202,
      body: {
        status: "unconfirmed",
        message: "We can't confirm the credit yet. Try again with the same code and account.",
        valueUsdCents: String(result.unconfirmed.valueUsdCents),
        heldBy: CREDIT_HELD_BY,
      },
      headers: { "retry-after": String(UNCONFIRMED_RETRY_AFTER_SEC) },
    };
  };

  const issueReply = async (json: unknown): Promise<Reply> => {
    if (!isRecord(json)) return error(400, "BODY_INVALID");
    const { count, valueUsdCents } = json;
    const value = String(valueUsdCents);
    const isValueShaped =
      (typeof valueUsdCents === "string" || typeof valueUsdCents === "number") &&
      VALUE_PATTERN.test(value);
    if (typeof count !== "number" || !isValueShaped) return error(400, "BODY_INVALID");
    const smallest = options.minVoucherUsdCents?.();
    if (smallest !== undefined && BigInt(value) < smallest) {
      return {
        status: 400,
        body: { error: "VOUCHER_VALUE_TOO_SMALL", minValueUsdCents: smallest.toString() },
      };
    }
    const result = await options.issue({ count, valueUsdCents: BigInt(value) });
    if ("refuse" in result) return error(400, result.refuse);
    logger.info("vouchers issued", {
      count: result.ok.length,
      valueUsdCents: BigInt(value),
      voucherIds: result.ok.map((voucher) => voucher.voucherId),
    });
    return {
      status: 201,
      body: {
        vouchers: result.ok.map((voucher) => ({
          code: voucher.code,
          voucherId: voucher.voucherId,
          valueUsdCents: String(voucher.valueUsdCents),
        })),
      },
    };
  };

  const giftReply = async (json: unknown): Promise<Reply> => {
    if (!isRecord(json)) return error(400, "BODY_INVALID");
    const { code } = json;
    if (typeof code !== "string" || code.length > CODE_MAX_LENGTH) {
      return error(400, "BODY_INVALID");
    }
    const result = await options.gift({ code });
    if ("refuse" in result) {
      return {
        status: GIFT_REFUSAL_STATUS[result.refuse],
        body: {
          error: result.refuse,
          message: GIFT_REFUSAL_MESSAGE[result.refuse],
          ...(result.expiresAtMs === undefined ? {} : { expiresAtMs: result.expiresAtMs }),
        },
      };
    }
    logger.info("gift made", {
      voucherId: result.ok.voucherId,
      expiresAtMs: result.ok.expiresAtMs,
    });
    return {
      status: 201,
      body: { giftCode: result.ok.giftCode, expiresAtMs: result.ok.expiresAtMs },
    };
  };

  // Codes come in the body, never the address, so no proxy log or history holds them.
  const giftStatusReply = (json: unknown): Reply => {
    if (!isRecord(json)) return error(400, "BODY_INVALID");
    const { codes } = json;
    if (
      !Array.isArray(codes) ||
      codes.length === 0 ||
      codes.length > GIFT_STATUS_MAX_CODES ||
      !codes.every((code) => typeof code === "string" && code.length <= CODE_MAX_LENGTH)
    ) {
      return error(400, "BODY_INVALID");
    }
    const gifts = options.giftStatus(codes as readonly string[]).map((status) => ({
      state: status.state,
      expiresAtMs: status.state === "unknown" ? null : status.expiresAtMs,
    }));
    return { status: 200, body: { gifts } };
  };

  const route = async (request: IncomingMessage, path: string): Promise<Reply> => {
    const { method } = request;
    if (path === "/health") {
      if (method !== "GET") return error(405, "METHOD_NOT_ALLOWED");
      return {
        status: 200,
        body: { status: "ok", network: "testnet", rateSimulated: isRateSimulated },
      };
    }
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
    const { redeemCredit } = options;
    if (path === "/v1/redeem-credit" && redeemCredit !== undefined) {
      if (method !== "POST") return error(405, "METHOD_NOT_ALLOWED");
      const body = await readJson(request);
      return "json" in body ? redeemCreditReply(redeemCredit, body.json) : body;
    }
    if (path === "/v1/gifts/status") {
      if (method !== "POST") return error(405, "METHOD_NOT_ALLOWED");
      const body = await readJson(request);
      return "json" in body ? giftStatusReply(body.json) : body;
    }
    if (path === "/v1/redeem" || path === "/v1/vouchers" || path === "/v1/gifts") {
      if (method !== "POST") return error(405, "METHOD_NOT_ALLOWED");
      if (path === "/v1/vouchers" && !isOperator(request, options.operatorToken)) {
        return error(401, "UNAUTHORIZED");
      }
      const body = await readJson(request);
      if (!("json" in body)) return body;
      if (path === "/v1/gifts") return giftReply(body.json);
      return path === "/v1/redeem" ? redeemReply(body.json) : issueReply(body.json);
    }
    return error(404, "NOT_FOUND");
  };

  const corsHeaders = (request: IncomingMessage, path: string): Record<string, string> => {
    const origin = request.headers.origin;
    if (
      options.appOrigin === undefined ||
      origin !== options.appOrigin ||
      !PUBLIC_PATHS.has(path)
    ) {
      return {};
    }
    return {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET, POST",
      "access-control-allow-headers": "content-type",
      "access-control-expose-headers": "retry-after, x-request-id",
      vary: "origin",
    };
  };

  const respond = (response: ServerResponse, reply: Reply, headers: Record<string, string>) => {
    response.writeHead(reply.status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
      ...reply.headers,
    });
    response.end(reply.html ?? JSON.stringify(reply.body));
  };

  return createServer((request, response) => {
    const requestId = randomUUID();
    const log = logger.child({ requestId });
    // Node's parser lets through targets such as `//[`, which no URL can hold.
    const path = URL.parse(request.url ?? "/", "http://localhost")?.pathname;
    if (path === undefined) {
      log.info("request", { method: request.method, status: 400 });
      respond(response, error(400, "PATH_INVALID"), { "x-request-id": requestId });
      return;
    }
    const headers = { "x-request-id": requestId, ...corsHeaders(request, path) };
    if (request.method === "OPTIONS") {
      response.writeHead(204, headers);
      response.end();
      return;
    }
    route(request, path)
      .catch((cause: unknown) => {
        // Converted to an outcome: logged for the operator, the client sees only a code.
        log.error("request failed", { path, error: cause });
        return error(500, "INTERNAL_ERROR");
      })
      .then((reply) => {
        log.info("request", { method: request.method, path, status: reply.status });
        respond(response, reply, headers);
      })
      .catch((cause: unknown) => {
        // Recovered: the client went away while the reply was written.
        log.warn("reply not written", { path, error: cause });
      });
  });
}
