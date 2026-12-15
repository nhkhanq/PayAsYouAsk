# @payasyouask/reseller

The reseller kit, run beside a reseller's Fiber node: issues single-use voucher codes; on redemption sends the
voucher's CKB on layer 1 to the user's in-page node, which then opens a one-way channel to the reseller; shows vouchers
sold, open channels, routing fees earned and float; closes spent or idle channels and opens new channels to the
service.

Today the kit issues and redeems vouchers on CKB testnet, turns a voucher into a gift link, redeems a voucher to
prepaid credit held by PayAsYouAsk by paying the service from the kit's own node, and shows the reseller a dashboard of
vouchers, channels, routing fees and float. It cooperatively closes user channels that are spent, and opens another
channel to the service when float runs low, if the operator turns that on.

## May depend on

- `@payasyouask/core` and `@payasyouask/fiber`.
- `@ckb-ccc/core` 1.23.0, to build, sign and send the layer-1 transfer that redeems a voucher, from a private key held
  by the kit. It is the CKB SDK the project already uses, at the version its other CKB code was checked against;
  `@ckb-ccc/shell` would add packages the kit does not use.
- `uqr` 0.1.3, to draw each voucher's QR code as inline SVG on the printable voucher sheet. MIT, no dependencies, and
  it runs on the server, so the page still sends no script.

## Must never

- Hold a user's keys, or spend, freeze or redirect a user's channel balance. The reseller forwards payments and keeps
  only its routing fee.
- Expose its node's RPC beyond localhost.
- Import browser code. Lint refuses `react`, `react-dom`, `@payasyouask/web`, `@nervosnetwork/fiber-js` and the
  browser wallet connectors (`@ckb-ccc/connector-react`, `@ckb-ccc/connector`, `@ckb-ccc/ccc`, `@joyid/ckb`).
- Log voucher codes, preimages, private keys or full invoices.

## Contents

| Module                                 | What                                                                              |
| -------------------------------------- | --------------------------------------------------------------------------------- |
| `src/main.ts`                          | Reads the configuration, the key file and the voucher file, then serves           |
| `src/config.ts`                        | Configuration from the environment; refuses any network but testnet               |
| `src/wallet/key-file.ts`               | Reads the voucher wallet's key file; refuses a file other users can read          |
| `src/logging/logger.ts`                | JSON log lines; redacts secrets and anything shaped like a voucher code           |
| `src/vouchers/issue-vouchers.ts`       | Makes codes, stores only the SHA-256 of each code with its value                  |
| `src/vouchers/voucher-store.ts`        | The voucher and gift records: single-use claim, atomic JSON file                  |
| `src/gifts/make-gift.ts`               | Swaps an unredeemed voucher for a gift code that expires; stores its hash         |
| `src/gifts/gift-status.ts`             | Where each gift link stands, for the app and as counts for the dashboard          |
| `src/redeem/redeem-voucher.ts`         | Checks a code and an address, claims the code, pays it once, waits for CKB        |
| `src/redeem/redeem-credit.ts`          | Redeems a code to credit: pays the service's top-up invoice once, confirms        |
| `src/redeem/service-client.ts`         | Asks the service for a top-up invoice and confirms it, with a timeout             |
| `src/wallet/voucher-wallet.ts`         | The wallet interface, CKB status to poll state, one transfer at a time            |
| `src/wallet/ccc-voucher-wallet.ts`     | The wallet on CCC: address check, build, sign, broadcast, read status             |
| `src/vouchers/voucher-summary.ts`      | Voucher counts and values by state, for the dashboard                             |
| `src/channels/channel-summary.ts`      | User channels, takings locked and float from the node's channel list              |
| `src/channels/fee-ledger.ts`           | Routing fees estimated from the rise on user channels, by UTC day and week        |
| `src/channels/channel-monitor.ts`      | Reads the node's channels on an interval; keeps the last good read                |
| `src/channels/channel-recycler.ts`     | Closes spent user channels cooperatively; opens channels to the service           |
| `src/dashboard/dashboard.ts`           | The dashboard's numbers and the low-float alert                                   |
| `src/dashboard/dashboard-page.ts`      | The dashboard as one HTML page, no script, every value escaped                    |
| `src/dashboard/voucher-sheet-page.ts`  | The printable voucher sheet: each new code once, with its value and a QR          |
| `src/dashboard/operator-sessions.ts`   | Dashboard sign-in: sessions in memory, the cookie, a limit on wrong tokens        |
| `src/vouchers/voucher-batches.ts`      | Dashboard batches kept to open again, their codes sealed under the operator token |
| `src/http/server.ts`                   | HTTP routes                                                                       |
| `test/fixtures/fake-voucher-wallet.ts` | A wallet for tests, with scripted statuses; never touches the network             |
| `test/fixtures/fnn-list-channels.ts`   | `list_channels` replies in the fnn 0.10.1 shape, labelled constructed             |
| `smoke/redeem-smoke.ts`                | Testnet: issues one voucher and redeems it to a given address                     |
| `test/package-manifest.test.ts`        | Checks that dependencies are exact and stay server-side                           |

