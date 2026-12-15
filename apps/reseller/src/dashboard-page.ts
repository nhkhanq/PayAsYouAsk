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

// The app's dark palette, brand gradient, type and spacing, declared once; the rules below use
// only these. The fonts are the app's own files, served from the same origin; a kit hosted on its
// own falls back to the system fonts.
const STYLE = `
:root {
  color-scheme: dark;
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px; --space-5: 24px;
  --space-6: 32px; --space-7: 48px; --space-8: 64px;
  --text-xs: 12px; --text-sm: 14px; --text-base: 16px; --text-lg: 18px; --text-xl: 22px;
  --text-2xl: 24px; --text-3xl: 30px; --text-4xl: 40px;
  --weight-normal: 400; --weight-medium: 550; --weight-bold: 700; --weight-display: 800;
  --leading-snug: 1.25; --leading-normal: 1.55;
  --font-sans: "Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --font-display: "Fraunces", Georgia, "Times New Roman", serif;
  --font-mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  --surface: #111110; --surface-raised: #1a1a18; --surface-sunken: #0b0b0a; --surface-overlay: #1f1f1d;
  --surface-glass: hsl(60 3% 7% / 0.82);
  --text: #f4f3ee; --text-muted: #c4c1b8; --text-subtle: #9a978e;
  --border: #262522; --border-strong: #34332f; --border-control: #77746b;
  --action-text: #121212; --link: #5fe0d3; --focus-ring: #5fe0d3;
  --brand-tint: #10302d; --brand-tint-text: #7debe0;
  --gradient-brand: linear-gradient(135deg, #c9f2ea 0%, #6fe3d6 55%, #14c4b8 100%);
  --gradient-wordmark: linear-gradient(135deg, #9af0e6, #5fe0d3);
  --state-paid: #6fe3a8; --state-paid-bg: #0f2a1e;
  --state-unknown: #ffd36b; --state-unknown-bg: #2e2510;
  --state-fail: #ff8a9c; --state-fail-bg: #33141b;
  --aurora-1: hsl(174 81% 42% / 0.08); --aurora-2: hsl(74 90% 58% / 0.04);
  --shadow-card: inset 0 1px 0 hsl(0 0% 100% / 0.03), 0 12px 30px hsl(0 0% 0% / 0.45);
  --glow-brand: 0 10px 22px hsl(0 0% 0% / 0.4);
  --logo-a: #55f1cd; --logo-b: #42c9fa; --logo-c: #668aff;
  --logo-ground-a: #1b3550; --logo-ground-b: #080a0f; --logo-ink: #080a0f; --logo-glint: #ffffff;
  --logo-spark: #c5f750;
  --paper: #ffffff; --paper-ink: #111110; --paper-muted: #5c5a54; --paper-rule: #b9b6ad;
  --paper-brand: #0b7c75;
  --radius-control: 14px; --radius-card: 24px; --radius-pill: 999px; --border-width: 1px;
  --icon-sm: 16px; --icon: 20px; --logo: 34px; --logo-lg: 48px; --tile: 40px;
  --control-height: 44px; --page-max: 1120px; --card-min: 240px; --field-width: 11em;
  --login-width: 420px; --bar-height: 64px; --sheet-card-min: 210px; --qr: 132px;
}
@font-face {
  font-family: "Plus Jakarta Sans"; font-style: normal; font-display: swap; font-weight: 200 800;
  src: url("/fonts/plus-jakarta-sans/plus-jakarta-sans-latin-wght-normal.woff2") format("woff2-variations");
}
@font-face {
  font-family: "Fraunces"; font-style: normal; font-display: swap; font-weight: 100 900;
  src: url("/fonts/fraunces/fraunces-latin-opsz-wght-normal.woff2") format("woff2-variations");
}
* { box-sizing: border-box; }
body {
  margin: 0; min-height: 100vh; background: var(--surface); color: var(--text);
  font: var(--weight-normal) var(--text-base) / var(--leading-normal) var(--font-sans);
  -webkit-font-smoothing: antialiased;
}
body::before {
  content: ""; position: fixed; inset: 0; z-index: -1; pointer-events: none;
  background:
    radial-gradient(55% 45% at 30% -8%, var(--aurora-1), transparent 70%),
    radial-gradient(45% 40% at 95% 0%, var(--aurora-2), transparent 70%),
    radial-gradient(60% 40% at 60% 110%, var(--aurora-2), transparent 70%);
}
a { color: var(--link); }
:focus-visible { outline: var(--border-width) solid var(--focus-ring); outline-offset: var(--space-1); }
.icon { flex: none; width: var(--icon); height: var(--icon); }
.icon-sm { width: var(--icon-sm); height: var(--icon-sm); }
.logo { flex: none; width: var(--logo); height: var(--logo); }
.logo-lg { width: var(--logo-lg); height: var(--logo-lg); }
.logo-ink { fill: var(--logo-ink); }
.logo-glint { fill: var(--logo-glint); }
.logo-spark { fill: var(--logo-spark); stroke: var(--logo-ink); }
.bar {
  position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between;
  gap: var(--space-4); min-height: var(--bar-height); padding: var(--space-2) var(--space-5);
  background: var(--surface-glass); border-bottom: var(--border-width) solid var(--border);
  backdrop-filter: blur(var(--space-3));
}
.brand { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
.wordmark { font-size: var(--text-lg); font-weight: var(--weight-display); letter-spacing: -0.035em; white-space: nowrap; }
.accent { background: var(--gradient-wordmark); -webkit-background-clip: text; background-clip: text; color: transparent; }
.role { color: var(--text-subtle); font-size: var(--text-sm); font-weight: var(--weight-medium); }
.pill {
  padding: var(--space-1) var(--space-3); border-radius: var(--radius-pill); background: var(--state-unknown-bg);
  color: var(--state-unknown); font-size: var(--text-xs); font-weight: var(--weight-bold);
}
main { max-width: var(--page-max); margin: 0 auto; padding: var(--space-7) var(--space-5) var(--space-8); }
h1, h2 { margin: 0; text-wrap: balance; }
h1 {
  font-family: var(--font-display); font-size: var(--text-4xl); font-weight: 600; letter-spacing: -0.01em;
  line-height: var(--leading-snug); font-variation-settings: "opsz" 72;
}
h2 { font-size: var(--text-lg); font-weight: var(--weight-bold); letter-spacing: -0.01em; }
section { margin-top: var(--space-7); }
.section-head { display: flex; align-items: center; gap: var(--space-3); margin-bottom: var(--space-4); }
.section-head .icon { color: var(--brand-tint-text); }
p { margin: 0; }
.status { margin-top: var(--space-2); color: var(--text-muted); font-size: var(--text-sm); }
.notice {
  display: flex; align-items: flex-start; gap: var(--space-3); margin-top: var(--space-5); padding: var(--space-4);
  border: var(--border-width) solid; border-radius: var(--radius-control); font-size: var(--text-sm);
}
.notice-wait { background: var(--state-unknown-bg); border-color: var(--state-unknown); color: var(--state-unknown); }
.notice-fail { background: var(--state-fail-bg); border-color: var(--state-fail); color: var(--state-fail); }
.cards { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fit, minmax(var(--card-min), 1fr)); }
.card, .panel {
  padding: var(--space-5); background: var(--surface-raised); border: var(--border-width) solid var(--border);
  border-radius: var(--radius-card); box-shadow: var(--shadow-card);
}
.card-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
.tile {
  display: inline-grid; place-items: center; width: var(--tile); height: var(--tile); flex: none;
  border-radius: var(--radius-control); background: var(--brand-tint); color: var(--brand-tint-text);
}
.label { color: var(--text-muted); font-size: var(--text-sm); font-weight: var(--weight-medium); }
.value {
  margin: var(--space-3) 0 var(--space-1); font-size: var(--text-3xl); font-weight: var(--weight-display);
  letter-spacing: -0.02em; line-height: var(--leading-snug); font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.note { color: var(--text-subtle); font-size: var(--text-xs); }
.mint { display: flex; flex-wrap: wrap; gap: var(--space-4); align-items: end; }
.field { display: grid; gap: var(--space-2); font-size: var(--text-sm); color: var(--text-muted); font-weight: var(--weight-medium); }
.field input {
  width: var(--field-width); min-height: var(--control-height); padding: var(--space-2) var(--space-4);
  font: inherit; font-size: var(--text-base); color: var(--text); background: var(--surface-sunken);
  border: var(--border-width) solid var(--border-strong); border-radius: var(--radius-control);
}
.field input:hover { border-color: var(--border-control); }
.field input:focus { outline: none; border-color: var(--focus-ring); box-shadow: 0 0 0 var(--space-1) var(--brand-tint); }
button, .button {
  display: inline-flex; align-items: center; justify-content: center; gap: var(--space-2);
  min-height: var(--control-height); padding: 0 var(--space-5); font: inherit; font-weight: var(--weight-bold);
  color: var(--action-text); background: var(--gradient-brand); background-size: 140% 100%;
  border: 0; border-radius: var(--radius-pill); box-shadow: var(--glow-brand);
  cursor: pointer; text-decoration: none; white-space: nowrap;
  transition: background-position 0.2s ease, transform 0.12s ease;
}
button:hover, .button:hover { background-position: 100% 0; }
button:active, .button:active { transform: translateY(var(--border-width)); }
.quiet {
  color: var(--text); background: transparent; border: var(--border-width) solid var(--border-strong);
  box-shadow: none;
}
.quiet:hover { background: var(--surface-overlay); border-color: var(--border-control); }
.small { min-height: auto; padding: var(--space-2) var(--space-4); font-size: var(--text-sm); }
.mint-note { margin-top: var(--space-4); }
.table-wrap { overflow-x: auto; padding: 0; }
table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
th, td { padding: var(--space-4) var(--space-5); text-align: left; border-bottom: var(--border-width) solid var(--border); }
tbody tr:last-child td { border-bottom: 0; }
tbody tr:hover { background: var(--surface-overlay); }
th { color: var(--text-subtle); font-size: var(--text-xs); font-weight: var(--weight-bold); letter-spacing: 0.04em; text-transform: uppercase; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
.chips { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.chip {
  display: inline-block; padding: var(--space-1) var(--space-3); border-radius: var(--radius-pill);
  font-size: var(--text-xs); font-weight: var(--weight-bold); white-space: nowrap;
}
.chip-unused { background: var(--brand-tint); color: var(--brand-tint-text); }
.chip-used { background: var(--state-paid-bg); color: var(--state-paid); }
.chip-busy { background: var(--state-unknown-bg); color: var(--state-unknown); }
.empty {
  display: flex; align-items: center; gap: var(--space-3); color: var(--text-muted); font-size: var(--text-sm);
}
.login { display: grid; place-items: center; min-height: 100vh; padding: var(--space-5); }
.login .panel { width: 100%; max-width: var(--login-width); display: grid; gap: var(--space-5); padding: var(--space-6); }
.login h1 { font-size: var(--text-3xl); }
.login .field input { width: 100%; }
.login button { width: 100%; }
@media (max-width: 40em) {
  .bar { padding: var(--space-2) var(--space-4); }
  .role { display: none; }
  main { padding: var(--space-6) var(--space-4) var(--space-7); }
  h1 { font-size: var(--text-3xl); }
  .mint .field, .mint .field input, .mint button { width: 100%; }
  .login .panel { padding: var(--space-5); }
}
`;

