# @payasyouask/web

The PayAsYouAsk user app: React and Vite, installable as a PWA. Users redeem vouchers, pay for each AI use from a one-way
Fiber channel their in-page node opens, see a receipt for every use, back up their keys and withdraw. Today it shows the app shell
(header, navigation, empty screens) and makes and opens gift links; the other screens are built from 4 December.

## Run

From the repository root:

```sh
pnpm install
pnpm dev        # http://localhost:5173
pnpm check      # format, lint, typecheck, test, build
```

Copy `.env.example` to `.env.local` and set `CKB_RPC_URL` to let the page reach a CKB node at `/ckb`, and
`VITE_RESELLER_URL` to the reseller kit the page talks to (for example `https://reseller.example`). The kit must list
the app's origin in its `APP_ORIGIN`.

## Hosting requirements

- Every page is served with `Document-Isolation-Policy: isolate-and-require-corp`, and never with
  `Cross-Origin-Opener-Policy`.

  The in-browser Fiber node needs shared memory, which browsers only give a cross-origin-isolated page.
  `Cross-Origin-Opener-Policy` would also isolate it, but it cuts a wallet popup (JoyID) off from the page, so the
  wallet could no longer return a signature. The dev and preview servers send the header; a production host must
  send it too. Browsers without `Document-Isolation-Policy` support (today, Chromium-based browsers have it) load
  the page without isolation, and the in-browser node cannot start there: the app detects this before it loads
  fiber-js and explains credit mode instead. A host that forgets the header gets the same credit-mode page in every
  browser.

- A CKB RPC reachable from the page: a same-origin proxy at `/ckb`, or an RPC that sends CORS headers.
- Every Fiber node the page connects to is reachable over `wss`.

## Layout

| Path                                | What                                                                                           |
| ----------------------------------- | ---------------------------------------------------------------------------------------------- |
| `src/main.tsx`                      | Entry point                                                                                    |
| `src/app.tsx`                       | Composes the language provider, the shell and the current screen                               |
| `src/routes.ts`                     | The routes: four in the navigation, and `#/gift`                                               |
| `src/screens/gift-screen.tsx`       | Makes a gift link from a voucher; opens one                                                    |
| `src/gift-link.ts`                  | Builds a gift link and reads its code from the fragment                                        |
| `src/pending-voucher.ts`            | Holds an opened gift code in memory until redemption takes it                                  |
| `src/reseller-client.ts`            | Calls the reseller kit (`POST /v1/gifts`)                                                      |
| `src/components/app-shell.tsx`      | Header, navigation, skip link, main landmark, preview notice                                   |
| `src/screens/`                      | One empty screen per route                                                                     |
| `src/i18n/`                         | Message catalogues, `t()` and the language provider                                            |
| `src/components/drop-mark.tsx`      | The PayAsYouAsk mark                                                                           |
| `src/node/node-runtime.ts`          | Checks browser support, loads fiber-js lazily, runs one node per page                          |
| `src/node/browser-support.ts`       | Isolation, shared memory, wasm, workers, IndexedDB and Web Locks                               |
| `src/node/indexed-db-node-store.ts` | The node keys and known channels in IndexedDB, validated on read                               |
| `src/node/single-tab-lock.ts`       | One node per storage prefix across tabs (Web Locks)                                            |
| `src/components/node-status.tsx`    | The node's state in words, or the credit-mode explanation                                      |
| `src/dev/node-smoke.ts`             | Development page `/node-smoke.html` on testnet: the node, channel, backup and withdrawal steps |
| `src/screens/wallet-screen.tsx`     | Key backup, withdraw, send on-chain money, restore, remove this node                           |
| `src/components/backup-prompt.tsx`  | Asks for a key backup once a channel exists and none was saved                                 |
| `src/wallet/key-backup-file.ts`     | The encrypted backup file and its password rules                                               |
| `src/wallet/backup-mark.ts`         | Whether the current keys were backed up                                                        |
| `src/wallet/restore-keys.ts`        | Restores keys only over keys that hold nothing                                                 |
| `src/wallet/withdraw-address.ts`    | Checks a testnet address with CCC                                                              |
| `src/wallet/withdraw.ts`            | Cooperative close to the named address, polled to three outcomes                               |
| `src/wallet/sweep.ts`               | Sends the keys' on-chain money to the named address                                            |
| `src/wallet/clear-data.ts`          | Removes the node's data from the browser, keys last                                            |
| `src/wallet/ckb-client.ts`          | The page's CKB client, through `/ckb`                                                          |
| `src/styles/tokens.css`             | Design tokens: every color, space, radius and size comes from here                             |
| `src/styles/fonts.css`              | Self-hosted Plus Jakarta Sans (licence in `public/fonts/`)                                     |

## The in-page node

The app shell starts one in-page Fiber node per page and shows its state: starting, connecting to the reseller,
ready, or paused while the tab is in the background.

- Before anything loads, the page checks `crossOriginIsolated`, `SharedArrayBuffer`, WebAssembly, Workers,
  IndexedDB and Web Locks. If one is missing (an iPhone, or a host without the isolation header), fiber-js is never
  loaded and the page explains credit mode.
- The first visit creates the node keys and saves them in IndexedDB (database `payasyouask-node-keys`) before the
  node starts; later visits restore the same node and its channels. An unreadable record stops the node and is never
  overwritten, since it may hold the keys of a funded channel. The keys are stored unencrypted in the browser; the
  key backup below is the encrypted copy the user keeps elsewhere.
- The node's own storage prefix is `payasyouask:testnet:<random id>`. A Web Lock on the key store is taken before
  the keys are read, so a second tab waits about five seconds (a reload takes over) and then shows that the app is
  open in another tab; two tabs on a first visit never create two key pairs.
