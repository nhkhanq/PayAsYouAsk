# @payasyouask/fiber

The Fiber adapter: a JSON-RPC client for `fnn` (service and reseller nodes) and a wrapper around the in-page node
(`@nervosnetwork/fiber-js`): start and restore, open a one-way channel, pay with an explicit fee cap (the node finds
the route), list and close channels cooperatively, and poll every operation to one of three outcomes (`reached`, `failed`, `timeout`).

## May depend on

- `@payasyouask/core`, and no other workspace package. Lint refuses the others.

## Must never

- Know about the user interface, the model providers or vouchers. Lint refuses `react`, `react-dom`, the model
  provider SDKs and any `@payasyouask/core` export whose name contains "voucher".
- Wait for an event: Fiber pushes none, so every operation is polled.
- Treat a `timeout` as a failure. It means "we can't confirm yet"; the same invoice is retried, never a new one. A
  payment counts as paid only when its status is `Success`.
- Log preimages, private keys, L402 tokens or full invoices.
- Use a Node-only API in code the in-page node runs.

## Contents

| Module                            | What                                                                        |
| --------------------------------- | --------------------------------------------------------------------------- |
| `src/index.ts`                    | The public entry                                                            |
| `src/fiber-rpc-client.ts`         | `createFiberRpcClient`: one typed, validated call per `fnn` 0.10.1 method   |
| `src/rpc-types.ts`                | Params and results, keyed as on the wire, every hex integer a `bigint`      |
| `src/rpc-transport.ts`            | JSON-RPC 2.0 over `fetch`, Biscuit bearer token, timeout, redacted logging  |
| `src/rpc-decode.ts`               | Validators for replies (hex integers, hashes, keys) and the hex encoder     |
| `src/rpc-error.ts`                | `FiberRpcError` and its stable codes                                        |
| `src/poll-until.ts`               | `pollUntil`: read at an interval until `reached`, `failed` or `timeout`     |
| `src/poll-states.ts`              | Which invoice, payment and channel states count as reached or failed        |
| `src/decoded-invoice.ts`          | `toDecodedInvoice`: a node invoice in the units `@payasyouask/core` checks  |
| `src/fixtures/fnn-0-10-1.ts`      | Replies recorded on a devnet `fnn` 0.10.1, or constructed and labelled so   |
| `src/smoke/invoice-smoke.ts`      | Creates, reads and cancels one invoice on a real node                       |
| `src/fiber-js-transport.ts`       | The same transport over fiber-js `invokeCommand`, errors coded and redacted |
| `src/in-page-node.ts`             | `startInPageNode`: start or restore, refuse a node whose storage was lost   |
| `src/user-channel.ts`             | `createUserChannelOps`: open one-way, pay, pin a route, list, close         |
| `src/external-funding.ts`         | Open a channel the user's wallet funds; submit once, or abandon the opening |
| `src/node-lifecycle.ts`           | `createNodeLifecycle`: keys, restore, reconnect, pause, one tracked payment |
| `src/smoke/user-channel-smoke.ts` | Open, pay three invoices, list and close against a real `fnn`               |
| `src/package-manifest.test.ts`    | Checks that dependencies are exact and know no UI or provider               |

## RPC client

```ts
const client = createFiberRpcClient({ url, authToken, timeoutMs: 10_000 });
const { invoice } = await client.newInvoice({
  amount: 100_000_000n,
  currency: "Fibt",
  hash_algorithm: "sha256",
  payment_preimage: preimage, // 32 random bytes as 0x hex, kept by the caller
});
const { status } = await client.getInvoice(invoice.data.payment_hash);
```

- Methods: `newInvoice` (normal and hold), `getInvoice`, `cancelInvoice`, `settleInvoice`, `listChannels`,
  `openChannel`, `openChannelWithExternalFunding`, `submitSignedFundingTx`, `abandonChannel`, `updateChannel`,
  `shutdownChannel`, `nodeInfo`, `graphChannels`, `connectPeer`, `listPeers`
  (connected peers only), `parseInvoice`, `sendPayment`, `getPayment`.
- Every reply is validated before it is returned; an unexpected shape throws `RPC_INVALID_RESPONSE` naming the field.
- `authToken` is a Biscuit token sent as `Authorization: Bearer`. It is refused over plain `http` to a host that is
  not loopback (`RPC_INSECURE_TRANSPORT`).
- `newInvoice` takes exactly one of `payment_preimage` (a normal invoice) or `payment_hash` (a hold invoice), so the
  caller always knows the payment hash before the node answers.
- Definite refusals: `RPC_ERROR`, `RPC_UNAUTHORIZED`, `RPC_INVALID_PARAMS`, `RPC_INSECURE_TRANSPORT`. The node did
  not act, or the call was never sent.