// The page background, --surface; a meta tag cannot read a custom property.
const THEME_COLOR = "#111110";

// Lucide icons (ISC licence), the same paths the app draws, as one path each.
const ICON_PATHS = {
  ticket:
    "M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2ZM13 5v2M13 17v2M13 11v2",
  wallet:
    "M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4",
  bolt: "M15.914 4a1.5 1.5 0 00-2.474-1.561l-9 9A1.5 1.5 0 005.5 14h4.002a.5.5 0 01.471.666L8.086 20a1.5 1.5 0 002.475 1.56l9-9A1.5 1.5 0 0018.5 10h-3.997a.5.5 0 01-.472-.667z",
  receipt:
    "M12 17V7M16 8h-6a2 2 0 0 0 0 4h4a2 2 0 0 1 0 4H8M4 3a1 1 0 0 1 1-1 1.3 1.3 0 0 1 .7.2l.933.6a1.3 1.3 0 0 0 1.4 0l.934-.6a1.3 1.3 0 0 1 1.4 0l.933.6a1.3 1.3 0 0 0 1.4 0l.933-.6a1.3 1.3 0 0 1 1.4 0l.934.6a1.3 1.3 0 0 0 1.4 0l.933-.6A1.3 1.3 0 0 1 19 2a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1 1.3 1.3 0 0 1-.7-.2l-.933-.6a1.3 1.3 0 0 0-1.4 0l-.934.6a1.3 1.3 0 0 1-1.4 0l-.933-.6a1.3 1.3 0 0 0-1.4 0l-.933.6a1.3 1.3 0 0 1-1.4 0l-.934-.6a1.3 1.3 0 0 0-1.4 0l-.933.6a1.3 1.3 0 0 1-.7.2 1 1 0 0 1-1-1z",
  plus: "M5 12h14M12 5v14",
  file: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2zM14 2v5a1 1 0 0 0 1 1h5M10 9H8M16 13H8M16 17H8",
  folder:
    "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
  check: "M20 6 9 17l-5-5",
  restore: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2",
  back: "M19 12H5M12 19l-7-7 7-7",
  key: "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4zM16 7.5a0.5 0.5 0 1 0 1 0a0.5 0.5 0 1 0 -1 0",
  lock: "M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-7a2 2 0 0 1 2 -2ZM7 11V7a5 5 0 0 1 10 0v4",
  info: "M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M12 16v-4M12 8h.01",
  alert:
    "M21.73 18l-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01",
  login: "M10 17l5-5-5-5M15 12H3M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4",
  logout: "M16 17l5-5-5-5M21 12H9M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4",
  printer:
    "M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6M7 14h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z",
} as const;

