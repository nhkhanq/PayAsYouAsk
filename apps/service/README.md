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

| Module                          | What                                                                                   |
| ------------------------------- | -------------------------------------------------------------------------------------- |
| `src/main.ts`                   | Entry point: reads the configuration, starts the HTTP server                           |
| `src/config.ts`                 | Reads and validates the environment; a bad value stops the start                       |
| `src/logger.ts`                 | JSON log lines with every secret value redacted                                        |
| `src/node-probe.ts`             | Asks the Fiber node for `node_info`: reachable, unreachable or unknown                 |
| `src/server.ts`                 | HTTP server: health, chat and image routes, a request id per response                  |
| `src/l402-gate.ts`              | Issues the `402` challenge and serves a paid token once                                |
| `src/invoice-node.ts`           | SHA-256 invoices and hold invoices on the service's node: create, read, settle, cancel |
| `src/image-jobs.ts`             | Image holds: watch, generate, settle on delivery, cancel otherwise                     |
| `src/image-generator.ts`        | Image generator interface and the simulated generator                                  |
| `src/quote.ts`                  | Price in US cents and output cap per model (placeholder table, simulated prices)       |
| `src/quote-book.ts`             | Quotes each model from the cached rate: price, fee estimate, validity                  |
| `src/rate-source.ts`            | Rate source interface, fallback chain with the last good reading, a fake for tests     |
| `src/http-rate-source.ts`       | Reads a USD price per CKB from a JSON answer, with a timeout; failures give no reading |
| `src/used-tokens.ts`            | Tokens claimed or served, in memory                                                    |
| `src/pending-challenges.ts`     | Challenges already issued per `Idempotency-Key`, in memory                             |
| `src/smoke/l402-smoke.ts`       | Devnet test: one real payment unlocks exactly one request                              |
| `src/smoke/image-hold-smoke.ts` | Devnet test: a delivered image is charged, a failed one is not                         |
| `src/package-manifest.test.ts`  | Checks that dependencies are exact and stay server-side                                |

## Configuration

Read from the environment only, once at start. A missing or malformed value stops the process with a message that names
the variable, never its value.

| Variable                                                  | Required | What                                                                                            |
| --------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------- |
| `FIBER_RPC_URL`                                           | Yes      | `http` or `https` URL of the service's own Fiber node RPC                                       |
| `FIBER_CURRENCY`                                          | Yes      | Invoice currency of the node's network: `Fibb`, `Fibt` or `Fibd`                                |
| `L402_ROOT_KEY`                                           | Yes      | Key that signs L402 tokens: lowercase hex, at least 32 bytes                                    |
| `FIBER_RPC_TOKEN`                                         | No       | Bearer token for the node RPC, needed only when it is not on localhost                          |
| `PROVIDER_<NAME>_API_KEY`                                 | No       | API key of one model provider; any number of them                                               |
| `SERVICE_HOST`                                            | No       | Address to listen on, default `127.0.0.1`                                                       |
| `SERVICE_PORT`                                            | No       | Port to listen on, an integer from 1 to 65535, default `8080`                                   |
| `IMAGE_HOLD_LIMIT_SEC`                                    | No       | Longest an image payment is held, an integer from 180 to 3600, default `600`                    |
| `RATE_SOURCE_URL`                                         | No       | `http` or `https` URL that answers JSON with the USD price of one CKB; with `RATE_SOURCE_FIELD` |
| `RATE_SOURCE_FIELD`                                       | With URL | Dotted path of that price in the answer, such as `ckb.usd`                                      |
| `RATE_FALLBACK_SOURCE_URL` / `RATE_FALLBACK_SOURCE_FIELD` | No       | The same for a fallback, tried when the first gives no usable reading                           |
| `RATE_STALE_AFTER_SEC`                                    | No       | A rate this old or older is refused, 10 to 86400, default `120`                                 |
| `RATE_REFRESH_SEC`                                        | No       | How often the rate is read, 5 to 3600, default `30`, smaller than `RATE_STALE_AFTER_SEC`        |
| `QUOTE_VALID_SEC`                                         | No       | How long a quote is valid, 5 to 3600, default `60`                                              |
| `RESELLER_FEE_PPM`                                        | No       | Reseller routing fee shown on a quote, 0 to 1000000 parts per million, default `100000`         |

`FIBER_RPC_URL` may not carry a username or password. When `FIBER_RPC_TOKEN` is set, it must use `https` unless its
host is loopback (`localhost`, `127.x.x.x`, `[::1]`), so the token never travels in clear.

`L402_ROOT_KEY`, `FIBER_RPC_TOKEN` and every provider key are secrets: they are redacted from every log line.

## Health