## Configuration

| Variable                         | Default             | What                                                       |
| -------------------------------- | ------------------- | ---------------------------------------------------------- |
| `CKB_NETWORK`                    | required            | Must be `testnet`; anything else stops the start           |
| `CKB_RPC_URL`                    | CCC's testnet list  | A testnet CKB node: https, or http on loopback             |
| `VOUCHER_WALLET_KEY_FILE`        | required            | The voucher wallet's key, 64 hex characters, mode 600      |
| `VOUCHER_STORE_FILE`             | required            | The voucher records (JSON), outside the repository         |
| `OPERATOR_TOKEN`                 | required            | Bearer token for issuing vouchers, 32 characters or more   |
| `VOUCHER_CKB_RATE_...` (below)   | `100000`            | Price of one CKB in millionths of a US cent; simulated     |
| `REDEEM_CONFIRM_WAIT_SEC`        | `45`                | How long a redemption waits for the commit (1 to 600)      |
| `RESELLER_HOST`, `RESELLER_PORT` | `127.0.0.1`, `8090` | Where the kit listens                                      |
| `APP_ORIGIN`                     | none                | The app's origin, sent CORS headers on the public routes   |
| `FIBER_RPC_URL`                  | required            | The reseller's own Fiber node; keep it on localhost        |
| `FIBER_RPC_TOKEN`                | none                | The node's RPC token; then https or loopback only          |
| `SERVICE_NODE_PUBKEY`            | required            | The service node's public key, 66 hex digits               |
| `FEE_LEDGER_FILE`                | required            | The routing-fee ledger (JSON); not the voucher or key file |
| `LOW_FLOAT_THRESHOLD_CKB`        | `1000`              | Alert when float is at or below this; a placeholder        |
| `SERVICE_CHANNEL_MAX_IN_FLIGHT`  | `30`                | Payments in flight per channel to the service (1 to 120)   |
| `CHANNEL_POLL_INTERVAL_SEC`      | `60`                | How often the node's channels are read (5 to 3,600)        |
| `SERVICE_URL`                    | none                | The service; https, or http on loopback. Turns on credit   |
| `RECYCLE_INTERVAL_SEC`           | `3600`              | How often a recycling pass runs (60 to 86,400)             |
| `RECYCLE_CLOSE_WAIT_SEC`         | `120`               | How long a pass waits for each close (10 to 3,600)         |
| `RECYCLE_DUST_BELOW_SHANNONS`    | `100000000` (1 CKB) | A user balance below this buys no use (0 to 1,000 CKB)     |
| `RECYCLE_IDLE_DAYS`              | `30`                | Age after which a channel holding only dust closes (1-365) |
| `REFILL_MIN_OUTBOUND_CKB`        | the low-float value | Open a channel to the service at or below this float       |
| `REFILL_FUNDING_CKB`             | none: refill off    | Funding of each new channel to the service (200 to 10M)    |

The rate variable's full name is `VOUCHER_CKB_RATE_MICRO_USD_CENTS_PER_CKB`.

The default of 1,000 CKB for `LOW_FLOAT_THRESHOLD_CKB` is a placeholder, not a recommendation: set it to what your
customers spend between two top-ups of your channels to the service.

**Parallel channels to the service.** When the payments in flight on the ready channels to the service reach
`SERVICE_CHANNEL_MAX_IN_FLIGHT` times their number, the kit logs `open a parallel channel to the service`, and logs
again when there is room. Open another public channel to the service then. On testnet, one channel carried 40 payments
in flight at once (chat payments and image holds of 15 seconds, 5.7 payments a second) with none failing; fnn's
practical limit is below 125. The default of 30 leaves room below the tested load. Holds share the channel: at this
load they did not need one of their own.