export type IconName = keyof typeof ICON_PATHS;

/** An inline Lucide icon, hidden from screen readers: the text next to it carries the meaning. */
export function icon(name: IconName, isSmall = false): string {
  return (
    `<svg class="icon${isSmall ? " icon-sm" : ""}" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
    `stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
    `<path d="${ICON_PATHS[name]}"/></svg>`
  );
}

/** The app's mark: the speech bubble with its eyes and spark. Once per page, for its gradient ids. */
function logo(isLarge = false): string {
  return [
    `<svg class="logo${isLarge ? " logo-lg" : ""}" viewBox="0 0 64 64" aria-hidden="true"><defs>`,
    '<linearGradient id="logo-bubble" x1="8" y1="10" x2="56" y2="58" gradientUnits="userSpaceOnUse">',
    '<stop offset="0" style="stop-color: var(--logo-a)"/><stop offset=".5" style="stop-color: var(--logo-b)"/>',
    '<stop offset="1" style="stop-color: var(--logo-c)"/></linearGradient>',
    '<radialGradient id="logo-ground" cx=".5" cy=".42" r=".6">',
    '<stop offset="0" style="stop-color: var(--logo-ground-a)"/><stop offset="1" style="stop-color: var(--logo-ground-b)"/>',
    "</radialGradient></defs>",
    '<rect width="64" height="64" rx="16" fill="url(#logo-ground)"/>',
    '<g transform="translate(6.3 8.6) scale(.78)">',
    '<path fill="url(#logo-bubble)" d="M30 10C16.2 10 5 19.6 5 32c0 6.3 2.9 12 7.6 16.1L10.4 58l10.5-4.7c2.8.9 5.9 1.4 9.1 1.4 13.8 0 25-9.6 25-22S43.8 10 30 10Z"/>',
    '<rect class="logo-ink" x="19" y="24" width="6.6" height="13" rx="3.3"/>',
    '<rect class="logo-ink" x="33" y="24" width="6.6" height="13" rx="3.3"/>',
    '<circle class="logo-glint" cx="23.6" cy="27.4" r="1.6"/><circle class="logo-glint" cx="37.6" cy="27.4" r="1.6"/>',
    '<path class="logo-spark" stroke-width="3" stroke-linejoin="round" d="M51 2c1.2 6 4 8.8 10 10-6 1.2-8.8 4-10 10-1.2-6-4-8.8-10-10 6-1.2 8.8-4 10-10Z"/>',
    "</g></svg>",
  ].join("");
}

