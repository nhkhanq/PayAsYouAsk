# @payasyouask/core

Shared rules of PayAsYouAsk, without I/O: amounts, prices, the L402 token format, voucher codes, payment checks and the
three outcomes of a polled operation. Used by the user app, the service and the reseller kit.

## Rules for this package

- No I/O: no network, no files, no clock (time is a parameter). Lint refuses `node:fs`, `node:http` and similar.
- No other workspace package.
- Amounts are `bigint` shannons; prices in money are integer US cents.
- Every refusal names its reason with a stable code, and has a test that asserts that code.

## Contents

| Module                       | What                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------- |
| `src/format-ckb.ts`          | Formats shannons as "12 CKB" or "1.5 CKB", exactly                           |
| `src/l402-token.ts`          | Mints and checks the single-use L402 token bound to one invoice              |
| `src/l402-header.ts`         | Writes the `WWW-Authenticate` challenge and checks the `Authorization` retry |
| `src/constant-time-equal.ts` | Compares secret bytes without leaking where they differ                      |
| `src/invoice-check.ts`       | Checks a decoded invoice against its quote                                   |
| `src/poll-outcome.ts`        | The three outcomes of a polled operation                                     |

## L402 tokens

With each invoice the service mints a token that grants exactly one request once the invoice is paid.

- **Token.** A versioned binary record written as lowercase hex: a 16-byte random identifier, the invoice's payment
  hash, the price in shannons, the output cap, the expiry and the model, followed by an HMAC-SHA-256 over all of it
  under the service's root key (at least 32 bytes). The caller supplies the identifier from a cryptographically
  secure random source, and the current time; the package reads no clock and draws no random numbers.
- **Challenge.** `WWW-Authenticate: L402 token="<token>", invoice="<invoice>"`.
- **Retry.** `Authorization: L402 <token>:<preimage>`, the preimage as 64 lowercase hex characters without `0x`.
- **Check.** `verifyL402Authorization` returns the grant or one refusal, checked in this order:

  | Code                      | Refused when                                                             |
  | ------------------------- | ------------------------------------------------------------------------ |
  | `TOKEN_MALFORMED`         | the header or the token is not in the shape above                        |
  | `TOKEN_SIGNATURE_INVALID` | the token was not minted with this root key, or any of its bytes changed |
  | `TOKEN_EXPIRED`           | the current time is at or past the token's expiry                        |
  | `PREIMAGE_MISMATCH`       | the SHA-256 of the preimage is not the token's payment hash              |
  | `TOKEN_REUSED`            | the caller reports the token's identifier as already used                |

  MACs and hashes are compared in constant time. Refusals and errors carry only a code and never a token, preimage,
  identifier or key. Arguments the caller got wrong (a short root key, an invalid time or field) throw an
  `L402InputError` with a code; nothing a client sends makes the check throw.

What this does not guarantee:

- The preimage check assumes the invoice was created with SHA-256 as its hash algorithm. Fiber's default hash is
  different, so the service must ask for SHA-256 when it creates the invoice.
- Single use is only as strong as the caller's record: the check is pure, so the service records each granted
  identifier with an atomic insert-if-absent and treats a conflict as `TOKEN_REUSED`.
- The expiry bounds the paid retry, not the payment: set it beyond the invoice's expiry plus the time a payment may
  take, or a user who paid can be refused.

## Invoice check

`checkInvoice({ invoice, quote, nowMs })` runs before every payment and returns an `InvoiceCheck`.
`invoice` is a `DecodedInvoice`: the node's `parse_invoice` result, converted by the caller to
`bigint` shannons, a creation time in milliseconds and an expiry in seconds. `quote` is an
`InvoiceQuote`, what the user was shown. Both name the network as a `FiberCurrency`. The result
is `{ ok: invoice }` or `{ refuse: code }`, where the code is an `InvoiceRefusalCode`, one of
`INVOICE_REFUSAL_CODES`. The first failure, in this order, is the one reported:

| Code                        | Refused when                                                |
| --------------------------- | ----------------------------------------------------------- |
| `INVOICE_CURRENCY_MISMATCH` | Another network, or paid in a token instead of CKB          |
| `INVOICE_AMOUNT_MISMATCH`   | Any amount other than the quote, or no amount               |
| `INVOICE_PAYEE_MISMATCH`    | Another node, or no node, as payee                          |
| `INVOICE_EXPIRED`           | Expired at `nowMs`, no expiry stated, or times out of range |

The amount must equal the quote exactly, lower as well as higher. A reseller's commission is not
part of the invoice: it is a routing fee the reseller keeps when it forwards the payment, paid on
top of the invoice and capped when the payment is sent.

Not guaranteed: an invoice accepted close to its expiry can still expire while the payment is in
flight, and the check does not verify the invoice's signature. The check throws `RangeError` only
when the quoted amount is not positive or `nowMs` is not a non-negative integer; nothing in the
invoice itself makes it throw.

## Poll outcomes

Every wait on a payment, an invoice or a channel ends in one of three outcomes, a `PollOutcome<T>`
(the values are `POLL_OUTCOMES`), each carrying `lastObserved`, the last value seen:

- `reached`: the awaited final state was observed.
- `failed`: a final failure was observed.
- `timeout`: the deadline passed with no final state. This means "we can't confirm yet", never a
  failure: the same invoice is checked again or retried, never replaced by a second one.
  `lastObserved` is `undefined` if nothing was observed.

`decidePollOutcome({ lastObserved, observation, nowMs, deadlineMs })` is one step of a polling
loop: it returns the outcome, or `undefined` to poll again. A known final state wins even when
observed past the deadline. The caller maps the polled system's own states to a `PollObservation`:
`reached`, `failed` or `pending`, or passes `undefined` when nothing was observed yet. It throws
`RangeError` when `nowMs` or `deadlineMs` is not finite, or when `observation` is `reached` or
`failed` but `lastObserved` is `undefined`.

## Run

```sh
pnpm --filter @payasyouask/core test
pnpm --filter @payasyouask/core typecheck
```
