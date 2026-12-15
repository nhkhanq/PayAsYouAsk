import { renderSVG } from "uqr";
import { escapeHtml, formatUsdCents, renderPage, topBar } from "#src/dashboard-page.ts";
import type { IssuedVoucher } from "#src/issue-vouchers.ts";

// The app reads the code from the fragment, which a browser never sends in a request.
export function redeemLink(appOrigin: string, code: string): string {
  return `${appOrigin}/#/redeem/${code}`;
}

const SHEET_STYLE = `
.sheet { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); margin-top: var(--space-6); }
.voucher {
  display: grid; justify-items: center; gap: var(--space-2); padding: var(--space-4); text-align: center;
  background: white; border: var(--border-width) dashed var(--ink-500); border-radius: var(--radius-control);
  break-inside: avoid;
}
.voucher-brand { font-size: var(--text-xs); font-weight: var(--weight-bold); letter-spacing: 0.08em; text-transform: uppercase; color: var(--aqua-700); }
.amount { font-size: var(--text-3xl); font-weight: var(--weight-bold); line-height: var(--leading-snug); font-variant-numeric: tabular-nums; }
.qr { width: 132px; height: 132px; }
.qr svg { width: 100%; height: 100%; display: block; }
.code { font: var(--weight-bold) var(--text-sm) / var(--leading-snug) ui-monospace, monospace; letter-spacing: 0.04em; overflow-wrap: anywhere; }
.how { color: var(--ink-500); font-size: var(--text-xs); }
.actions { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: center; margin-top: var(--space-4); }
.voucher .chip { margin-top: var(--space-1); }
.voucher-used { opacity: 0.55; }
@media print {
  body { padding: 0; background: var(--white); }
  main { padding: 0; }
  .voucher .chip { display: none; }
  .screen-only { display: none; }
  .sheet { grid-template-columns: repeat(3, 1fr); margin-top: 0; }
  @page { margin: 10mm; }
}
`;

/** Where a voucher stands, read from the voucher file each time the sheet opens. */
export type SheetState = "unused" | "used" | "busy";

const STATE_LABELS: Readonly<Record<SheetState, string>> = {
  unused: "Unused",
  used: "Used",
  busy: "Being redeemed",
};

function voucherCard(
  voucher: IssuedVoucher,
  appOrigin: string | undefined,
  state: SheetState | undefined,
): string {
  const code = escapeHtml(voucher.code);
  const qr =
    appOrigin === undefined
      ? ""
      : `<div class="qr" aria-hidden="true">${renderSVG(redeemLink(appOrigin, voucher.code), { ecc: "M", border: 1 })}</div>`;
  const where =
    appOrigin === undefined
      ? "Open the app and choose Redeem a voucher."
      : `Scan, or open ${escapeHtml(new URL(appOrigin).host)} and choose Redeem a voucher.`;
  return [
    `<article class="voucher${state === "used" ? " voucher-used" : ""}">`,
    '<p class="voucher-brand">PayAsYouAsk voucher</p>',
    `<p class="amount">${formatUsdCents(voucher.valueUsdCents)}</p>`,
    qr,
    `<p class="code">${code}</p>`,
    `<p class="how">${where} Works once. Testnet.</p>`,
    state === undefined ? "" : `<span class="chip chip-${state}">${STATE_LABELS[state]}</span>`,
    "</article>",
  ].join("");
}

/**
 * A batch's sheet: each code with its QR and where it stands, a button to print or save it as a
 * PDF, and the way back. The print button is the page's one script, allowed by its nonce.
 */
export function renderVoucherSheet(input: {
  readonly vouchers: readonly IssuedVoucher[];
  readonly appOrigin: string | undefined;
  readonly createdAtMs?: number;
  readonly stateOf?: (voucherId: string) => SheetState | undefined;
  readonly printNonce?: string;
}): string {
  const { vouchers, appOrigin, stateOf, printNonce } = input;
  const first = vouchers[0];
  const each = first === undefined ? "" : ` of ${formatUsdCents(first.valueUsdCents)}`;
  const noun = vouchers.length === 1 ? "voucher" : "vouchers";
  const heading = `${String(vouchers.length)} ${noun}${each}`;
  const made =
    input.createdAtMs === undefined
      ? ""
      : `Made ${new Date(input.createdAtMs).toISOString().slice(0, 16).replace("T", " ")} UTC. `;
  const printButton =
    printNonce === undefined
      ? '<span class="note">Print: Ctrl+P, or ⌘P on a Mac.</span>'
      : '<button type="button" id="print-sheet">Print or save as PDF</button>';
  return renderPage(
    heading,
    [
      '<div class="screen-only">',
      `<h1>${escapeHtml(heading)}</h1>`,
      `<p class="status">${escapeHtml(made)}Each code works once. This sheet stays in the dashboard, sealed with your operator token.</p>`,
      `<div class="actions">${printButton}<a class="button quiet" href="../../dashboard">Back to the dashboard</a></div>`,
      "</div>",
      `<div class="sheet">${vouchers.map((voucher) => voucherCard(voucher, appOrigin, stateOf?.(voucher.voucherId))).join("")}</div>`,
    ].join("\n"),
    SHEET_STYLE,
    {
      beforeMain: topBar("../logout"),
      ...(printNonce === undefined
        ? {}
        : {
            tail: `<script nonce="${escapeHtml(printNonce)}">document.getElementById("print-sheet").addEventListener("click", function () { window.print(); });</script>`,
          }),
    },
  );
}

/** A refusal or a repeat, as a page: the form posts from a browser, which shows HTML. */
export function renderMintNotice(title: string, text: string): string {
  return renderPage(
    title,
    [
      `<h1>${escapeHtml(title)}</h1>`,
      `<p class="status">${escapeHtml(text)}</p>`,
      '<div class="actions"><a class="button" href="../dashboard">Back to the dashboard</a></div>',
    ].join("\n"),
  );
}