The voucher wallet is a plain CKB key the kit holds; keep the file outside the repository and
readable by its owner only. The kit reads it once at start and never logs it.

## Routes

`POST /v1/vouchers` (operator, `Authorization: Bearer <OPERATOR_TOKEN>`): body
`{ "count": 3, "valueUsdCents": "50" }`, 1 to 100 codes of 1 to 10,000 US cents each (placeholder limits). Answers
`201` with `vouchers: [{ code, voucherId, valueUsdCents }]`. The codes appear in this answer only: the kit stores the
SHA-256 of each code's bytes, never the code.

`POST /v1/redeem`: body `{ "code": "PAYA-...", "address": "ckt1..." }`, the address of the user's node. The kit pays
the voucher's value converted to CKB (rounded up), and nothing more. Out of it the user's node keeps a deposit: the
100 CKB reserve a one-way channel keeps on the opener's side, and 62 CKB left as the change cell of its funding
transaction (a cell holds at least 61 CKB; with less left over, the node cannot build that transaction). Both are the
user's and come back with the withdrawal, so the reseller adds neither: added, every voucher would hand out 162 CKB more
than was paid for, which buying and withdrawing small vouchers would turn into a profit. A later voucher joins the user's channel (the app closes it to the node's own key and opens one with both), so only the first keeps back the deposit. A voucher worth less than five deposits (810 CKB at the rate) answers
`422 VOUCHER_VALUE_TOO_SMALL` and sends nothing; the dashboard does not make vouchers below that value at the current
rate, and `POST /v1/vouchers` refuses them with `400 VOUCHER_VALUE_TOO_SMALL` and `minValueUsdCents`. Amounts in answers
are strings of shannons.

| Status | Body                                                 | Meaning                                          |
| ------ | ---------------------------------------------------- | ------------------------------------------------ |
| `200`  | `status: "confirmed"`, `txHash`, amounts             | Committed on CKB                                 |
| `202`  | `status: "unconfirmed"`, `txHash`, amounts           | We can't confirm yet: retry, same code, address  |
| `400`  | `VOUCHER_FORMAT_INVALID`, `VOUCHER_CHECKSUM_INVALID` | Not a code, or a typing mistake                  |
| `400`  | `ADDRESS_INVALID`, `ADDRESS_NETWORK_MISMATCH`        | Not a testnet CKB address; code untouched        |
| `400`  | `BODY_INVALID`, `BODY_TOO_LARGE`                     | The request itself                               |
| `404`  | `VOUCHER_UNKNOWN`                                    | Not issued by this kit                           |
| `409`  | `VOUCHER_USED`, "This code was already used."        | Redeemed, or being redeemed, for another address |
| `410`  | `VOUCHER_EXPIRED`                                    | A gift code past its expiry; voucher untouched   |
| `503`  | `RATE_UNAVAILABLE`, `TRANSFER_UNAVAILABLE`           | Nothing was sent; code untouched                 |

`200` and `202` carry `rateSimulated`; `202` and `503` carry `Retry-After`.

A `202` with `error: "TRANSFER_NOT_CONFIRMED"` means the node dropped the transaction from its pool. The code stays
used and a retry sends the same transaction again; the kit never builds a second one for a code.

`POST /v1/gifts`: body `{ "code": "PAYA-..." }`, the giver's own unredeemed voucher code. Answers `201` with
`{ "giftCode": "PAYA-...", "expiresAtMs": 1765000000000 }`. The app puts the gift code in a link,
`<app origin>/#/gift/<gift code>`, after the `#`, so the browser never sends it in a request. The kit stores the
SHA-256 of the gift code with the voucher it spends and its expiry, never the code.

