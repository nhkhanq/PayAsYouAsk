import { formatCkb } from "@payasyouask/core";
import type { DashboardView } from "#src/dashboard.ts";

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);

const formatTime = (atMs: number): string =>
  `${new Date(atMs).toISOString().slice(0, 16).replace("T", " ")} UTC`;

const formatDate = (atMs: number): string => new Date(atMs).toISOString().slice(0, 10);

// Given whole dollars as a bigint only, so grouping never passes through floating point.
const USD_GROUPING = new Intl.NumberFormat("en-US", { useGrouping: true });

export function formatUsdCents(amountUsdCents: bigint): string {
  const whole = USD_GROUPING.format(amountUsdCents / 100n);
  return `$${whole}.${(amountUsdCents % 100n).toString().padStart(2, "0")}`;
}

// The app's ink, aqua, wait and fail colours and its spacing and type scales, declared once; the
// rules below use only these.
const STYLE = `
:root {
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px; --space-5: 24px;
  --space-6: 32px; --space-7: 48px;
  --text-xs: 12px; --text-sm: 14px; --text-base: 16px; --text-xl: 20px; --text-3xl: 30px;
  --weight-normal: 400; --weight-bold: 650;
  --leading-snug: 1.3; --leading-normal: 1.5;
  --font-sans: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --ink-050: hsl(190 33% 98%); --ink-200: hsl(198 20% 87%); --ink-500: hsl(204 14% 41%);
  --ink-600: hsl(205 20% 33%); --ink-900: hsl(206 48% 10%);
  --aqua-050: hsl(180 50% 96%); --aqua-700: hsl(188 80% 24%);
  --wait-100: hsl(42 90% 92%); --wait-300: hsl(40 88% 64%); --wait-800: hsl(36 50% 14%);
  --fail-100: hsl(6 80% 95%); --fail-300: hsl(4 85% 74%); --fail-800: hsl(4 45% 16%);
  --radius-control: 12px; --radius-card: 20px; --border-width: 1px;
  --page-max: 960px; --card-min: 220px;
}
* { box-sizing: border-box; }
body {
  margin: 0; padding: var(--space-6) var(--space-4); background: var(--ink-050);
  color: var(--ink-900); font: var(--weight-normal) var(--text-base) / var(--leading-normal) var(--font-sans);
}
main { max-width: var(--page-max); margin: 0 auto; }
h1, h2 { text-wrap: balance; }
h1 { margin: 0 0 var(--space-2); font-size: var(--text-xl); font-weight: var(--weight-bold); }
h2 { margin: 0 0 var(--space-4); font-size: var(--text-sm); font-weight: var(--weight-bold); color: var(--ink-600); }
section { margin-top: var(--space-7); }
p { margin: 0; }
.status { color: var(--ink-600); font-size: var(--text-sm); }
.notice {
  display: flex; gap: var(--space-3); margin-top: var(--space-5); padding: var(--space-4);
  border: var(--border-width) solid; border-radius: var(--radius-control);
}
.notice .mark { font-weight: var(--weight-bold); }
.notice-wait { background: var(--wait-100); border-color: var(--wait-300); color: var(--wait-800); }
.notice-fail { background: var(--fail-100); border-color: var(--fail-300); color: var(--fail-800); }
.cards { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fit, minmax(var(--card-min), 1fr)); }
.card {
  padding: var(--space-5); background: var(--aqua-050); border: var(--border-width) solid var(--ink-200);
  border-radius: var(--radius-card);
}
.label { color: var(--ink-600); font-size: var(--text-sm); }
.value {
  margin: var(--space-1) 0; font-size: var(--text-3xl); font-weight: var(--weight-bold);
  line-height: var(--leading-snug); color: var(--aqua-700); font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.note { color: var(--ink-500); font-size: var(--text-xs); }
.mint { display: flex; flex-wrap: wrap; gap: var(--space-4); align-items: end; }
.field { display: grid; gap: var(--space-1); font-size: var(--text-sm); color: var(--ink-600); }
.field input {
  width: 9em; padding: var(--space-2) var(--space-3); font: inherit; font-size: var(--text-base);
  color: var(--ink-900); background: white; border: var(--border-width) solid var(--ink-200);
  border-radius: var(--radius-control);
}
button, .button {
  padding: var(--space-2) var(--space-5); font: inherit; font-weight: var(--weight-bold); color: white;
  background: var(--aqua-700); border: 0; border-radius: var(--radius-control); cursor: pointer;
  text-decoration: none;
}
.mint-note { margin-top: var(--space-3); }
`;

// The page background, --ink-050; a meta tag cannot read a custom property.
const THEME_COLOR = "hsl(190 33% 98%)";

/** A complete page with no script and no external asset; the caller escapes `body`. */
export function renderPage(title: string, body: string, extraStyle = ""): string {
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex">',
    `<meta name="theme-color" content="${THEME_COLOR}">`,
    `<title>${escapeHtml(title)}</title>`,
    `<style>${STYLE}${extraStyle}</style></head><body><main>`,
    body,
    "</main></body></html>",
  ].join("\n");
}

type Card = { readonly label: string; readonly value: string; readonly note: string };

const card = ({ label, value, note }: Card): string =>
  `<div class="card"><p class="label">${escapeHtml(label)}</p>` +
  `<p class="value">${escapeHtml(value)}</p><p class="note">${escapeHtml(note)}</p></div>`;

const notice = (tone: "wait" | "fail", mark: string, text: string): string =>
  `<div class="notice notice-${tone}" role="status"><span class="mark" aria-hidden="true">` +
  `${escapeHtml(mark)}</span><p>${escapeHtml(text)}</p></div>`;

