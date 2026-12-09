# @payasyouask/reseller

The reseller kit, run beside a reseller's Fiber node: issues single-use voucher codes; on redemption sends the
voucher's CKB on layer 1 to the user's in-page node, which then opens a one-way channel to the reseller; shows vouchers
sold, open channels, routing fees earned and float; closes spent or idle channels and opens new channels to the
service.

Today the kit issues and redeems vouchers on CKB testnet. The rest is still to come.

## May depend on

- `@payasyouask/core` and `@payasyouask/fiber`.
- `@ckb-ccc/core` 1.23.0, to build, sign and send the layer-1 transfer that redeems a voucher, from a private key held
  by the kit. It is the CKB SDK the project already uses, at the version its other CKB code was checked against;
  `@ckb-ccc/shell` would add packages the kit does not use.

## Must never

- Hold a user's keys, or spend, freeze or redirect a user's channel balance. The reseller forwards payments and keeps
  only its routing fee.
- Expose its node's RPC beyond localhost.
- Import browser code. Lint refuses `react`, `react-dom`, `@payasyouask/web`, `@nervosnetwork/fiber-js` and the
  browser wallet connectors (`@ckb-ccc/connector-react`, `@ckb-ccc/connector`, `@ckb-ccc/ccc`, `@joyid/ckb`).
- Log voucher codes, preimages, private keys or full invoices.

## Contents

| Module                                | What                                                                       |
| ------------------------------------- | -------------------------------------------------------------------------- |
| `src/main.ts`                         | Reads the configuration, the key file and the voucher file, then serves    |
| `src/config.ts`                       | Configuration from the environment; refuses any network but testnet        |
| `src/key-file.ts`                     | Reads the voucher wallet's key file; refuses a file other users can read   |
| `src/logger.ts`                       | JSON log lines; redacts secrets and anything shaped like a voucher code    |
| `src/issue-vouchers.ts`               | Makes codes, stores only the SHA-256 of each code with its value           |
| `src/voucher-store.ts`                | The voucher records: single-use claim, atomic JSON file                    |
| `src/redeem-voucher.ts`               | Checks a code and an address, claims the code, pays it once, waits for CKB |
| `src/voucher-wallet.ts`               | The wallet interface, CKB status to poll state, one transfer at a time     |
| `src/ccc-voucher-wallet.ts`           | The wallet on CCC: address check, build, sign, broadcast, read status      |
| `src/server.ts`                       | HTTP routes                                                                |
| `src/fixtures/fake-voucher-wallet.ts` | A wallet for tests, with scripted statuses; never touches the network      |
| `src/smoke/redeem-smoke.ts`           | Testnet: issues one voucher and redeems it to a given address              |
| `src/package-manifest.test.ts`        | Checks that dependencies are exact and stay server-side                    |

## Configuration

| Variable                         | Default             | What                                                     |
| -------------------------------- | ------------------- | -------------------------------------------------------- |
| `CKB_NETWORK`                    | required            | Must be `testnet`; anything else stops the start         |
| `CKB_RPC_URL`                    | CCC's testnet list  | A testnet CKB node: https, or http on loopback           |
| `VOUCHER_WALLET_KEY_FILE`        | required            | The voucher wallet's key, 64 hex characters, mode 600    |
| `VOUCHER_STORE_FILE`             | required            | The voucher records (JSON), outside the repository       |
| `OPERATOR_TOKEN`                 | required            | Bearer token for issuing vouchers, 32 characters or more |
| `VOUCHER_CKB_RATE_...` (below)   | `100000`            | Price of one CKB in millionths of a US cent; simulated   |
| `REDEEM_CONFIRM_WAIT_SEC`        | `90`                | How long a redemption waits for the commit (1 to 600)    |
| `RESELLER_HOST`, `RESELLER_PORT` | `127.0.0.1`, `8090` | Where the kit listens                                    |
| `APP_ORIGIN`                     | none                | The app's origin, sent CORS headers on the public routes |

The rate variable's full name is `VOUCHER_CKB_RATE_MICRO_USD_CENTS_PER_CKB`.

The voucher wallet (the reseller's float) is a plain CKB key the kit holds; keep the file outside the repository and
readable by its owner only. The kit reads it once at start and never logs it.

## Routes

`POST /v1/vouchers` (operator, `Authorization: Bearer <OPERATOR_TOKEN>`): body
`{ "count": 3, "valueUsdCents": "50" }`, 1 to 100 codes of 1 to 10,000 US cents each (placeholder limits). Answers
`201` with `vouchers: [{ code, voucherId, valueUsdCents }]`. The codes appear in this answer only: the kit stores the
SHA-256 of each code's bytes, never the code.

`POST /v1/redeem`: body `{ "code": "PAYA-...", "address": "ckt1..." }`, the address of the user's node. The kit pays
the voucher's value converted to CKB (rounded up) plus the 100 CKB reserve a one-way channel keeps on the opener's side
and returns at close. Amounts in answers are strings of shannons.

| Status | Body                                                 | Meaning                                          |
| ------ | ---------------------------------------------------- | ------------------------------------------------ |
| `200`  | `status: "confirmed"`, `txHash`, amounts             | Committed on CKB                                 |
| `202`  | `status: "unconfirmed"`, `txHash`, amounts           | We can't confirm yet: retry, same code, address  |
| `400`  | `VOUCHER_FORMAT_INVALID`, `VOUCHER_CHECKSUM_INVALID` | Not a code, or a typing mistake                  |
| `400`  | `ADDRESS_INVALID`, `ADDRESS_NETWORK_MISMATCH`        | Not a testnet CKB address; code untouched        |
| `400`  | `BODY_INVALID`, `BODY_TOO_LARGE`                     | The request itself                               |
| `404`  | `VOUCHER_UNKNOWN`                                    | Not issued by this kit                           |
| `409`  | `VOUCHER_USED`, "This code was already used."        | Redeemed, or being redeemed, for another address |
| `503`  | `RATE_UNAVAILABLE`, `TRANSFER_UNAVAILABLE`           | Nothing was sent; code untouched                 |

`200` and `202` carry `rateSimulated`; `202` and `503` carry `Retry-After`.

A `202` with `error: "TRANSFER_NOT_CONFIRMED"` means the node dropped the transaction from its pool. The code stays
used and a retry sends the same transaction again; the kit never builds a second one for a code.

`GET /health` answers `{ "status": "ok", "network": "testnet", "rateSimulated": true }`.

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
- A voucher code is a bearer secret: until it is redeemed, anyone who reads it can redeem it.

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
SMOKE_TO_ADDRESS=<ckt1... address> SMOKE_VALUE_USD_CENTS=10 \
pnpm --filter @payasyouask/reseller smoke:redeem
```