| Status | Body                                                 | Meaning                                  |
| ------ | ---------------------------------------------------- | ---------------------------------------- |
| `201`  | `giftCode`, `expiresAtMs`                            | The gift code; shown once                |
| `400`  | `VOUCHER_FORMAT_INVALID`, `VOUCHER_CHECKSUM_INVALID` | Not a code, or a typing mistake          |
| `400`  | `BODY_INVALID`, `BODY_TOO_LARGE`                     | The request itself                       |
| `404`  | `VOUCHER_UNKNOWN`                                    | Not issued by this kit                   |
| `409`  | `VOUCHER_USED`                                       | Redeemed, or being redeemed              |
| `409`  | `GIFT_NOT_REGIFTABLE`                                | A gift code, which cannot be given again |
| `409`  | `GIFT_ALREADY_MADE`, `expiresAtMs`                   | The voucher has a link not yet expired   |

A gift code is redeemed with `POST /v1/redeem` like any voucher code. It spends the voucher it was made from, so the
voucher pays once whichever code is used: after the gift is redeemed the giver's code answers `VOUCHER_USED`, and the
other way round. A gift expires 7 days after it was made (`GIFT_LINK_TTL_MS`, a placeholder; the giver cannot choose
it). After that the gift code answers `410 VOUCHER_EXPIRED` and the giver's own code still redeems, so no value is
lost and the giver can make a new link. A redemption that began before the expiry finishes after it: the same address
retrying gets the same transaction. A redemption that sent nothing (`503 TRANSFER_UNAVAILABLE` or `RATE_UNAVAILABLE`)
releases its claim, so a retry with the gift code after the expiry answers `410 VOUCHER_EXPIRED`; the giver's own code
still redeems. A voucher has at most one link that has not expired: asking for another answers `409 GIFT_ALREADY_MADE`
with that link's `expiresAtMs`, and a new link can be made once it expires. The kit cannot show the earlier link again,
since it keeps only its hash; the app keeps the links it made on the giver's device.

`POST /v1/gifts/status`: body `{ "codes": ["PAYA-...", ...] }`, 1 to 50 gift codes. Public, like making a gift: only
someone holding a link knows its code. Answers `200` with `{ "gifts": [{ "state": "...", "expiresAtMs": ... }] }`, one
entry per code in the order sent. `state` is `waiting` (not used, not expired), `redeeming`, `used` (its voucher was
redeemed, by the link or by the giver's own code; the kit does not record which), `expired`, or `unknown` (not a gift
code of this kit, with `expiresAtMs: null`). It reads only: nothing is claimed or changed. The dashboard shows the same
states as counts, under Gift links.

Gifts are kept in the voucher file under a `gifts` key, and the file version stays 1. A build of the kit from before
gift links loads such a file but drops the `gifts` key at its next save, so rolling back to it ends every gift link
made so far (the vouchers themselves are kept, and their own codes still redeem).

`POST /v1/redeem-credit` (only when `SERVICE_URL` is set): body `{ "code": "PAYA-...", "accountId": "<64 hex>" }`,
the account id of a device that cannot run a Fiber node. The voucher becomes **credit held by PayAsYouAsk**, worth its
value in US cents. The kit asks the service for a top-up invoice for the voucher's value, saves its payment hash to the
voucher file (flushed to disk), then pays it from the kit's own node over its direct channel to the service, with no
routing fee, and asks the service to confirm. The service credits the account only once its own node reports the
invoice `Paid`.

| Status | Body                                                               | Meaning                                                |
| ------ | ------------------------------------------------------------------ | ------------------------------------------------------ |
| `200`  | `status: "credited"`, `valueUsdCents`, `balanceUsdCents`, `heldBy` | Redeemed to credit held by PayAsYouAsk                 |
| `202`  | `status: "unconfirmed"`, `valueUsdCents`, `heldBy`                 | We can't confirm yet: retry, same code, same account   |
| `400`  | `VOUCHER_FORMAT_INVALID`, `VOUCHER_CHECKSUM_INVALID`               | Not a code, or a typing mistake                        |
| `400`  | `ACCOUNT_INVALID`, `BODY_INVALID`, `BODY_TOO_LARGE`                | The request itself; code untouched                     |
| `404`  | `VOUCHER_UNKNOWN`                                                  | Not issued by this kit                                 |
| `409`  | `VOUCHER_USED`                                                     | Redeemed, or being redeemed, elsewhere                 |
| `409`  | `CREDIT_CAP_REACHED`, `CREDIT_VALUE_INVALID`                       | The service refused it; nothing paid; code still works |
| `409`  | `CREDIT_PAYMENT_FAILED`                                            | The payment ended `Failed`; nothing paid; code works   |
| `410`  | `VOUCHER_EXPIRED`                                                  | A gift code past its expiry; voucher untouched         |
| `503`  | `SERVICE_UNAVAILABLE`, `PAYMENT_UNAVAILABLE`                       | Nothing was paid; code untouched                       |

