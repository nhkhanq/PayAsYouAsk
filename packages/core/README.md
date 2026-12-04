# @payasyouask/core

Shared rules of PayAsYouAsk, without I/O: amounts, prices, the L402 token format, voucher codes, payment checks and the
three outcomes of a polled operation. Used by the user app, the service and the reseller kit.

## Rules for this package

- No I/O: no network, no files, no clock (time is a parameter). Lint refuses `node:fs`, `node:http` and similar.
- No other workspace package.
- Amounts are `bigint` shannons; prices in money are integer US cents.
- Every refusal names its reason with a stable code, and has a test that asserts that code.

## Contents

| Module              | What                                               |
| ------------------- | -------------------------------------------------- |
| `src/format-ckb.ts` | Formats shannons as "12 CKB" or "1.5 CKB", exactly |

## Run

```sh
pnpm --filter @payasyouask/core test
pnpm --filter @payasyouask/core typecheck
```