/** The app's mark and name, as the reseller's dashboard shows them. */
function brand(isLarge = false): string {
  return (
    `<div class="brand">${logo(isLarge)}` +
    '<span class="wordmark" translate="no">PayAsYou<span class="accent">Ask</span></span>' +
    '<span class="role">Reseller</span><span class="pill">Testnet</span></div>'
  );
}

/** The bar over every signed-in page: the kit's name, the network, and a way to sign out. */
export function topBar(logoutAction: string): string {
  return [
    '<header class="bar screen-only">',
    brand(),
    `<form method="post" action="${escapeHtml(logoutAction)}"><button class="quiet small" type="submit">${icon("logout", true)}Sign out</button></form>`,
    "</header>",
  ].join("");
}

/**
 * A complete page that loads only the app's fonts from its own origin; the caller escapes `body`. `beforeMain` goes above the
 * page's content, `tail` after it (a sheet's print script, with its nonce).
 */
export function renderPage(
  title: string,
  body: string,
  extraStyle = "",
  parts: { readonly beforeMain?: string; readonly tail?: string; readonly isBare?: boolean } = {},
): string {
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex">',
    `<meta name="theme-color" content="${THEME_COLOR}">`,
    `<title>${escapeHtml(title)}</title>`,
    `<style>${STYLE}${extraStyle}</style></head><body>`,
    parts.beforeMain ?? "",
    parts.isBare === true ? body : `<main>${body}</main>`,
    parts.tail ?? "",
    "</body></html>",
  ].join("\n");
}

