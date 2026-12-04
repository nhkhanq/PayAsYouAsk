# @payasyouask/reseller

The reseller kit, run beside a reseller's Fiber node: issues single-use voucher codes; on redemption sends the
voucher's CKB on layer 1 to the user's in-page node, which then opens a one-way channel to the reseller; shows vouchers
sold, open channels, routing fees earned and float; closes spent or idle channels and opens new channels to the
service.

## May depend on

- `@payasyouask/core` and `@payasyouask/fiber`.

## Must never

- Hold a user's keys, or spend, freeze or redirect a user's channel balance. The reseller forwards payments and keeps
  only its routing fee.
- Expose its node's RPC beyond localhost.
- Import browser code. Lint refuses `react`, `react-dom`, `@payasyouask/web`, `@nervosnetwork/fiber-js` and the
  browser wallet connectors (`@ckb-ccc/connector-react`, `@ckb-ccc/connector`, `@ckb-ccc/ccc`, `@joyid/ckb`).
- Log voucher codes, preimages, private keys or full invoices.

## Contents

| Module                         | What                                                    |
| ------------------------------ | ------------------------------------------------------- |
| `src/package-manifest.test.ts` | Checks that dependencies are exact and stay server-side |

## Run

```sh
pnpm --filter @payasyouask/reseller test
pnpm --filter @payasyouask/reseller typecheck
```
