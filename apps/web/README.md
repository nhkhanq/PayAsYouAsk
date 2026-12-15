# @payasyouask/web

The PayAsYouAsk user app: React and Vite, installable as a PWA. Users redeem vouchers, pay for each AI use from a one-way
Fiber channel their in-page node opens, see a receipt for every use, back up their keys and withdraw. Today it shows the app shell
(header, navigation, empty screens), makes and opens gift links, and redeems a voucher into the user's own channel.

## Run

From the repository root:

```sh
pnpm install
pnpm dev        # http://localhost:5173
pnpm check      # format, lint, typecheck, test, build
```

Copy `.env.example` to `.env.local` and set `CKB_RPC_URL` to let the page reach a CKB node at `/ckb`, and
`VITE_RESELLER_URL` to the reseller kit the page talks to (for example `https://reseller.example`). The kit must list
the app's origin in its `APP_ORIGIN`. `VITE_RESELLER_NODE_PUBKEY` and `VITE_RESELLER_NODE_ADDRESS` name the reseller's
Fiber node that the user's node opens its channel to: its public key and its `wss` multiaddr. `VITE_RESELLER_MIN_FUNDING_CKB`
with the other two enables funding from JoyID (below).
`SERVICE_URL` (read by the dev and preview servers only) lets the page reach the paid AI service at `/service`, and
`VITE_SERVICE_NODE_PUBKEY` names the service's Fiber node, which every chat invoice must pay. Credit mode (below)
uses the same proxy.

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
- The paid AI service behind a same-origin proxy at `/service`.
- Every Fiber node the page connects to is reachable over `wss`.

## Layout

