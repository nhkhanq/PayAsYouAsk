# @payasyouask/core

Shared rules of PayAsYouAsk, without I/O: amounts, prices, the F402 token format, voucher codes, payment checks and the
three outcomes of a polled operation. Used by the user app, the service and the reseller kit.

## Rules for this package

- No I/O: no network, no files, no clock (time is a parameter). Lint refuses `node:fs`, `node:http` and similar.
- No other workspace package.
- Amounts are `bigint` shannons; prices in money are integer US cents.
- Every refusal names its reason with a stable code, and has a test that asserts that code.

## Contents

| Module                       | What                                                                          |
| ---------------------------- | ----------------------------------------------------------------------------- |
| `src/format-ckb.ts`          | Formats shannons as "12 CKB" or "1.5 CKB", exactly                            |
| `src/f402-token.ts`          | Mints and checks the single-use F402 token bound to one invoice               |
| `src/f402-header.ts`         | Writes the `WWW-Authenticate` challenge and checks the `Authorization` retry  |
| `src/constant-time-equal.ts` | Compares secret bytes without leaking where they differ                       |
| `src/invoice-check.ts`       | Checks a decoded invoice against its quote                                    |
| `src/poll-outcome.ts`        | The three outcomes of a polled operation                                      |
| `src/price-conversion.ts`    | Converts US cents to shannons and adds the reseller's routing fee             |
| `src/key-backup.ts`          | Encrypts and restores a password-protected backup of the in-page node's keys  |
| `src/voucher-code.ts`        | Formats, generates and checks single-use voucher codes                        |
| `src/voucher-redemption.ts`  | The amount a redeemed voucher pays, its record id and the refusal codes       |
| `src/rate-quote.ts`          | Quotes a price from a rate reading: staleness, validity, invoice within quote |

## F402 tokens

With each invoice the service mints a token that grants exactly one request once the invoice is paid.

- **Token.** A versioned binary record written as lowercase hex: a 16-byte random identifier, the invoice's payment
  hash, the price in shannons, the output cap, the expiry and the model, followed by an HMAC-SHA-256 over all of it
  under the service's root key (at least 32 bytes). The caller supplies the identifier from a cryptographically
  secure random source, and the current time; the package reads no clock and draws no random numbers.
- **Challenge.** `WWW-Authenticate: F402 token="<token>", invoice="<invoice>"`.
- **Retry.** `Authorization: F402 <token>:<preimage>`, the preimage as 64 lowercase hex characters without `0x`.
- **Check.** `verifyF402Authorization` returns the grant or one refusal, checked in this order:

  | Code                      | Refused when                                                             |
  | ------------------------- | ------------------------------------------------------------------------ |
  | `TOKEN_MALFORMED`         | the header or the token is not in the shape above                        |
  | `TOKEN_SIGNATURE_INVALID` | the token was not minted with this root key, or any of its bytes changed |
  | `TOKEN_EXPIRED`           | the current time is at or past the token's expiry                        |
  | `PREIMAGE_MISMATCH`       | the SHA-256 of the preimage is not the token's payment hash              |
  | `TOKEN_REUSED`            | the caller reports the token's identifier as already used                |

  MACs and hashes are compared in constant time. Refusals and errors carry only a code and never a token, preimage,
  identifier or key. Arguments the caller got wrong (a short root key, an invalid time or field) throw an
  `F402InputError` with a code; nothing a client sends makes the check throw.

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

`decidePollOutcome({ observation, nowMs, deadlineMs })` is one step of a polling loop: it returns
the outcome, or `undefined` to poll again. The caller maps the polled system's own state to a
`PollObservation<T>`: `reached` or `failed` with the value seen, or `pending` with the value seen so
far, if any. A known final state wins even past the deadline, and a time that is not finite ends the
wait as a `timeout` instead of polling forever.

## Key backup

`encryptKeyBackup({ keys, password, salt, nonce })` turns the in-page node's two keys into a backup file, and
`decryptKeyBackup({ backup, password })` turns it back. The keys are the node key (the Fiber identity) and the CKB key,
each a 32-byte secp256k1 secret key. The backup never holds the node's database: a node restored from an old database
cannot safely use its channels.

- **Format, version 1.** 125 bytes: `PAYK` (4 bytes), the version `0x01`, a 16-byte salt, a 24-byte nonce, then both
  keys encrypted with XChaCha20-Poly1305 (64 bytes) and its 16-byte tag. The first 45 bytes are authenticated as
  associated data, so a change to any byte is detected.
- **Key derivation.** scrypt with N = 2^17, r = 8, p = 1 (128 MiB) over the UTF-8 bytes of the password in Unicode
  NFKC form. The parameters are fixed by the version and never read from the file, so a file cannot demand more memory
  or time. Both algorithms come from the audited `@noble/ciphers` and `@noble/hashes`.