- Unknown outcome, "we can't confirm yet": `RPC_TIMEOUT`, `RPC_NETWORK`, `RPC_HTTP_STATUS`, `RPC_INVALID_RESPONSE`
  (`isOutcomeUnknown(error)`). The node may have acted. After a lost `newInvoice` reply, read the invoice with
  `getInvoice(payment_hash)` before anything else; never create a second invoice for the same use. Repeating
  `newInvoice` with the same preimage is refused with `invoice already exists`.
- Requests never follow an HTTP redirect, so a body that holds a preimage is sent to the configured URL only.
- An invoice in `Received` is held, not paid. Only `Paid` is.
- The optional `logger` receives the method, request id, duration and error code; never params, results, tokens,
  preimages or the node's error `data`.

## In-page node and the user's channel

- `startInPageNode({ fiber, config, keys, databasePrefix, startTimeoutMs, knownChannelIds })` takes a `Fiber`
  from the app (this package never imports fiber-js). It returns `started`, `timeout`, or `NODE_STORAGE_LOST` when a
  channel the app knew is missing: that node is stopped and never reconnects, since a peer force-closes the channels
  of a node that comes back with its old key and no state. The config must not list the reseller as a bootnode.
- `openOneWayChannel` connects the reseller and opens `{ one_way: true, public: false }`, then waits for the new
  channel's final id to reach `ChannelReady`. A ready channel that is not one-way from this node: `OPEN_NOT_ONE_WAY`.
- `pay` refuses, before any call, a quoted fee above `amount * maxFeeRatePerThousand / 1000`
  (`PAY_FEE_ABOVE_CAP`); checks the invoice (`INVOICE_*`); runs a dry run and refuses a fee above the quote
  (`PAY_FEE_ABOVE_QUOTE`); then sends `send_payment` with `max_fee_rate` and polls `get_payment`. The node's default
  cap is 5 per thousand, below a reseller's commission, so the caller always passes one. Pinned routes are not
  used: `send_payment_with_router` refuses fees above 0.5%. `no path found` is `wait: PAY_NO_ROUTE_YET` (not paid;
  retry the same invoice). A `timeout` is polled again with `waitForPayment(paymentHash)`, never sent twice.
- `closeChannel` is cooperative only, with the `close_script` the user names (secp256k1 per the RPC reference;
  a JoyID lock was also paid on testnet); `force` is never sent. It is `reached` only on `Closed` with the
  `COOPERATIVE` flag, the one close that pays the close script; any other `Closed` is `failed`, since the balance
  did not go there. A lost `shutdown_channel` reply is polled, not sent again. A `timeout` is polled again with
  `waitForClose(channelId)`, which never asks for a second close. Once the close is asked for, a failed
  listing is "can't confirm yet", so `closeChannel` throws only when `shutdown_channel` itself was refused.

- External funding (`createUserChannelOps` includes it): `openForExternalFunding` refuses below the minimum
  (`OPEN_BELOW_MINIMUM`), abandons this node's own stale bidirectional openings to the same peer (never a one-way
  or an accepted channel), connects the peer and opens a private channel with
  `open_channel_with_external_funding`. The wallet lock is both `funding_lock_script` and `shutdown_script`; fnn has
  no one-way option here, so the channel is bidirectional. The unsigned funding transaction is checked in shape and
  returned exactly as received, since its structure is frozen.
- `submitFunding` sends that transaction once with only `witnesses` replaced. Empty witnesses:
  `FUNDING_WITNESSES_MISSING`, nothing sent. A refusal with the opening gone is `FUNDING_REJECTED`; anything else,
  a lost reply included, is `submitted` (the funding may be on its way) and is never submitted again.
  `waitForFunding` then polls for `ChannelReady`. After a submit, fnn no longer lets the opening be abandoned.
- `abandonOpening` calls `abandon_channel` and polls the listing: an opening that is gone or `Closed` is `reached`,
  a funded channel is `failed`, and one still opening at the deadline is `timeout` ("can't confirm yet").

## Node lifecycle

`createNodeLifecycle({ createFiber, config, store, visibility, newDatabasePrefix, lockStore, ... })` runs the
in-page node for one page. The app passes in the `Fiber` factory, a key store, a visibility source and an optional
prefix lock; this package touches no browser API.

- First start: two 32-byte keys and a new storage prefix are created and **saved before the node starts**. If the
  save fails, the node never starts (`NODE_STORE_FAILED`).
- Later starts restore the same keys and prefix, so the node keeps its identity and channels. Every listed channel
  that is funded and not `Closed` is remembered (an opening not yet funded may be abandoned and vanish), so a
  wiped node is refused with `NODE_STORAGE_LOST` and never reconnects.