| Path                                         | What                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `src/main.tsx`                               | Entry point                                                                                    |
| `src/app/app.tsx`                            | Composes the language provider, the shell and the current screen                               |
| `src/shared/routing/routes.ts`               | The routes: four in the navigation, `#/gift`, `#/redeem` and `#/credit`                        |
| `src/features/redeem/ui/redeem-screen.tsx`   | Redeems a voucher and shows the four setup steps                                               |
| `src/features/redeem/redeem-setup.ts`        | Runs a redemption step by step: the kit's transfer, then the user's channel                    |
| `src/features/redeem/use-redeem-setup.ts`    | The page's one redemption, and the hook that reads its state                                   |
| `src/shared/node/setup-record.ts`            | The saved redemption progress, validated on read                                               |
| `src/shared/api/reseller-node.ts`            | Reads the reseller node's key and `wss` address from the build settings                        |
| `src/features/gift/ui/gift-screen.tsx`       | Makes a gift link from a voucher; opens one                                                    |
| `src/features/gift/gift-link.ts`             | Builds a gift link and reads its code from the fragment                                        |
| `src/features/redeem/pending-voucher.ts`     | Holds an opened gift code in memory until redemption takes it                                  |
| `src/shared/api/reseller-client.ts`          | Calls the reseller kit (`POST /v1/gifts`, `/v1/redeem`, `/v1/redeem-credit`)                   |
| `src/features/credit/credit-key-store.ts`    | The credit key in `localStorage`: made on the first redemption to credit, never replaced       |
| `src/features/credit/credit-client.ts`       | Credit balance, prices, chat and images paid from credit, through `/service`                   |
| `src/shared/api/service-config.ts`           | The `/service` path the page reaches the AI service through                                    |
| `src/screens/credit-*.tsx`                   | Credit mode: the explainer, the credit wallet, chat and images paid from credit                |
| `src/app/ui/app-shell.tsx`                   | Header, navigation, skip link, main landmark, preview notice                                   |
| `src/screens/`                               | One empty screen per route                                                                     |
| `src/i18n/`                                  | Message catalogues, `t()` and the language provider                                            |
| `src/components/drop-mark.tsx`               | The PayAsYouAsk mark                                                                           |
| `src/shared/node/node-runtime.ts`            | Checks browser support, loads fiber-js lazily, runs one node per page                          |
| `src/shared/node/browser-support.ts`         | Isolation, shared memory, wasm, workers, IndexedDB and Web Locks                               |
| `src/shared/node/indexed-db-node-store.ts`   | The node keys, known channels and redemption progress in IndexedDB, validated on read          |
| `src/shared/node/single-tab-lock.ts`         | One node per storage prefix across tabs (Web Locks)                                            |
| `src/app/ui/node-status.tsx`                 | The node's state in words, or the credit-mode explanation                                      |
| `smoke/node-smoke.ts`                        | Development page `/node-smoke.html` on testnet: the node, channel, backup and withdrawal steps |
| `src/features/wallet/ui/wallet-screen.tsx`   | Key backup, withdraw, send on-chain money, restore, remove this node                           |
| `src/features/wallet/ui/backup-prompt.tsx`   | Asks for a key backup once a channel exists and none was saved                                 |
| `src/features/wallet/key-backup-file.ts`     | The encrypted backup file and its password rules                                               |
| `src/shared/node/backup-mark.ts`             | Whether the current keys were backed up                                                        |
| `src/features/wallet/restore-keys.ts`        | Restores keys only over keys that hold nothing                                                 |
| `src/features/wallet/withdraw-address.ts`    | Checks a testnet address with CCC                                                              |
| `src/features/wallet/withdraw.ts`            | Cooperative close to the named address, polled to three outcomes                               |
| `src/features/wallet/fund-from-joyid.ts`     | Funds a channel from JoyID; abandons the opening on every way out before the submit            |
| `src/features/wallet/funding-checks.ts`      | Checks the funding transaction: what JoyID loses, and that only witnesses changed              |
| `src/features/wallet/joyid-popup.ts`         | JoyID's connect and signing popups, which keep their opener                                    |
| `src/features/wallet/funding-reseller.ts`    | The reseller's Fiber node from `VITE_RESELLER_NODE_*`                                          |
| `src/features/wallet/sweep.ts`               | Sends the keys' on-chain money to the named address                                            |
| `src/features/wallet/clear-data.ts`          | Removes the node's data from the browser, keys last                                            |
| `src/shared/api/ckb-client.ts`               | The page's CKB client, through `/ckb`                                                          |
| `src/features/chat/chat-session.ts`          | One paid message at a time: price, payment, answer, receipt and balance                        |
| `src/shared/api/service-client.ts`           | Quotes, the 402 challenge and the streamed answer, through `/service`                          |
| `src/shared/node/pending-chat.ts`            | The message whose payment or answer is not settled, saved before paying                        |
| `src/shared/spending/spending-store.ts`      | Spending limits and the last two days of spends in `localStorage`, validated on read           |
| `src/features/wallet/ui/spending-limits.tsx` | The chat screen's spending limits form and today's spending                                    |
| `src/features/images/image-session.ts`       | One image at a time: price, hold payment, held, then delivered and charged, or not charged     |
| `src/features/images/image-client.ts`        | The image challenge, job status, content and hold channel, through `/service`                  |
| `src/shared/styles/tokens.css`               | Design tokens: every color, space, radius and size comes from here                             |
| `src/shared/styles/fonts.css`                | Self-hosted Plus Jakarta Sans (licence in `public/fonts/`)                                     |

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

## Fund from JoyID

People who already hold CKB can fund their channel from their JoyID wallet instead of buying a voucher. The wallet
screen's "Fund from JoyID" section, and the development page's JoyID steps, run it on testnet.

- Settings: `VITE_RESELLER_NODE_PUBKEY`, `VITE_RESELLER_NODE_ADDRESS` (a `ws` or `wss` multiaddr with a peer id) and
  `VITE_RESELLER_MIN_FUNDING_CKB` (whole CKB). Without all three, the section says funding is unavailable.
- The first tap connects JoyID in a popup. Then the in-page node opens a private channel to the reseller with
  external funding: the JoyID lock funds it and receives the balance at a cooperative close. External funding has
  no one-way option, so this channel is bidirectional; it pays and withdraws like a voucher channel. Only the
  user's node pays from it.
- Before anything is signed, the page checks the transaction the node built: what JoyID loses (its inputs minus the
  change back to it) may not exceed the amount plus 1 CKB for the fee. The second tap opens JoyID's signing popup.
  JoyID's reply may change only the witnesses; the node's own transaction is submitted once, with those witnesses.