function nodeStatus(view: DashboardView): { readonly line: string; readonly notice: string } {
  const { status, readAtMs, errorCode } = view.node;
  const showing =
    readAtMs === undefined ? "No numbers from the node yet." : `Showing ${formatTime(readAtMs)}.`;
  if (status === "fresh" && readAtMs !== undefined) {
    return { line: `Updated ${formatTime(readAtMs)}.`, notice: "" };
  }
  if (status === "failed") {
    const text = `Can't read the node: ${errorCode ?? "unknown error"}. Check FIBER_RPC_URL and the node. ${showing}`;
    return { line: showing, notice: notice("fail", "×", text) };
  }
  const text = `We can't confirm the latest numbers yet. ${showing}`;
  return { line: showing, notice: notice("wait", "?", text) };
}

function floatNotice(view: DashboardView): string {
  if (view.isFloatLow !== true || view.channels === undefined) return "";
  return notice(
    "wait",
    "!",
    `Float is low: ${formatCkb(view.channels.floatShannons)} left on channels to the service ` +
      `(alert at ${formatCkb(view.lowFloatThresholdShannons)}). Open another channel to the service.`,
  );
}

function channelCards(view: DashboardView): string {
  const { channels } = view;
  if (channels === undefined) {
    return `<p class="status">${escapeHtml("Channel numbers appear after the first read of the node.")}</p>`;
  }
  const stale =
    channels.staleChannelsCount === 0
      ? ""
      : `, ${String(channels.staleChannelsCount)} stale (outdated after a restore)`;
  return [
    card({
      label: "Float",
      value: formatCkb(channels.floatShannons),
      note: `On ${String(channels.serviceChannelsReadyCount)} ready channels to the service, as the node reports it`,
    }),
    card({
      label: "Takings locked in user channels",
      value: formatCkb(channels.takingsLockedShannons),
      note: "Yours once each channel closes",
    }),
    card({
      label: "Open user channels",
      value: String(channels.userChannelsOpenCount),
      note:
        `${String(channels.userChannelsPendingCount)} opening, ` +
        `${String(channels.userChannelsClosingCount)} closing${stale}`,
    }),
  ].join("");
}

function feeCards(view: DashboardView): string {
  const { fees } = view;
  const since =
    fees.sinceMs === undefined
      ? "Estimated; counting starts at the first read of the node"
      : `Estimated, since ${formatDate(fees.sinceMs)}`;
  return [
    card({ label: "Today", value: formatCkb(fees.todayShannons), note: since }),
    card({
      label: "This week",
      value: formatCkb(fees.weekShannons),
      note: "Since Monday 00:00 UTC",
    }),
    card({ label: "Total", value: formatCkb(fees.totalShannons), note: since }),
  ].join("");
}

function voucherCards(view: DashboardView): string {
  const { vouchers } = view;
  return [
    card({
      label: "Vouchers issued",
      value: String(vouchers.issuedCount),
      note: `${formatUsdCents(vouchers.issuedValueUsdCents)} in all`,
    }),
    card({
      label: "Vouchers redeemed",
      value: String(vouchers.redeemedCount),
      note:
        `${formatUsdCents(vouchers.redeemedValueUsdCents)}, ${formatCkb(vouchers.redeemedAmountShannons)} sent` +
        (view.isRateSimulated ? " at a simulated rate" : ""),
    }),
    card({
      label: "Not yet redeemed",
      value: String(vouchers.unredeemedCount),
      note:
        `${formatUsdCents(vouchers.unredeemedValueUsdCents)}; ` +
        `${String(vouchers.inProgressCount)} being redeemed now`,
    }),
  ].join("");
}

export const MINT_COUNT_DEFAULT = 10;
export const MINT_VALUE_USD_DEFAULT = "2.00";

// Relative, so the form also works where a proxy serves the kit under a prefix (/reseller).
// The batch id makes a resubmitted form (a reload, a double click) answer "already made"
// instead of making a second batch.
function mintForm(batchId: string): string {
  return [
    '<section aria-labelledby="mint"><h2 id="mint">Make vouchers</h2>',
    '<form class="mint" method="post" action="dashboard/vouchers">',
    `<input type="hidden" name="batch" value="${escapeHtml(batchId)}">`,
    '<label class="field">How many<input name="count" type="number" inputmode="numeric" ' +
      `min="1" max="100" value="${String(MINT_COUNT_DEFAULT)}" required></label>`,
    '<label class="field">Value of each, US$<input name="valueUsd" inputmode="decimal" ' +
      `pattern="\\d{1,3}(\\.\\d{1,2})?" value="${MINT_VALUE_USD_DEFAULT}" required></label>`,
    '<button type="submit">Make vouchers</button>',
    "</form>",
    '<p class="note mint-note">The next page shows each code once, with a QR code to scan. ' +
      "Print it or save it as a PDF there: the codes are not kept.</p>",
    "</section>",
  ].join("");
}

/** Every value is escaped. */
export function renderDashboardPage(
  view: DashboardView,
  mint?: { readonly batchId: string },
): string {
  const status = nodeStatus(view);
  return renderPage(
    "Reseller dashboard",
    [
      "<h1>Reseller dashboard</h1>",
      `<p class="status">${escapeHtml(status.line)} Testnet.</p>`,
      status.notice,
      floatNotice(view),
      mint === undefined ? "" : mintForm(mint.batchId),
      `<section aria-labelledby="channels"><h2 id="channels">Channels</h2><div class="cards">${channelCards(view)}</div></section>`,
      `<section aria-labelledby="fees"><h2 id="fees">Routing fees earned (estimated)</h2><div class="cards">${feeCards(view)}</div></section>`,
      `<section aria-labelledby="vouchers"><h2 id="vouchers">Vouchers</h2><div class="cards">${voucherCards(view)}</div></section>`,
    ].join("\n"),
  );
}