- With `lockStore`, the lock is taken before the keys are read, so two pages on a first visit never save two key
  pairs; a lock held by another page stops with `NODE_IN_OTHER_TAB`. It is released on `stop()` and whenever the
  start fails, times out or is refused.
- Phases: `starting`, then `connecting` (`connect_peer` to each channel peer, by its stored address or else by
  pubkey, until `list_peers` lists them all; a slow peer is dialled again, never an error), then `ready`. A node
  with no open channel goes straight to `ready`. While the page is hidden the phase is `paused`, and the connecting
  loop stops; on return it reconnects only the peers that are missing.
- Stopped outcomes: `NODE_STORE_FAILED`, `NODE_IN_OTHER_TAB`, `NODE_START_TIMEOUT`, `NODE_START_FAILED`,
  `NODE_STORAGE_LOST` (with `missingChannelIds`), and `NODE_STOPPED` after `stop()`.
- `pay` waits `NODE_NOT_READY` unless the phase is `ready`, and `PAYMENT_IN_FLIGHT` while the last payment has
  no outcome (it then polls that payment again). Neither sends anything. If `pay` throws, the payment stays
  `not-confirmed` (the send may have gone out); only the same invoice may be tried again. `stop()` ends every
  payment poll. The tracked payment is `confirming`,
  `not-confirmed`, `reached` or `failed`. A hidden page shows `not-confirmed` at once; on return the **same
  payment hash** is polled again, never paid again. Only a `get_payment` status `Failed` shows `failed`; a
  timeout, a hidden page or a read error stays `not-confirmed`.
- `getSnapshot()` returns the same object until something changes, for `useSyncExternalStore`. `start()` is
  idempotent: it starts one node however often it is called.

## Polling

```ts
const result = await pollUntil({
  read: async () => (await client.getInvoice(paymentHash)).status,
  observe: invoicePaidState,
  intervalMs: 1_000,
  timeoutMs: 60_000,
  signal, // optional AbortSignal
});
// result.outcome is "reached", "failed" or "timeout"; result.lastObserved is the last status read.
```

- The deadline is fixed when the poll starts; the last read happens at the deadline, never after it.
- `timeout` is neither success nor failure: "we can't confirm yet". Poll the same invoice or payment again.
- Unknown-outcome errors (`isOutcomeUnknown`) are retried until the deadline and keep the last value read. Any other
  error is rethrown unchanged at once. Pass `isTransientError` to classify errors from another reader.
- Aborting the signal rejects with its reason and stops further reads, also while a read is in flight.
- A channel wait must read with `listChannels({ include_closed: true })`: closed channels are left out by default,
  so without it a closing channel is never seen as `failed`, only as a `timeout`.
  `read: async () => (await client.listChannels({ include_closed: true })).find((c) => c.channel_id === id)`.
- `intervalMs` must be finite and above 0, `timeoutMs` finite and 0 or more (`RangeError` otherwise).

| Mapper                  | `reached`                | `failed`                 | `pending`                               |
| ----------------------- | ------------------------ | ------------------------ | --------------------------------------- |
| `invoicePaidState`      | `Paid`                   | `Cancelled`, `Expired`   | `Open`, `Received`                      |
| `invoiceHeldState`      | `Received`, `Paid`       | `Cancelled`, `Expired`   | `Open`                                  |
| `paymentSettledState`   | `Success`                | `Failed`                 | `Created`, `Inflight`                   |
| `channelReadyState`     | `ChannelReady`           | `ShuttingDown`, `Closed` | funding states, `Stale`, not listed yet |
| `channelClosedState`    | `Closed`                 | none                     | every other state, not listed           |
| `channelWithdrawnState` | `Closed` + `COOPERATIVE` | `Closed` without it      | every other state, not listed           |

## Run

```sh
pnpm --filter @payasyouask/fiber test
pnpm --filter @payasyouask/fiber typecheck
FIBER_RPC_URL=http://127.0.0.1:8227 FIBER_CURRENCY=Fibd pnpm --filter @payasyouask/fiber smoke:invoice
```

`smoke:invoice` also reads `FIBER_RPC_TOKEN` when the node requires one.

```sh
FIBER_RPC_URL=<payer> RESELLER_RPC_URL=<reseller> SERVICE_RPC_URL=<service> CKB_RPC_URL=<devnet ckb> \
  pnpm --filter @payasyouask/fiber smoke:user-channel
```

It opens a new one-way channel from the payer to the reseller, pays three invoices made on the service, lists
channels and closes the new channel cooperatively. It moves real (devnet) funds.