- **Randomness.** The caller supplies the salt and the nonce from a cryptographically secure random source, new for
  every backup; the package draws no random numbers.
- **Restore.** `decryptKeyBackup` checks the format, the tag and both keys before it returns them, and replaces
  nothing. It returns `{ ok: { nodeKey, ckbKey } }` or one refusal:

  | Code                         | Refused when                                                         |
  | ---------------------------- | -------------------------------------------------------------------- |
  | `BACKUP_VERSION_UNSUPPORTED` | the file starts with `PAYK` but names a version other than 1         |
  | `BACKUP_UNREADABLE`          | wrong format or size, wrong password, a changed byte, or invalid key |

  A wrong password and a damaged file are deliberately the same refusal. Arguments the caller got wrong on encryption
  (an empty password, a salt or nonce of the wrong size, an invalid key) throw a `KeyBackupInputError` with a code.

What this does not guarantee:

- The backup is only as strong as the password; the package sets no password rules.
- Buffers the package creates for keys, the password and the derived key are overwritten after use, as a best effort.
  JavaScript cannot guarantee that no copy remains in memory.
- That the in-page node accepts any valid secp256k1 secret key as its node key and CKB key is assumed, not yet checked
  against the node itself.

## Price conversion

`quoteUse({ priceUsdCents, ckbRateMicroUsdCentsPerCkb, feeRatePpm })` turns a price into the amounts of one use, and
`convertUsdCentsToShannons` and `routingFeeShannons` are its two steps. All amounts are `bigint`; nothing is a
`number`.

- **Units.** The price is whole US cents. The rate is the price of one CKB in millionths of a US cent, so 0.7 US cent
  per CKB is `700_000n`. The fee rate is in parts per million (`Ppm`), the unit of Fiber's
  `tlc_fee_proportional_millionths`: `100_000n` is 10% and `1_000_000n` is 100%. 1 CKB is 100,000,000 shannons.
- **Rounding.** The price converts to shannons rounded up, so a quote never undercharges. The fee is
  `ceil(amount x feeRatePpm / 1,000,000)`, rounded up as Fiber's documentation describes.
- **Quote.** `priceShannons` is what the invoice asks, the amount `checkInvoice` expects. `feeShannons` is the
  reseller's routing fee, paid on top and never part of the invoice. `totalShannons` is their sum, what the user's
  node spends. Show amounts with `formatCkb`.
- **Refusals.** The result is `{ ok }` or `{ refuse: code }`, checked in this order:

  | Code                | Refused when                                               |
  | ------------------- | ---------------------------------------------------------- |
  | `PRICE_NOT_INTEGER` | the price is not a `bigint`                                |
  | `PRICE_NEGATIVE`    | the price is below zero                                    |
  | `RATE_MISSING`      | the caller passes no rate                                  |
  | `RATE_NOT_POSITIVE` | the rate is zero, negative or not a `bigint`               |
  | `FEE_RATE_INVALID`  | the fee rate is below 0, above 1,000,000 or not a `bigint` |
  | `AMOUNT_NEGATIVE`   | the amount given to `routingFeeShannons` is below zero     |

What this does not guarantee:

- The rate is the caller's. The package reads no clock and makes no network call, so a stale rate gives a stale quote;
  the caller decides how old a rate may be.
- The fee is computed by the documented formula. The node may charge one shannon more or less, so the fee may differ
  from the node's by one shannon.
- A zero price gives a zero quote, which `checkInvoice` does not accept as an invoice amount. A price that converts to
  less than the least amount a node can pay is not checked here.
- A quote only describes amounts. It moves no funds and does not raise the payment's `max_fee_rate` cap, which the
  caller sets when it pays.

## Voucher codes

`generateVoucherCode(randomBytes)` makes a single-use code, `formatVoucherCode(bytes)` writes 16 bytes as a code, and
`parseVoucherCode(input)` reads a typed code back to the same 16 bytes. Parsing is pure, so the app can refuse a typing
mistake before any request is sent.

- **Format.** `PAYA-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`: the prefix, then seven groups of four characters. The first 26
  characters carry the 128-bit payload (130 bits, the two spare bits always zero) and the last 2 are the checksum. The
  characters are Crockford base 32, `0123456789ABCDEFGHJKMNPQRSTVWXYZ`, which has no `I`, `L`, `O` or `U`.
- **Typing.** ASCII lower case, spaces, tabs, line breaks and missing dashes are accepted. `O` reads as `0`,
  and `I` and `L` read as `1`. Any other character, including `U`, is refused.
- **Checksum.** Give the 28 characters after the prefix the values 0 to 31 and the weights 1 to 28. A code is valid
  when the sum of value times weight is divisible by 37. Because 37 is prime and larger than any difference between two
  values, a change to one character always changes the sum, and so does a swap of two different adjacent characters
  (the sum changes by their difference). Both are refused wherever they occur.
