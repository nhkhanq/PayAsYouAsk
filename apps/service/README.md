# @payasyouask/service

The PayAsYouAsk service: prices each use, answers requests with `402 Payment Required` (an invoice from the service's
Fiber node and an L402 token), serves the request once the preimage proves the payment, calls the model providers,
settles or cancels image payments on hold invoices, keeps prepaid credit where the browser cannot run a Fiber node, and
enforces free tries and daily budget caps.

## May depend on

- `@payasyouask/core` and `@payasyouask/fiber`.

## Must never

- Hold a user's channel key, or spend, freeze or redirect a user's channel balance. Only the user's node pays.
- Expose its node's RPC beyond localhost.
- Send a provider API key to a browser.
- Deliver a paid use before its payment is `Success` or its hold is settled. A timeout means "we can't confirm yet":
  the same invoice is checked again, never a new one.
- Import browser code. Lint refuses `react`, `react-dom`, `@payasyouask/web`, `@nervosnetwork/fiber-js` and the
  browser wallet connectors (`@ckb-ccc/connector-react`, `@ckb-ccc/connector`, `@ckb-ccc/ccc`, `@joyid/ckb`).
- Log preimages, private keys, L402 tokens, voucher codes, prompts, model outputs or full invoices.

## Contents

| Module                         | What                                                    |
| ------------------------------ | ------------------------------------------------------- |
| `src/package-manifest.test.ts` | Checks that dependencies are exact and stay server-side |

## Run

```sh
pnpm --filter @payasyouask/service test
pnpm --filter @payasyouask/service typecheck
```
