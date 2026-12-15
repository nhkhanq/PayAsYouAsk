import type { IncomingMessage } from "node:http";
import { constantTimeEqual } from "@payasyouask/core";
import { SESSION_COOKIE } from "#src/dashboard/operator-sessions.ts";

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

export function isOperatorToken(presented: string, operatorToken: string): boolean {
  const encoder = new TextEncoder();
  return constantTimeEqual(encoder.encode(presented), encoder.encode(operatorToken));
}

export function isOperator(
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
export function clientOf(request: IncomingMessage): string {
  const forwarded = request.headers["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0]?.trim();
  return first !== undefined && first !== "" ? first : (request.socket.remoteAddress ?? "unknown");
}

export const sessionCookie = (id: string, maxAgeSec: number): string =>
  `${SESSION_COOKIE}=${id}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${String(maxAgeSec)}`;

// A browser marks where a form post came from; a cross-site post would carry the cached Basic
// credentials, so only the dashboard's own form, or a client that is not a browser, may mint.
export function isOwnForm(request: IncomingMessage): boolean {
  const site = request.headers["sec-fetch-site"];
  if (site !== undefined) return site === "same-origin";
  return request.headers.origin === undefined;
}