A retry after `202` never pays again: it asks the node about the saved payment hash first and sends only if the node
has no payment for it. The voucher file keeps such codes as `crediting` and then `credited`; the dashboard counts
`credited` as redeemed (with no CKB sent on layer 1) and `crediting` as being redeemed.

`GET /dashboard` (operator): the dashboard page, or a sign-in page until the operator signs in. Signing in posts the
`OPERATOR_TOKEN` once to `POST /dashboard/login`; the kit answers with a session cookie (`HttpOnly`, `Secure`,
`SameSite=Strict`) that lasts 12 hours, kept in memory only, so a restart signs everyone out. After 10 wrong tokens in
15 minutes from one address, sign-in answers `429` until the window passes. `POST /dashboard/logout` ends the session. `GET /v1/dashboard` (operator, `Authorization: Bearer <OPERATOR_TOKEN>`):
the same numbers as JSON, amounts as strings of shannons or US cents:

- `vouchers`: issued, redeemed, being redeemed and not yet redeemed, with their values, and the CKB sent for redeemed
  ones; `rateSimulated` says whether that CKB was worked out at the simulated rate.
- `channels`: open, opening and closing user channels (private channels a user's node opened to the kit; a public
  channel another node opened is not counted), takings locked in open and closing user channels, float (the kit's
  balance on ready channels to the service), service channels not ready (opening, closing or stale; closed ones are
  not counted), stale channels. `null` until the node was read once.
- `fees`: routing fees earned today, this week (from Monday 00:00 UTC) and in total, with `feesEstimated: true` and
  `sinceMs`, when recording started.
- `isFloatLow`: `true` when float is at or below the threshold, `null` when the latest read of the node did not
  succeed.
- `node`: `status` `fresh`, `failed` (the node refused; `errorCode` says why) or `unknown` (no answer could be
  read, so the numbers may be old), and `readAtMs`, the time of the last good read.

**Making vouchers from the dashboard.** The page has a form: how many (1 to 100) and the value of each in US dollars
(up to $100.00). It posts to `POST /dashboard/vouchers` within the session and shows the batch's printable sheet:
one card per voucher with its value, its code and a QR code of `<APP_ORIGIN>/#/redeem/<code>`, which opens the app's
redeem screen with the code filled in (the code stays after the `#`, so no request carries it). The sheet has a button
to print it or save it as a PDF (its one script, allowed by a nonce).

**Voucher batches.** Each batch made from the dashboard is kept in `<VOUCHER_STORE_FILE>.batches.json`: its time, value,
voucher record ids and its codes sealed with AES-256-GCM under a key derived (HKDF-SHA-256) from `OPERATOR_TOKEN`. The
dashboard lists the batches with how many codes are unused, used or being redeemed, and `GET /dashboard/batches/<id>`
opens a batch's sheet again, each code marked with its state. Anyone who can open a sheet can already make vouchers, so
keeping them adds no power; the file alone gives no code. A new `OPERATOR_TOKEN` cannot open the batches sealed before
it. Vouchers issued through `POST /v1/vouchers` are not kept: their codes appear in that answer only. Each form carries a one-time batch id, so a reload or a second
click answers "already made" (`409`) instead of making a second batch; a refused form (a bad count or value) makes
nothing and may be sent again. The route accepts a post only from the dashboard itself (`Sec-Fetch-Site:
same-origin`) or from a client that is not a browser (no `Sec-Fetch-Site` and no `Origin`), so another site cannot
make vouchers with the session a browser keeps. Without `APP_ORIGIN` the cards carry no QR code.

Neither route carries a user's key, address or transaction, a payment hash, a channel outpoint or a voucher id, and
the kit never sees what anyone asks the AI. Neither gets CORS headers. The page sends no script and loads nothing from
elsewhere. The dashboard only reads the node's channels (`list_channels`); recycling (below) closes spent user
channels and opens channels to the service; with `SERVICE_URL` set the kit also pays the service's top-up invoices for
vouchers redeemed to credit. When float
falls to the threshold the log gets one `warn` (`float low`), and one `info` (`float recovered`) when it rises
above it again.