- A payment interrupted by a hidden tab shows as not confirmed, never as failed; when the tab comes back, the same
  payment is polled again, never sent again.
- Reloading does not stop the node first; uncommitted writes of the old page may be lost (fiber-js `stop()` notes).

## Key backup, withdrawal and recovery

The wallet screen (`#/wallet`) has four parts. Once a channel exists and no backup was saved, a banner on every
screen links to it.

- **Key backup.** The node's two keys, encrypted with a password the user types twice (at least 12 characters), are
  saved as `payasyouask-keys-YYYY-MM-DD.backup`: a 125-byte versioned file (scrypt and XChaCha20-Poly1305, from
  `@payasyouask/core`). The password is never stored or sent. Saving it records a backup mark for the current keys.
- **Withdraw.** The user types an address (a JoyID address or an exchange deposit address, testnet `ckt1…`). The app
  closes the channel cooperatively with that address as the close script and shows the closing transaction once the
  channel is `Closed` with the `COOPERATIVE` flag. A forced close is shown as not paid to the address. "We can't
  confirm yet" keeps polling and never asks for a second close; Withdraw and the on-chain send stay disabled while a
  result is being checked. The channels are read at the click, not from the node's start. Money the keys hold on chain, outside the channel, is
  sent to the same address with one transaction, polled until it is committed.
- **Restore.** Opening a backup puts its keys in place only if the browser's own keys hold nothing: no channel, and
  nothing on chain (read through `/ckb`); otherwise it refuses and replaces nothing. The restored node gets a new
  storage prefix, knows no channels and dials no peer. It brings back the node and the money its keys hold on chain.
  **It does not bring back the balance of a channel whose browser data was lost**: that balance is settled under a
  per-channel key kept only in the node's own data. Withdraw before clearing the browser's data.
- **Remove this node.** Refused while any channel is not closed, or closed by force with its on-chain settlement
  still pending (only this node's data can settle the user's share). The channels are read again at the click, the
  node is stopped and the key-store lock is held while the data is deleted. Warns when no backup was saved, and asks
  for a confirmation. Deletes fiber-js's databases under the node's prefix first and the key database last; a delete
  blocked by an open connection is waited for, never counted as done.

`@ckb-ccc/core` 1.23.0 (the version `apps/reseller` pins) is a dependency for this: it checks the withdrawal address,
reads the keys' on-chain balance, and builds, signs and sends the on-chain transfer from the node's CKB key.

## Gift links

A user turns a voucher they have not redeemed into a link for a friend: `#/gift` (linked from the wallet screen) asks
for the voucher code, checks it on the page, and sends it in the body of `POST <VITE_RESELLER_URL>/v1/gifts`. The kit
answers with a new gift code and its expiry, and the page shows `<app origin>/#/gift/<gift code>` with a copy button.

The gift code travels after the `#`, so a browser never puts it in a request or a `Referer`. Opening the link reads
the code from the fragment (at load, and again for every later link opened in the same tab), checks its format on the
page, replaces the address with `#/gift` in place, and keeps the code in memory only (`src/pending-voucher.ts`) for the
redemption screen to take. Replacing the address clears the code from the address bar and from the back and forward
entry. The browser's list of visited pages, and the app the link came through, may still hold the full link. No request
is made with the code until the user redeems it. A broken or mistyped link shows a message and keeps nothing. The page
checks only the format: whether the gift has expired or was already redeemed is known only when the reseller is asked
at redemption.

Without `VITE_RESELLER_URL` the giver's form says the app is not connected to a reseller and sends nothing.

The link works once and expires after the period the kit sets. Until it is redeemed it is a bearer secret, like a
voucher code. Redeeming from the opened link is not built yet: today the gift waits in memory and a reload drops it
(the link still holds it).

## Translating

Every user-facing string lives in a catalogue under `src/i18n/messages/`; `en.ts` is the reference and its keys define
`MessageKey`. To add a language, add a file typed `Messages` (a missing key fails `pnpm typecheck`), register it in
`CATALOGUES` in `src/i18n/messages.ts`, and give it a `language.name` in its own language. The language switch in the
header appears once a second catalogue exists. Messages take `{name}` parameters; there are no plural rules yet.

A lint rule (`no-restricted-syntax`, in `eslint.config.js`) rejects, in components, text between tags, string and
template literals in any attribute that can carry text (including custom props such as `label="x"`), and strings
reached through a conditional, `&&`, `??`, `+`, an array or an object inside a JSX expression. Attributes with no visible
text are exempt (`className`, `key`, `id`, `role`, `type`, `name`, `href`, `htmlFor`, `data-*`, most `aria-*`, props ending
in `Key`). The product name goes through `BRAND_NAME`.

The rule is syntactic and has limits: it does not see strings built outside JSX (a constant, a helper function or a
`.map` callback that returns text), nor strings in other files such as `.ts` modules. Review those by hand.

## Accessibility checks

`pnpm test` runs axe on every screen and fails on a serious or critical issue. jsdom cannot compute colour contrast,
so `src/styles/contrast.test.ts` checks the token pairs the shell uses against WCAG AA (4.5:1 text, 3:1 focus ring and
control borders) in the light and dark themes.

Two development dependencies exist for this and nothing else:

- `axe-core` 4.14.1: the accessibility engine.
- `jsdom` 29.1.1: a DOM for the axe test. Version 29 is the newest that runs on Node 22.13 and later as well as
  Node 24; versions 30 and above need Node 22.22 or later.

Code imports its own sources through `#src/...` (a Node subpath import declared in `package.json`), never `../`.