- Cancel, an error from JoyID, the 4-minute signing deadline or a failed check abandons the opening. "Not funded"
  is shown only once the node no longer lists it; otherwise "we can't confirm yet", and the page keeps checking.
  JoyID's signature never reaches the chain unless the node submits it.
- Refused: an installed app (JoyID cannot open popups there), a blocked popup, a JoyID device key that is not the
  account's first one (a sub key needs cell deps that the frozen transaction cannot take), a JoyID balance below the
  amount plus 62 CKB, and an amount below the reseller's minimum. Right after a cancel, the reseller may refuse a new
  channel for a few minutes.
- `@joyid/common` 0.2.2 (already installed with `@ckb-ccc/core`) builds JoyID's URLs and runs the connect popup.
  The signing popup has its own runner, because Android Chrome reports the popup closed while JoyID asks for a
  fingerprint.

## Gift links

A user turns a voucher they have not redeemed into a link for a friend: `#/gift` (linked from the wallet screen) asks
for the voucher code, checks it on the page, and sends it in the body of `POST <VITE_RESELLER_URL>/v1/gifts`. The kit
answers with a new gift code and its expiry, and the page shows `<app origin>/#/gift/<gift code>` with a copy button.

The gift code travels after the `#`, so a browser never puts it in a request or a `Referer`. Opening the link reads
the code from the fragment (at load, and again for every later link opened in the same tab), checks its format on the
page, replaces the address with `#/gift` in place, and keeps the code in memory only (`src/features/redeem/pending-voucher.ts`) for the
redemption screen to take. Replacing the address clears the code from the address bar and from the back and forward
entry. The browser's list of visited pages, and the app the link came through, may still hold the full link. No request
is made with the code until the user redeems it. A broken or mistyped link shows a message and keeps nothing. The page
checks only the format: whether the gift has expired or was already redeemed is known only when the reseller is asked
at redemption.

Without `VITE_RESELLER_URL` the giver's form says the app is not connected to a reseller and sends nothing.

The link works once and expires after the period the kit sets. Until it is redeemed it is a bearer secret, like a
voucher code. "Go to redeem" opens `#/redeem` with the gift code filled in; the code waits in memory only, so a reload
drops it (the link still holds it).

## Redeeming a voucher

`#/redeem` (linked from the wallet screen and from an opened gift link) takes a voucher or gift code and sets up the
user's channel in four steps, each shown with a one-line explanation and an estimate:

1. **Code checked** (a few seconds). The code is checked on the page, then sent in the body of
   `POST <VITE_RESELLER_URL>/v1/redeem` with the CKB address of the node's own key. The page first waits until the node
   is running, since the node's first start creates its keys.
2. **Money on its way** (about a minute). The kit's transfer to that address is polled through `/ckb` until it is
   committed.
3. **Channel opening** (about a minute and a half). The node opens a private one-way channel to the reseller's node
   (`VITE_RESELLER_NODE_PUBKEY`, `VITE_RESELLER_NODE_ADDRESS`), funded with the transferred amount less 1 CKB kept for
   the funding transaction's fee, and polls it to `ChannelReady`. It never funds more than the transfer, whatever else
   the key holds.
4. **Ready.** The channel is remembered with the node's keys and its balance is shown **in your channel**. A reopened
   app reads the channel again (closed ones included): if it has closed or is gone, the saved setup is dropped and no
   balance is shown. Reading it never holds up a new code.

Until the channel is ready the amount is shown as **on its way**, never as available. The rest of the app stays usable
while this runs, and the setup goes on when the user leaves the screen.

**Saved progress.** After each step the page saves the step, the transfer's transaction hash, the amounts, the reseller
node, and the channel once known, in the node-keys database under the key `redeem-setup`. The voucher code is never
saved. A reopened app resumes at the saved step: it polls the same transaction, or finds the channel it already asked
for, and never redeems or opens a second time. Before opening, the page saves the channels it already has with the
reseller, so a channel that appears after a reload is recognised as this setup's. If the app closes before the kit
answered, the user enters the code again; the kit answers with the same transfer for the same code and address.
Removing the node deletes the saved progress with the keys, and restored keys replace it in the same write.

**While money or a channel is on its way.** A setup holds the keys while its transfer is not settled or while a
channel it asked for is not listed yet; once the money is committed to the key and no open is pending, the keys' own
checks of the on-chain balance and channels cover it. While a setup holds the keys:

- restoring keys and removing the node are refused: `RESTORE_SETUP_IN_PROGRESS` and `CLEAR_SETUP_IN_PROGRESS` for
  the user's setup, which point to Redeem a voucher, where the user lets it finish or chooses "Start again with a
  code"; `RESTORE_SETUP_STOPPED_TRANSFER` and `CLEAR_SETUP_STOPPED_TRANSFER` (money may still be on its way) or
  `RESTORE_SETUP_STOPPED_OPEN` and `CLEAR_SETUP_STOPPED_OPEN` (the channel may still appear) for a stopped one;
- sending the key's on-chain money to an address is refused (`SWEEP_SETUP_OPENING`) from the moment the channel open
  is asked until the node lists the channel, since the open may be spending those cells and no listing shows it
  opening yet.

**Settling.** Whenever no step is running, the node settles the saved setup, stopped or not, from the chain and its own
channels, never from a mark alone. The check starts again at the end of every run (a refusal, ready, an error, a
discard) and runs every few seconds while the page stays open, also after a failed read; there is only ever one.
Nothing is checked while the app is closed; a reopened app checks at once.

- A transfer that committed moves the user's setup on to its channel step, and clears a stopped one (committed money
  is on the key, where the keys' own checks see it); a rejected one clears the record; one still in the pool
  (`pending`, `proposed`) keeps it; one the chain reports as `unknown`, or does not report at all, is let go ten
  minutes after it was saved, since CKB reports a dropped transaction as `unknown` (to be confirmed on testnet).
- An asked-for channel that is listed is remembered with the keys, so the channel checks cover it. With no channel
  listed ten minutes after the open was asked (to be confirmed on testnet), the record no longer holds the keys, and
  sending on-chain money is allowed again, though nothing confirms the open did not go through. A running setup
  applies the same limit while it polls for the channel, and then says it can't confirm yet whether the channel opened
  (`CHANNEL_OPEN_UNCONFIRMED`), never that it failed; the open call itself gives up after five minutes. The channels
  listed before the open stay saved, so a channel that appears later is still taken over.
- Inside that window an asked open is never asked again: a retry, going on with a stopped setup, or a reopened app
  polls for the asked channel and takes it over when it is listed. Only once the window has passed with no channel
  listed may a new open be asked.

**Starting again.** A setup that cannot be confirmed, cannot go on, or blocks a new code (`SETUP_IN_PROGRESS`) can be
stopped with "Start again with a code". The page says that money already on its way stays with the node's keys and to
contact the reseller if it does not arrive. The stopped setup stays saved, marked as stopped, until it is settled as
above.

While a stopped open is not settled, a new code is refused before the kit is asked (`SETUP_STOPPED_OPEN_PENDING`),
so a different voucher never takes its channel. While a stopped transfer is not settled, a code still reaches the kit:
the same code gets the same transfer, so the stopped setup goes on where it was, with no second redemption and no
second open. A different voucher's code has by then been redeemed by the kit, and its money is on its way to the
node's keys; the page says so (`SETUP_STOPPED_TRANSFER_PENDING`), opens no channel for it yet and saves nothing, and
entering the same code again later gets the same money, never twice, and goes on with the setup. After either refusal
the user can also go on with the stopped setup: it polls its own transaction or finds the channel it asked for, never
opening another. If opening the channel throws, the page lists the channels again before saying the reseller node did
not answer: a new channel means the open may have gone through, so it shows "We can't confirm yet" and polls it.