`GET /health` answers `{ "status": "ok", "network": "testnet", "rateSimulated": true }`.

`POST /v1/recycle` (operator, `Authorization: Bearer <OPERATOR_TOKEN>`): starts one recycling pass now, the same one
the timer runs, or joins the one running, and answers `202` at once; a pass can take minutes, since it waits for each
close. `GET /v1/recycle` (operator) answers `200`. Both carry `isRunning`, `lastRunAtMs` and `lastReport` (`null`
before the first pass), which holds:

- `node`: `fresh`, or `failed` / `unknown` when the channels could not be read (then nothing was done). The kit
  logs each close and each open with the channel id.
- `closes`: counts of `closed` (closed cooperatively), `closing` (asked, but we can't confirm yet; the next pass
  leaves it alone and it shows as closing on the dashboard), `closedNotCooperative` (the channel closed, but not
  cooperatively: the user's node closed it first) and `refusedByNode`.
- `refill`: `notNeeded`, `off` (no `REFILL_FUNDING_CKB`), `opening` (a channel to the service is already opening),
  `coolingDown` (one was asked for in the last 15 minutes), `feeRateUnknown` (no ready channel to the service to copy
  the fee rate from; nothing opened), `requested`, `unconfirmed` (no answer from the node; the cool-down stops a
  second request) or `refusedByNode` (retried at the next pass). `null` when the node could not be read or the kit
  was stopping.

## How recycling treats a user's channel

A pass reads the node's channels and looks at each private one-way channel a user's node opened to the kit. It
closes one only when it is ready, carries no payment in flight, and:

- **spent**: the user's balance (`remote_balance`) is 0; or
- **idle**: the user's balance is above 0 but below `RECYCLE_DUST_BELOW_SHANNONS`, and the channel opened at least
  `RECYCLE_IDLE_DAYS` ago.

A channel whose user balance is at or above `RECYCLE_DUST_BELOW_SHANNONS` is never closed, however old
(`RECYCLE_USER_BALANCE_SPENDABLE`). Balances reported by fnn leave out the channel reserve, so the whole
`remote_balance` is the user's to spend. The close is always cooperative (`shutdown_channel` without `force`, at
fnn's default fee rate of 1,000 shannons per kiloweight), the kit pays the closing fee from its own side as the one
who asked, its share goes to its node's own address, and the user's remainder and the channel reserve go back to the
user's node. Closes run one at a time; a user whose node is offline leaves the close
waiting (`closing`) until the node returns.

When float (the kit's balance on ready channels to the service) is at or below `REFILL_MIN_OUTBOUND_CKB` and
`REFILL_FUNDING_CKB` is set, the pass opens one public channel to the service with that funding, from the node's own
CKB, at the lowest fee rate set on its ready channels to the service. It does not open another while one is opening,
or within 15 minutes of the last request. The node must already be connected to the service's node.

## How a redemption pays once

The claim on a code is one synchronous step in memory, so two requests can never both take it. The signed transaction
and its hash are written to the voucher file, and the file and its directory flushed to disk, before the transaction is
broadcast; a crash after that leaves the code used, and the same address resumes with the same transaction. The
section from choosing input cells to broadcasting runs one transfer at a time. The inputs of a transfer whose broadcast
failed, and at start those of every transfer still `sending`, are kept out of later transfers, so the kit does not
build two transfers on the same cell. A claim is released only when nothing was broadcast (no rate, the wallet could
not build the transfer, the file could not be written, or an unexpected error before the broadcast).

## What is not guaranteed

- The rate is simulated: a configured constant, not a market price. Every answer and the start log say
  `rateSimulated: true`.
- The kit checks the address prefix, not the chain behind `CKB_RPC_URL`. Point it at a testnet node only, and keep
  only testnet funds under the voucher wallet's key.
- A transfer of exactly the value plus 100 CKB leaves the user's node to pay its channel-funding fee from that amount,
  so the spendable balance can be slightly below the value. How the user's node opens the channel is the app's part.
- A transfer the node rejects keeps the code used until the operator looks at it; nothing pays it again automatically.
- One kit process per voucher file. Two processes on one file can both claim a code.
- Cells spent by a transaction another process or wallet sent with the voucher wallet's key are not known to the kit;
  a transfer built on them is rejected and its code stays used until the operator acts.
- A voucher code is a bearer secret: until it is redeemed, anyone who reads it can redeem it. So is a gift link, until
  it expires.
- Making a gift link sends the giver's own code to the kit in the request body, as redeeming does. The kit logs neither
  code. The gift code itself reaches the kit only when it is redeemed.
- Gifts are not counted on the dashboard: a gift is a pointer to a voucher, which is counted once.
- Routing fees are estimates. The node keeps no history of forwarded payments, so at each read the kit adds up how
  much its balance rose on each user channel since the last read, and keeps the fee share of it: rise x rate /
  (1,000,000 + rate), with the rate (millionths) of its channels to the service at that read. A fall is ignored. Fees
  count only from the first read the kit recorded (`since`).
- Rate: each read is converted at the rate set on the channels to the service at that read, the lowest one if there are
  several. A rate changed between two reads applies to that whole read's rise. A rise read before any channel to the
  service was read is not counted.
- Rounding: rises are kept per day and rate, and each total is rounded down once, so totals can be slightly low and a
  week's total can be a little more than the sum of its days.
- First sight: only ready and closing user channels are read. A one-way user channel the kit saw opening and had never
  read before counts from 0, since the user's node funded all of it. Every other first reading is taken as it stands:
  the first recorded read, a channel that comes back after being missing or stale, a two-way channel (it holds the
  kit's own deposit from accepting it), and a channel that opened and became ready between two reads (it is missed).
  Those understate fees.
- Any rise on a user channel is taken as a forward: a payment that ends at the kit's node, or money the kit sent out on
  a two-way user channel and got back, is counted as if it had been forwarded.
- Fees earned while the kit was stopped are booked on the day of its next read.
- Takings locked in a two-way user channel include the kit's own deposit from accepting it, not only what the user
  spent. Takings locked include closing user channels until they are closed.
- Float and takings are `local_balance` as the node reports it. Whether that includes the channel reserve or amounts
  of payments in flight has not been checked; nothing is subtracted.
- The channel numbers come from fnn 0.10.1 replies built for the tests in the recorded reply shape, not from a recording
  of a reseller node with user channels.
- After a failed or unanswered read the dashboard shows the last good numbers with their time and does not say
  whether float is low.
- Credit is held by PayAsYouAsk, not by the user's channel or the kit. Whether fnn refuses a second payment for a
  payment hash it already paid has not been checked; the kit never relies on it, and polls the saved hash before any
  send. If the kit's node reports `Success` but the service refuses the confirm, the code stays `crediting` until the
  operator looks at it.
- A top-up the kit requested but never paid holds room under the account's credit cap at the service for about an
  hour.
- Recycling has been tested against a scripted node only, not run on testnet: that a cooperative close pays the
  kit's share to its node's address and the user's remainder to the user's node, and that a new public channel opens
  to the service, are not yet checked on a live node.
- A user whose node never comes back keeps a spent channel `closing`; the kit never force-closes a user's channel.
- That `remote_balance` leaves out the reserve rests on fnn's documented `list_channels` example for a two-way
  channel; it has not been checked on a one-way channel. If it does not, a spent channel looks spendable and is
  never closed: safe for the user, but the kit's takings stay locked.
- "Idle" is measured from when the channel opened, not from its last payment: fnn reports no last-activity time.
- `RECYCLE_DUST_BELOW_SHANNONS` is a placeholder: set it below the cheapest use you sell.
- Users are not yet told in the app when the kit closed their channel.

## Run

```sh
pnpm --filter @payasyouask/reseller test
pnpm --filter @payasyouask/reseller typecheck
pnpm --filter @payasyouask/reseller start
```

Testnet check (spends testnet CKB from the voucher wallet; prints the voucher id, amount and transaction hash):

```sh
CKB_NETWORK=testnet CKB_RPC_URL=https://testnet.ckb.dev/ \
VOUCHER_WALLET_KEY_FILE=<key file> VOUCHER_STORE_FILE=<temp dir>/vouchers.json \
SMOKE_TO_ADDRESS=<ckt1... address> SMOKE_VALUE_USD_CENTS=200 \
pnpm --filter @payasyouask/reseller smoke:redeem
```