`GET /health` answers `200 {"service":"ok","node":"reachable"}` when the node answers, and `503` with `"node"` set to
`"unreachable"` (no connection, an HTTP error or a reply that is not JSON-RPC) or `"unknown"` (no answer in time: we
can't confirm yet).

## Chat: `POST /v1/chat`

Body: JSON `{"model": string, "prompt": string}`, at most 16 KiB.

1. Without `Authorization`, the answer is `402` with `WWW-Authenticate: L402 token="<token>", invoice="<invoice>"` and
   `{"error":"PAYMENT_REQUIRED","priceShannons","feeShannons","totalShannons","validUntilMs"}` (amounts as strings). The invoice is for exactly the quoted price, created with
   SHA-256 so that its preimage proves payment; the invoice expires after 600 s, the token after 3,600 s. Send an
   `Idempotency-Key` header (1 to 128 of `A-Z a-z 0-9 _ -`): the same key and body get the same challenge until the
   token expires, never a second invoice.
2. Pay the invoice. Once the payment is `Success`, retry with `Authorization: L402 <token>:<preimage>` (64 lowercase
   hex, no `0x`). The service checks the token, `sha256(preimage)` against the payment hash, and that its node reports
   the invoice `Paid`, then serves the request once.

The reply is simulated (`{"model", "reply", "simulated": true}`) until the model providers are connected. Prices are a
placeholder: `test-model` at 1 US cent, output capped at 1,024 tokens; it is converted to CKB at the current rate.

## Quotes: `GET /v1/quotes`

Returns `{"simulated": true, "quotes": [...]}`, one entry per model, or one entry with `?model=<name>`. Each entry has
`model`, `priceUsdCents`, `priceShannons` (what the invoice asks), `feeShannons`, `totalShannons`, `rate` (micro US
cents per CKB), all as strings, and `quotedAtMs` and `validUntilMs`. `feeShannons` is an estimate of the reseller's
routing fee from `RESELLER_FEE_PPM`, paid on top of the invoice by the payer's node; the service never receives it.

An unknown model is `404 MODEL_UNKNOWN`. A rate older than `RATE_STALE_AFTER_SEC` (or none yet) is `503 RATE_STALE` (or
`RATE_MISSING`) with `Retry-After`: the service refuses to quote on it. The invoice of a challenge asks exactly the quote
issued in the same call, and is refused if the node reports a larger amount.

`validUntilMs` is only the window in which a quote can be issued against. The service does not enforce
`QUOTE_EXPIRED` once an invoice exists: a chat invoice stays payable at the quoted price for 600 s and an image hold invoice for 120 s, so the
price a user was shown cannot go up after the invoice is issued.

A reading's timestamp is the time it was fetched, not a time the source reports, so a source that serves an old value
looks fresh. The source must be one whose answer is current. A source answer larger than 64 KiB, or one that redirects,
gives no reading.

A retry with the same `Idempotency-Key` after "we can't confirm the invoice yet" (`INVOICE_UNCONFIRMED`) gets the same
invoice, the same amount and the quote it was first issued from, even if the rate has gone stale in between: the
answer then carries that quote's original `validUntilMs`, which may already be past, and no new quote is made. Only a
new request on a stale rate is refused with `RATE_STALE`, and it creates no invoice.

The rate is read from `RATE_SOURCE_URL`, then `RATE_FALLBACK_SOURCE_URL`; the last good reading is kept until it is
stale. With no source configured the service uses a simulated fixed rate of 0.1 US cent per CKB and says so in its log.
No live price source has been called from this repository's tests.

| Status | `error`                   | Meaning                                                              |
| ------ | ------------------------- | -------------------------------------------------------------------- |
| 400    | `BODY_INVALID`            | Not JSON, or `model` or `prompt` is not a string                     |
| 400    | `BODY_TOO_LARGE`          | Body over 16 KiB                                                     |
| 400    | `MODEL_UNKNOWN`           | No price for this model; no invoice was created                      |
| 400    | `IDEMPOTENCY_KEY_INVALID` | The `Idempotency-Key` header is malformed                            |
| 400    | `IDEMPOTENCY_KEY_REUSED`  | The key was used with another body                                   |
| 401    | `TOKEN_MALFORMED`         | `Authorization` is not `L402 <token>:<preimage>`                     |
| 401    | `TOKEN_SIGNATURE_INVALID` | The token was not issued by this service, or was changed             |
| 401    | `TOKEN_EXPIRED`           | The token has expired                                                |
| 401    | `PREIMAGE_MISMATCH`       | The preimage does not hash to the token's payment hash               |
| 401    | `TOKEN_REUSED`            | The token was already served (or is being served right now)          |
| 401    | `TOKEN_MODEL_MISMATCH`    | The token was issued for another model                               |
| 401    | `INVOICE_NOT_PAID`        | The node reports the invoice `Cancelled` or `Expired`                |
| 503    | `PAYMENT_UNCONFIRMED`     | We can't confirm the payment yet: retry the same token               |
| 503    | `INVOICE_UNCONFIRMED`     | We can't confirm the invoice was created yet: retry the same request |
| 503    | `SERVICE_BUSY`            | Too many pending challenges: retry later                             |
| 503    | `RATE_STALE`              | The rate is too old to quote: retry shortly; no invoice was created  |
| 503    | `RATE_MISSING`            | No rate has been read yet: retry shortly; no invoice was created     |
| 502    | `INVOICE_ABOVE_QUOTE`     | The node's invoice asks more than the quote; it was not handed out   |

A `503` carries `Retry-After` and is never a failure: retry the same token or the same `Idempotency-Key`, never ask for
a new invoice. A refusal never comes with a new invoice.

What is not guaranteed:

- Used tokens are kept in memory. **A restart forgets them, so a token served before the restart can be served again
  until it expires** (at most 3,600 s after it was issued).
- If serving fails after the payment, the token is released and stays retryable until it expires. A crash between the
  answer and its delivery can therefore serve one payment twice.
- The token binds the model, output cap, price and payment hash, not the prompt.

## Images: `POST /v1/images`

Body: JSON `{"model": string, "prompt": string}`, at most 16 KiB; `Idempotency-Key` as for chat. An image is paid with
a **hold invoice**: the payment reaches the service's node but is not completed until the service settles it.

1. The answer is `402` with the same `WWW-Authenticate` header as chat and
   `{"error":"PAYMENT_REQUIRED","priceShannons":"<amount>","paymentHash":"<64 hex>"}`. The invoice expires after 120 s.
2. Pay the invoice. While the image is generated the payment stays `Inflight` on your node.
3. Poll `GET /v1/images/<paymentHash>`: `{"status": ...}` with `awaiting_payment`, `generating`, `delivered`,
   `not_charged` (with `"reason"`) or `unconfirmed` (a settle or cancel reply was lost: we can't confirm yet, the
   service retries the same call; poll again). Unknown hash: `404 JOB_UNKNOWN`.
4. On delivery the service settles: your payment becomes `Success` and `get_payment` returns the preimage. Fetch
   `GET /v1/images/<paymentHash>/content` with `Authorization: L402 <token>:<preimage>`; it can be fetched again until
   the token expires and is charged once.

The service cancels the hold, so the payment becomes `Failed` and the amount stays in your channel, when generation
fails (`GENERATION_FAILED`, also for an empty image or a type other than PNG, JPEG or WebP), the provider refuses the
prompt (`CONTENT_REFUSED`), or `IMAGE_HOLD_LIMIT_SEC` passes first (`HOLD_LIMIT_REACHED`; the generation is aborted
and a late image is discarded). An invoice never paid ends `not_charged` with `INVOICE_EXPIRED`. At most 100 image
payments are in progress at once; beyond that `503 SERVICE_BUSY`.

Content errors: `401` with the L402 codes above or `TOKEN_JOB_MISMATCH` (token for another image), `404 JOB_UNKNOWN`,
`409 IMAGE_NOT_DELIVERED`.

Images are simulated (a fixed 1x1 PNG, marked `"simulated": true` in the status and `x-simulated: true` on the
download) until the providers are connected; an image token is refused on `/v1/chat` (`TOKEN_MODEL_MISMATCH`); `test-image-model` is priced at a
placeholder 2 CKB.

What is not guaranteed:

- The service holds the preimage, so "charged only on delivery" rests on the service's code, not on the protocol.
- Jobs and preimages are kept in memory. **A restart during a hold leaves the payment held until it expires on the
  network** (hours), when it fails back to the payer; the service cannot settle or cancel it after the restart.
- A crash between the settle and the download can leave an image paid but not downloadable.
- Which channel carries a hold is chosen by the payer's route, not by the service.

## Devnet test

Makes **one real payment** from a payer node to the service's node over a channel that must already be open and ready;
it opens, changes and settles nothing else. With no ready channel it says so and skips the payment.

```sh
FIBER_RPC_URL=http://127.0.0.1:<service port> PAYER_RPC_URL=http://127.0.0.1:<payer port> \
  FIBER_CURRENCY=Fibd pnpm --filter @payasyouask/service smoke:l402
```

It checks: `402` with an invoice for the quoted amount; a wrong preimage refused `PREIMAGE_MISMATCH`; after `Success`,
`sha256(preimage)` equals the payment hash, the request is served (`200`) and the same token is refused `TOKEN_REUSED`;
a cancelled, unpaid invoice never unlocks. Each line prints `PASS` or `FAIL`.

`smoke:image-hold` (same variables) makes **two real hold payments** over a ready channel and changes no channel: the
first image is delivered (payer `Success`, `sha256(preimage)` equals the hash, invoice `Paid`, image served); the
second generation fails (payer `Failed`, invoice `Cancelled`, `not_charged`, channel balance unchanged, no TLC left).

## Run

```sh
pnpm --filter @payasyouask/service start
pnpm --filter @payasyouask/service test
pnpm --filter @payasyouask/service typecheck
```