- **Randomness.** The caller supplies the random source, `crypto.getRandomValues` in a browser or a service, and the
  package draws no random numbers. A source that returns other than 16 bytes, or a `formatVoucherCode` input of another
  length, throws a `VoucherInputError` with a code.
- **Refusals.** The result is `{ ok: bytes }` or `{ refuse: code }`. The shape is checked first, then the
  checksum, then the spare bits, so a code with set spare bits and a wrong checksum reports the checksum. A refusal
  carries only the code, never the input.

  | Code                       | Refused when                                                                              |
  | -------------------------- | ----------------------------------------------------------------------------------------- |
  | `VOUCHER_FORMAT_INVALID`   | not a string, wrong prefix or length, a character outside the alphabet, or spare bits set |
  | `VOUCHER_CHECKSUM_INVALID` | the characters are valid but the checksum does not hold                                   |

What this does not guarantee:

- The checksum catches typing mistakes, not guesses: a random wrong code of the right shape passes it about 1 time
  in 37. Only the 128 random bits make a code hard to guess, and only if the caller's random source is
  cryptographically secure.
- Two or more typos, or a swap of characters that are not adjacent, are caught only most of the time.
- A valid code proves nothing about the reseller's records. Single use, and whether the code was ever sold, is the
  reseller's record and not this package's. Until it is redeemed, anyone who reads the code can redeem it.

## Voucher redemption

`redemptionAmountShannons({ valueUsdCents, ckbRateMicroUsdCentsPerCkb })` is what the reseller pays on CKB to the
user's node for a voucher: the value converted with `convertUsdCentsToShannons` (rounded up, so the user is never
underpaid) plus `ONE_WAY_CHANNEL_RESERVE_SHANNONS`, the 100 CKB a one-way channel keeps on the opener's side and returns
to it when the channel closes. A value of 10 US cents at 0.1 US cent per CKB is 100 + 100 CKB.

`voucherRecordId(bytes)` is the SHA-256 of a code's 16 bytes as 64 lowercase hex characters, the key under which the
reseller stores a voucher without storing its code. Bytes of another length throw a `VoucherInputError`.

`VOUCHER_REDEEM_REFUSAL_CODES` are the refusals the reseller and the app share: `VOUCHER_FORMAT_INVALID`,
`VOUCHER_CHECKSUM_INVALID`, `VOUCHER_UNKNOWN`, `VOUCHER_USED`, `VOUCHER_EXPIRED` (a gift link past its expiry),
`ADDRESS_INVALID`, `ADDRESS_NETWORK_MISMATCH`.

| Code                         | Refused when                                 |
| ---------------------------- | -------------------------------------------- |
| `VOUCHER_VALUE_NOT_INTEGER`  | the value is not a `bigint`                  |
| `VOUCHER_VALUE_NOT_POSITIVE` | the value is zero or negative                |
| `RATE_MISSING`               | the caller passes no rate                    |
| `RATE_NOT_POSITIVE`          | the rate is zero, negative or not a `bigint` |

Not guaranteed: the user's node pays the fee of its channel-funding transaction from what it received, so the
spendable balance of the channel it opens can be slightly below the voucher's value.

## Rate quote

`buildRateQuote({ priceUsdCents, reading, feeRatePpm, nowMs, maxRateAgeMs, validitySec })` prices one use from a
`RateReading` (`{ ckbRateMicroUsdCentsPerCkb, observedAtMs }`) with `quoteUse`, and adds when the quote was issued and
`validUntilMs`. The caller supplies the reading and the clock.

- **Fresh.** `checkRateFresh` accepts a reading younger than `maxAgeMs`; a reading exactly that old, or dated in the
  future, is stale.
- **Valid.** `checkQuoteValid` accepts a quote until `validUntilMs`, not at it.
- **Within quote.** `checkInvoiceWithinQuote` refuses an invoice above `priceShannons`, or one whose amount the payer
  chooses. Equality with the quote stays `checkInvoice`'s rule.
- **Refusals.** `{ refuse: code }`: the codes of price conversion (`RATE_MISSING` and `RATE_NOT_POSITIVE` among them),
  and:

  | Code                  | Refused when                                                   |
  | --------------------- | -------------------------------------------------------------- |
  | `RATE_STALE`          | the reading is at or past `maxRateAgeMs`, or from the future   |
  | `QUOTE_EXPIRED`       | the current time is at or past the quote's `validUntilMs`      |
  | `INVOICE_ABOVE_QUOTE` | the invoice asks more than the quote, or lets the payer choose |

  A limit or a clock that is not a positive integer throws `RangeError`.

What this does not guarantee: where the rate comes from, and that it is the market's. A quote bounds what the service
asks, not what the routing fee turns out to be.

## Run

```sh
pnpm --filter @payasyouask/core test
pnpm --filter @payasyouask/core typecheck
```