**Outcomes.** A transfer or channel that cannot be confirmed in time shows "We can't confirm yet" and is polled again.
A paused tab shows as paused, never as failed. Every refusal has its own message saying what happened and what to do:
the kit's codes (`VOUCHER_USED`, `VOUCHER_UNKNOWN`, `VOUCHER_EXPIRED`, `ADDRESS_*`, `RATE_UNAVAILABLE`,
`TRANSFER_UNAVAILABLE`), no answer from the kit (`RESELLER_UNAVAILABLE`), missing or malformed reseller settings
(`RESELLER_NOT_CONFIGURED`, `RESELLER_PUBKEY_INVALID`, `RESELLER_ADDRESS_NOT_WSS`), a browser that cannot run the node
(`SETUP_NODE_UNSUPPORTED`), a stopped node (`SETUP_NODE_STOPPED`), a setup already under way (`SETUP_IN_PROGRESS`), a
stopped setup not settled yet (`SETUP_STOPPED_OPEN_PENDING`, `SETUP_STOPPED_TRANSFER_PENDING`), a
rejected transfer (`TRANSFER_REJECTED`), money not yet seen on the key (`SETUP_FUNDS_NOT_ARRIVED`), a reseller node that
does not answer (`RESELLER_NODE_UNREACHABLE`), a channel seen closed or closing while it opened (`CHANNEL_OPEN_FAILED`), an asked channel not listed within
ten minutes, which can't be confirmed yet either way (`CHANNEL_OPEN_UNCONFIRMED`), a channel
that is not one-way from the user's node (`OPEN_NOT_ONE_WAY`), a voucher too small for a channel (`OPEN_BELOW_MINIMUM`),
and an unexpected stop (`SETUP_INTERRUPTED`). Where it is safe, a button tries the saved step again. When a message
asks to try the same code again, the field keeps it. When the kit's CKB
price is simulated (testnet), the page says so.

Not yet: scanning a code with the camera (the code is typed or arrives from a gift link). The 1 CKB kept for the
funding fee is still to be confirmed on testnet.

## Credit mode

Where the browser cannot run the in-page node (iPhone browsers, or any browser without
`Document-Isolation-Policy`), the app runs in credit mode. Chat, Images and Wallet become their
credit versions, and `#/credit` explains in one screen why: a redeemed voucher becomes **credit
held by PayAsYouAsk**, bought explicitly, shown as credit and capped at one large voucher, and
Chrome or Edge on Android or a computer can hold a channel instead. Every credit screen says that
PayAsYouAsk holds the credit.

1. On the first redemption to credit the page makes a random 32-byte credit key and keeps it in
   `localStorage` (`payasyouask-credit-key`). A stored key is never replaced, not even an
   unreadable one; "I have a credit key" is offered only on a browser that has none. The wallet
   can show and copy the key.
2. The voucher code and the key's account id (its SHA-256) go in the body of
   `POST <VITE_RESELLER_URL>/v1/redeem-credit`. `202 unconfirmed` shows "We can't confirm yet" and
   **Check again** sends the same code and account again, which never pays twice.
3. Chat and images send `Authorization: Credit <creditKey>` to `/service/v1/chat` and
   `/service/v1/images`, with the price from `/service/v1/quotes` shown before sending. A use is
   **paid from credit** only on the chat's last line with `chargedUsdCents`, or an image `200`
   with `X-Credit-Charged-Usd-Cents`. A refused, failed or cut-off use is **not charged**. An
   answer that never ends, or a request with no reply, is "We can't confirm yet": the page points
   to the credit history and never sends the use again by itself.

What is not guaranteed: the credit rests on the service's records, not on a channel. Losing the
credit key or this site's data loses the credit, and credit cannot be turned back into CKB.

## Translating

Every user-facing string lives in a catalogue under `src/i18n/messages/`; `en.ts` is the reference and its keys define
`MessageKey`. To add a language, add a file typed `Messages` (a missing key fails `pnpm typecheck`), register it in
`CATALOGUES` in `src/shared/i18n/messages.ts`, and give it a `language.name` in its own language. The language switch in the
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
so `test/shared/styles/contrast.test.ts` checks the token pairs the shell uses against WCAG AA (4.5:1 text, 3:1 focus ring and
control borders) in the light and dark themes.

Two development dependencies exist for this and nothing else:

- `axe-core` 4.14.1: the accessibility engine.
- `jsdom` 29.1.1: a DOM for the axe test. Version 29 is the newest that runs on Node 22.13 and later as well as
  Node 24; versions 30 and above need Node 22.22 or later.

Code imports its own sources through `#src/...` (a Node subpath import declared in `package.json`), never `../`.

## Chat

`#/chat` shows the price of the next message before it is sent: the model, US cents, CKB, and the reseller's fee
(an upper bound; a simulated price is labelled). "Pay and send" asks the service for the message's invoice
(`POST /service/v1/chat`, answered with `402` and an F402 challenge) and pays it from the user's channel only when its
price and fee are not above the price shown; otherwise nothing is paid and the new price is shown.