type Card = {
  readonly label: string;
  readonly value: string;
  readonly note: string;
  readonly icon: IconName;
};

const card = ({ label, value, note, icon: iconName }: Card): string =>
  `<div class="card"><div class="card-head"><p class="label">${escapeHtml(label)}</p>` +
  `<span class="tile">${icon(iconName)}</span></div>` +
  `<p class="value">${escapeHtml(value)}</p><p class="note">${escapeHtml(note)}</p></div>`;

const notice = (tone: "wait" | "fail", text: string, role = "status"): string =>
  `<div class="notice notice-${tone}" role="${role}">${icon(tone === "fail" ? "alert" : "info")}` +
  `<p>${escapeHtml(text)}</p></div>`;

/** A section with its heading and the icon the app uses for the same thing. */
const section = (id: string, iconName: IconName, title: string, body: string): string =>
  `<section aria-labelledby="${id}"><div class="section-head">${icon(iconName)}` +
  `<h2 id="${id}">${escapeHtml(title)}</h2></div>${body}</section>`;

function nodeStatus(view: DashboardView): { readonly line: string; readonly notice: string } {
  const { status, readAtMs, errorCode } = view.node;
  const showing =
    readAtMs === undefined ? "No numbers from the node yet." : `Showing ${formatTime(readAtMs)}.`;
  if (status === "fresh" && readAtMs !== undefined) {
    return { line: `Updated ${formatTime(readAtMs)}.`, notice: "" };
  }
  if (status === "failed") {
    const text = `Can't read the node: ${errorCode ?? "unknown error"}. Check FIBER_RPC_URL and the node. ${showing}`;
    return { line: showing, notice: notice("fail", text) };
  }
  const text = `We can't confirm the latest numbers yet. ${showing}`;
  return { line: showing, notice: notice("wait", text) };
}

function floatNotice(view: DashboardView): string {
  if (view.isFloatLow !== true || view.channels === undefined) return "";
  return notice(
    "wait",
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
      icon: "bolt",
      value: formatCkb(channels.floatShannons),
      note: `On ${String(channels.serviceChannelsReadyCount)} ready channels to the service, as the node reports it`,
    }),
    card({
      label: "Takings locked in user channels",
      icon: "lock",
      value: formatCkb(channels.takingsLockedShannons),
      note: "Yours once each channel closes",
    }),
    card({
      label: "Open user channels",
      icon: "wallet",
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
    card({ label: "Today", value: formatCkb(fees.todayShannons), note: since, icon: "receipt" }),
    card({
      label: "This week",
      icon: "receipt",
      value: formatCkb(fees.weekShannons),
      note: "Since Monday 00:00 UTC",
    }),
    card({ label: "Total", value: formatCkb(fees.totalShannons), note: since, icon: "receipt" }),
  ].join("");
}

