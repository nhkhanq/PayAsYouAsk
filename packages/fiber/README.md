# @payasyouask/fiber

The Fiber adapter: a JSON-RPC client for `fnn` (service and reseller nodes) and a wrapper around the in-page node
(`@nervosnetwork/fiber-js`): start and restore, open a one-way channel, pay with a pinned route and an explicit fee
cap, list and close channels, and poll every operation to one of three outcomes (`reached`, `failed`, `timeout`).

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

| Module                         | What                                                                       |
| ------------------------------ | -------------------------------------------------------------------------- |
| `src/index.ts`                 | The public entry                                                           |
| `src/fiber-rpc-client.ts`      | `createFiberRpcClient`: one typed, validated call per `fnn` 0.10.1 method  |
| `src/rpc-types.ts`             | Params and results, keyed as on the wire, every hex integer a `bigint`     |
| `src/rpc-transport.ts`         | JSON-RPC 2.0 over `fetch`, Biscuit bearer token, timeout, redacted logging |
| `src/rpc-decode.ts`            | Validators for replies (hex integers, hashes, keys) and the hex encoder    |
| `src/rpc-error.ts`             | `FiberRpcError` and its stable codes                                       |
| `src/poll-until.ts`            | `pollUntil`: read at an interval until `reached`, `failed` or `timeout`    |
| `src/poll-states.ts`           | Which invoice, payment and channel states count as reached or failed       |
| `src/decoded-invoice.ts`       | `toDecodedInvoice`: a node invoice in the units `@payasyouask/core` checks |
| `src/fixtures/fnn-0-10-1.ts`   | Replies recorded on a devnet `fnn` 0.10.1, or constructed and labelled so  |
| `src/smoke/invoice-smoke.ts`   | Creates, reads and cancels one invoice on a real node                      |
| `src/package-manifest.test.ts` | Checks that dependencies are exact and know no UI or provider              |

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
  `openChannel`, `updateChannel`, `shutdownChannel`, `nodeInfo`, `graphChannels`.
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

| Mapper                | `reached`          | `failed`                 | `pending`                               |
| --------------------- | ------------------ | ------------------------ | --------------------------------------- |
| `invoicePaidState`    | `Paid`             | `Cancelled`, `Expired`   | `Open`, `Received`                      |
| `invoiceHeldState`    | `Received`, `Paid` | `Cancelled`, `Expired`   | `Open`                                  |
| `paymentSettledState` | `Success`          | `Failed`                 | `Created`, `Inflight`                   |
| `channelReadyState`   | `ChannelReady`     | `ShuttingDown`, `Closed` | funding states, `Stale`, not listed yet |

## Run

```sh
pnpm --filter @payasyouask/fiber test
pnpm --filter @payasyouask/fiber typecheck
FIBER_RPC_URL=http://127.0.0.1:8227 FIBER_CURRENCY=Fibd pnpm --filter @payasyouask/fiber smoke:invoice
```

`smoke:invoice` also reads `FIBER_RPC_TOKEN` when the node requires one.