- **Saved before paying.** The message, its invoice and its F402 token are saved in the node-keys database under the
  key `pending-chat` before the node pays, and removed once the answer is shown or the payment did not go through. The
  composer waits while a message is pending: one paid use at a time.
- **Paid only after `Success`.** The answer is then asked with `Authorization: F402 <token>:<preimage>` and streamed
  into the message. Each paid message gets a receipt: price, the fee actually paid, payment hash and time. The balance
  **in your channel** is read again after each payment.
- **Never paid twice.** If the payment cannot be confirmed in time, the message says "We can't confirm yet" and "Check
  again" polls the same payment. Only when the node never recorded the payment is the same invoice sent again; a
  message never gets a second invoice. A reopened app resumes the saved message the same way.
- **Answer after paying.** If the service cannot answer yet, the same payment asks again. If the answer was already
  delivered, the receipt stays and no second answer is shown.

### Spending limits

Below the composer, the user sets a daily limit and, for each listed model, a daily limit per model, in CKB (price
plus reseller fee; an empty field is no limit). They are saved on this device only, in `localStorage` under
`payasyouask-spending`, with each payment of the last two days.

- **Checked before paying.** Before a message asks for its invoice, the app adds the shown price and fee to what was
  spent since local midnight. Above a limit, nothing is asked and nothing is paid, and the message says which limit
  stopped it (`DAILY_LIMIT_REACHED`, `MODEL_LIMIT_REACHED`, from `checkSpendingLimits` in `@payasyouask/core`).
- **What counts as spent.** A payment is recorded, at the price and fee quoted, before the node pays. It is updated to
  the fee actually paid on `Success`, and removed when the payment failed or was refused before it was sent. A payment
  we can't confirm yet keeps counting as spent, since it may have gone out.
- **Unreadable limits.** If the saved value is corrupted, no message is paid (`SPENDING_UNREADABLE`) until limits
  are saved again, which starts today's count from zero. A browser that blocks `localStorage` keeps no limits: saving
  them says they could not be saved.
- **Never block a withdrawal.** Limits only stop chat payments; the wallet screen never reads them.

Free tries are not part of this screen yet.

## Images

`#/images` shows the price of the next image before it is made (US cents, CKB, the reseller's fee; a simulated price
is labelled). "Hold payment and make image" asks the service for a hold invoice (`POST /service/v1/images`, answered
with `402`) and pays it from the user's channel only when its price and fee are not above the price shown.

- **Held, never spent, until the outcome is known.** While the image is made the payment stays `Inflight` on the
  user's node: the screen says the amount is **held** in the channel, and the balance shown still includes it, with
  the held part named. The state follows `GET /service/v1/images/<paymentHash>`: payment held, generating, then an
  outcome.
- **Delivered means charged.** Only when the node reports `Success` with the preimage is the image shown as delivered
  and charged, with a receipt (price, fee actually paid, payment hash, time). It is then fetched with
  `Authorization: F402 <token>:<preimage>`; a failed download can be fetched again with the same payment.
- **Not charged names its reason.** A refused prompt (`CONTENT_REFUSED`) or a failure (`GENERATION_FAILED`,
  `HOLD_LIMIT_REACHED`, `INVOICE_EXPIRED`, `SERVICE_STOPPING`, or `PAYMENT_FAILED` when the payment failed on the way)
  releases the hold: the balance shown is unchanged.
- **Never paid twice.** If the outcome cannot be confirmed in time the image says "We can't confirm yet" and "Check
  again" polls the same payment. Only a payment that was never sent is sent again, with the same invoice.
- **Pinned to the hold channel.** When `GET /service/v1/routes` names the service's hold channel for the reseller,
  the payment is pinned to it with `build_router`, asking a final expiry of 240 minutes (a hop's default
  `tlc_expiry_delta`); if the node refuses that expiry, the route is built with its default. Without a named hold
  channel the payment is not pinned.
- **The gallery lives in this page.** Each image keeps its receipt until the page is closed. A reload during a hold
  forgets the image here; the service still ends the hold delivered or not charged, and a delivered image is then
  charged but not shown.
