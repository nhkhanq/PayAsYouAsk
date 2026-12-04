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

| Module                         | What                                                          |
| ------------------------------ | ------------------------------------------------------------- |
| `src/index.ts`                 | The public entry; empty until the RPC client arrives          |
| `src/package-manifest.test.ts` | Checks that dependencies are exact and know no UI or provider |

## Run

```sh
pnpm --filter @payasyouask/fiber test
pnpm --filter @payasyouask/fiber typecheck
```