function voucherCards(view: DashboardView): string {
  const { vouchers } = view;
  return [
    card({
      label: "Vouchers issued",
      icon: "ticket",
      value: String(vouchers.issuedCount),
      note: `${formatUsdCents(vouchers.issuedValueUsdCents)} in all`,
    }),
    card({
      label: "Vouchers redeemed",
      icon: "check",
      value: String(vouchers.redeemedCount),
      note:
        `${formatUsdCents(vouchers.redeemedValueUsdCents)}, ${formatCkb(vouchers.redeemedAmountShannons)} sent` +
        (view.isRateSimulated ? " at a simulated rate" : ""),
    }),
    card({
      label: "Not yet redeemed",
      icon: "restore",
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
    `<section aria-labelledby="mint"><div class="section-head">${icon("plus")}<h2 id="mint">Make vouchers</h2></div>`,
    '<div class="panel"><form class="mint" method="post" action="dashboard/vouchers">',
    `<input type="hidden" name="batch" value="${escapeHtml(batchId)}">`,
    '<label class="field">How many<input name="count" type="number" inputmode="numeric" ' +
      `min="1" max="100" value="${String(MINT_COUNT_DEFAULT)}" required></label>`,
    '<label class="field">Value of each, US$<input name="valueUsd" inputmode="decimal" ' +
      `pattern="\\d{1,3}(\\.\\d{1,2})?" value="${MINT_VALUE_USD_DEFAULT}" required></label>`,
    `<button type="submit">${icon("ticket")}Make vouchers</button>`,
    "</form>",
    '<p class="note mint-note">The next page shows each code with a QR code to scan. Print it or ' +
      "save it as a PDF; the batch stays below, sealed with your operator token, to open again.</p>",
    "</div></section>",
  ].join("");
}

/** One batch made from the dashboard, with how many of its vouchers are used. */
export type BatchRow = {
  readonly id: string;
  readonly createdAtMs: number;
  readonly count: number;
  readonly valueUsdCents: bigint;
  readonly unused: number;
  readonly used: number;
  readonly inProgress: number;
};

function batchTable(batches: readonly BatchRow[]): string {
  if (batches.length === 0) {
    return `<div class="panel"><p class="empty">${icon("folder")}Batches you make here are listed with their sheets, to open, print or save as a PDF again.</p></div>`;
  }
  const rows = batches.map((batch) =>
    [
      "<tr>",
      `<td>${escapeHtml(formatTime(batch.createdAtMs))}</td>`,
      `<td class="num">${String(batch.count)} × ${escapeHtml(formatUsdCents(batch.valueUsdCents))}</td>`,
      `<td class="num">${escapeHtml(formatUsdCents(batch.valueUsdCents * BigInt(batch.count)))}</td>`,
      `<td><div class="chips"><span class="chip chip-unused">${String(batch.unused)} unused</span>`,
      `<span class="chip chip-used">${String(batch.used)} used</span>`,
      batch.inProgress === 0
        ? ""
        : `<span class="chip chip-busy">${String(batch.inProgress)} redeeming</span>`,
      "</div></td>",
      `<td class="num"><a class="button quiet small" href="dashboard/batches/${escapeHtml(batch.id)}">${icon("file", true)}Open sheet</a></td>`,
      "</tr>",
    ].join(""),
  );
  return [
    '<div class="panel table-wrap"><table>',
    '<thead><tr><th>Made</th><th class="num">Vouchers</th><th class="num">Total</th><th>State</th><th class="num"><span class="note">Sheet</span></th></tr></thead>',
    `<tbody>${rows.join("")}</tbody></table></div>`,
  ].join("");
}

/** Every value is escaped. */
export function renderDashboardPage(
  view: DashboardView,
  mint?: { readonly batchId: string },
  batches?: readonly BatchRow[],
): string {
  const status = nodeStatus(view);
  return renderPage(
    "Reseller dashboard",
    [
      "<h1>Dashboard</h1>",
      `<p class="status">${escapeHtml(status.line)} Testnet.</p>`,
      status.notice,
      floatNotice(view),
      section("vouchers", "ticket", "Vouchers", `<div class="cards">${voucherCards(view)}</div>`),
      mint === undefined ? "" : mintForm(mint.batchId),
      batches === undefined
        ? ""
        : section("batches", "folder", "Voucher batches", batchTable(batches)),
      section("channels", "bolt", "Channels", `<div class="cards">${channelCards(view)}</div>`),
      section(
        "fees",
        "receipt",
        "Routing fees earned (estimated)",
        `<div class="cards">${feeCards(view)}</div>`,
      ),
    ].join("\n"),
    "",
    { beforeMain: topBar("dashboard/logout") },
  );
}

/** The sign-in page: one field for the operator token, posted to the kit itself. */
export function renderLoginPage(error?: string): string {
  return renderPage(
    "Sign in · Reseller dashboard",
    [
      '<div class="login"><form class="panel" method="post" action="dashboard/login">',
      brand(true),
      "<h1>Sign in</h1>",
      '<p class="status">Use the operator token from this kit\'s settings (OPERATOR_TOKEN).</p>',
      error === undefined ? "" : notice("fail", error, "alert"),
      `<label class="field">Operator token<input name="token" type="password" autocomplete="current-password" required autofocus></label>`,
      `<button type="submit">${icon("login", true)}Sign in</button>`,
      '<p class="note">You stay signed in on this browser for 12 hours, or until you sign out.</p>',
      "</form></div>",
    ].join("\n"),
    "",
    { isBare: true },
  );
}
