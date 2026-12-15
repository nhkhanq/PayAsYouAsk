# @payasyouask/service

The PayAsYouAsk service: prices each use, answers requests with `402 Payment Required` (an invoice from the service's
Fiber node and an F402 token), serves the request once the preimage proves the payment, calls the model providers,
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
- Log preimages, private keys, F402 tokens, voucher codes, credit keys, prompts, model outputs or full invoices.

## Contents

| Module                                        | What                                                                                         |
| --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `src/main.ts`                                 | Entry point: reads the configuration, starts the HTTP server                                 |
| `src/config.ts`                               | Reads and validates the environment; a bad value stops the start                             |
| `src/logging/logger.ts`                       | JSON log lines with every secret value redacted                                              |
| `src/payments/node-probe.ts`                  | Asks the Fiber node for `node_info`: reachable, unreachable or unknown                       |
| `src/http/server.ts`                          | HTTP server: health, chat, image and tool routes, a request id per response                  |
| `src/payments/f402-gate.ts`                   | Issues the `402` challenge and serves a paid token once                                      |
| `src/payments/invoice-node.ts`                | SHA-256 invoices and hold invoices on the service's node: create, read, settle, cancel       |
| `src/media/image-jobs.ts`                     | Image holds: watch, generate, settle on delivery, cancel otherwise                           |
| `src/chat/chat-provider.ts`                   | Chat provider interface, its error codes and the simulated provider                          |
| `src/chat/openai-compatible-chat-provider.ts` | Streams one answer from an OpenAI-format chat completions endpoint over `fetch`              |
| `src/chat/chat-gateway.ts`                    | Model to provider, retries before the first delta, the local output cap                      |
| `src/chat/chat-models.ts`                     | Chat models: provider, model id, price and output cap; which are offered                     |
| `src/chat/moderation.ts`                      | Moderation interface and the OpenAI-format `/moderations` check over `fetch`                 |
| `src/media/image-generator.ts`                | Image generator interface and the simulated generator                                        |
| `src/media/openrouter-video-generator.ts`     | Submits a video job, polls it, downloads and checks the MP4                                  |
| `src/media/video-models.ts`                   | Video models: provider id, clip length, size, sound and price                                |
| `src/payments/channel-routes.ts`              | Per reseller, which of its channels to the service carries chat and which carries holds      |
| `src/pricing/quote.ts`                        | Price in millionths of a US dollar and output cap per model (simulated placeholders)         |
| `src/pricing/quote-book.ts`                   | Quotes each model from the cached rate: price, fee estimate, validity                        |
| `src/pricing/rate-source.ts`                  | Rate source interface, fallback chain with the last good reading, a fake for tests           |
| `src/pricing/http-rate-source.ts`             | Reads a USD price per CKB from a JSON answer, with a timeout; failures give no reading       |
| `src/usage/usage-ledger.ts`                   | Daily uses per model, free tries per device, reservations, caps (in memory)                  |
| `src/usage/usage-store.ts`                    | Saves and loads the usage counts as one JSON file, written atomically                        |
| `src/usage/usage-writer.ts`                   | Saves the counts in the background: changes within a second in one write, one at a time      |
| `src/http/operator-view.ts`                   | The operator's report of uses per model per day                                              |
| `src/payments/used-tokens.ts`                 | Tokens claimed or served; served ones saved to a JSON file until they expire                 |
| `src/storage/share-store.ts`                  | Shared apps: size cap, expiry, a limit per client per hour, one file each written atomically |
| `src/payments/pending-challenges.ts`          | Challenges already issued per `Idempotency-Key`, in memory                                   |
| `src/credit/credit-ledger.ts`                 | Prepaid credit per account: balances, pending top-ups, held uses, history (in memory)        |
| `src/credit/credit-store.ts`                  | Saves and loads the credit as one JSON file, synced and written atomically                   |
| `src/credit/credit-topups.ts`                 | Issues a top-up invoice under the cap and credits it once the node reports it `Paid`         |
| `src/credit/credit-spender.ts`                | Charges one use to credit at its table price, only once it is served                         |
| `src/tools/tools.ts`                          | Paid tools for agents: input checks before the charge, the call once paid                    |
| `src/tools/safe-fetch.ts`                     | Fetches a public page only: every address checked, redirects followed by hand                |
| `src/tools/page-text.ts`                      | The readable text and title of a fetched page                                                |
| `smoke/f402-smoke.ts`                         | Devnet test: one real payment unlocks exactly one request                                    |
| `smoke/image-hold-smoke.ts`                   | Real-node test: holds pinned to the hold channel; delivered, failed and stuck images         |
| `smoke/chat-provider-smoke.ts`                | Manual test against the real provider: a streamed answer and a cut at a small cap            |
| `smoke/video-provider-smoke.ts`               | Manual test: one real clip and what the provider billed                                      |
| `test/package-manifest.test.ts`               | Checks that dependencies are exact and stay server-side                                      |

## Configuration

Read from the environment only, once at start. A missing or malformed value stops the process with a message that names
the variable, never its value.

| Variable                                                  | Required | What                                                                                                                                 |
| --------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `FIBER_RPC_URL`                                           | Yes      | `http` or `https` URL of the service's own Fiber node RPC                                                                            |
| `FIBER_CURRENCY`                                          | Yes      | Invoice currency of the node's network: `Fibb`, `Fibt` or `Fibd`                                                                     |
| `F402_ROOT_KEY`                                           | Yes      | Key that signs F402 tokens: lowercase hex, at least 32 bytes. Its former name `L402_ROOT_KEY` is still read when this one is not set |
| `FIBER_RPC_TOKEN`                                         | No       | Bearer token for the node RPC, needed only when it is not on localhost                                                               |
| `PROVIDER_<NAME>_API_KEY`                                 | No       | API key of one model provider; any number of them. `PROVIDER_OPENROUTER_API_KEY` turns on the OpenRouter models                      |
| `GEMINI_API_KEYS`                                         | No       | Google API keys, comma-separated: Gemini models are answered by Google first (Gemini direct)                                         |
| `PRICE_MARKUP_PERCENT`                                    | No       | Added to a provider model's cost at its caps to set its price, 0 to 300, default `20`                                                |
| `SERVICE_HOST`                                            | No       | Address to listen on, default `127.0.0.1`                                                                                            |
| `SERVICE_PORT`                                            | No       | Port to listen on, an integer from 1 to 65535, default `8080`                                                                        |
| `IMAGE_HOLD_LIMIT_SEC`                                    | No       | Longest an image payment is held, an integer from 180 to 3600, default `600`                                                         |
| `RATE_SOURCE_URL`                                         | No       | `http` or `https` URL that answers JSON with the USD price of one CKB; with `RATE_SOURCE_FIELD`                                      |
| `RATE_SOURCE_FIELD`                                       | With URL | Dotted path of that price in the answer, such as `ckb.usd`                                                                           |
| `RATE_FALLBACK_SOURCE_URL` / `RATE_FALLBACK_SOURCE_FIELD` | No       | The same for a fallback, tried when the first gives no usable reading                                                                |
| `RATE_STALE_AFTER_SEC`                                    | No       | A rate this old or older is refused, 10 to 86400, default `120`                                                                      |
| `RATE_REFRESH_SEC`                                        | No       | How often the rate is read, 5 to 3600, default `30`, smaller than `RATE_STALE_AFTER_SEC`                                             |
| `QUOTE_VALID_SEC`                                         | No       | How long a quote is valid, 5 to 3600, default `60`                                                                                   |
| `RESELLER_FEE_PPM`                                        | No       | Reseller routing fee shown on a quote, 0 to 1000000 parts per million, default `100000`                                              |
| `FREE_TRIES_PER_DEVICE_PER_DAY`                           | No       | Free tries per device per UTC day, default `5`                                                                                       |
| `FREE_TRY_DAILY_CAP`                                      | No       | Free tries across all devices per day, default `200` (placeholder)                                                                   |
| `FREE_TRY_MODEL`                                          | No       | The only model a free try may use, default the first offered chat model (`claude-haiku-5.5`, or `test-model` without a key)          |
| `MODEL_DAILY_CAP`                                         | No       | Uses per model per day, default `500` (placeholder)                                                                                  |
| `MODEL_DAILY_CAPS`                                        | No       | Per-model overrides, `model:count,model:count`                                                                                       |
| `VIDEO_DAILY_CAP`                                         | No       | Videos per video model per day unless `MODEL_DAILY_CAPS` names it, default `10`                                                      |
| `TOOL_DAILY_CAP`                                          | No       | Paid calls per tool per day, counted apart from chat and images (in memory), default `1000`; `0` takes the tools off sale            |
| `GLOBAL_DAILY_CAP`                                        | No       | Uses per day over all models, default `1000` (placeholder)                                                                           |
| `USAGE_FILE`                                              | No       | Where the usage counts are saved, default `data/usage.json`                                                                          |
| `USED_TOKENS_FILE`                                        | No       | Where served tokens are saved until they expire, default `data/used-tokens.json`                                                     |
| `CREDIT_CAP_USD_CENTS`                                    | No       | Most credit one account may hold, 1 to 100000 US cents, default `1000` (placeholder for one large voucher)                           |
| `CREDIT_FILE`                                             | No       | Where prepaid credit is saved, default `data/credit.json`; an unreadable file stops the start (`CREDIT_FILE_CORRUPT`)                |
| `SHARE_DIR`                                               | No       | Where shared apps are kept, one JSON file each, default `data/shares`; each expires after 7 days                                     |
| `CREDIT_UNPAID_TOPUPS_PER_CLIENT`                         | No       | Unpaid top-ups one client address may hold at once, 1 or more, default `20`                                                          |
| `CREDIT_UNPAID_TOPUPS_MAX`                                | No       | Unpaid top-ups held at once over all clients, 1 or more, default `10000`                                                             |
| `OPERATOR_TOKEN`                                          | No       | At least 32 characters; without it the operator route does not exist                                                                 |
| `UNPAID_CHALLENGES_PER_CLIENT`                            | No       | Unpaid challenges one client address may hold at once, 1 or more, default `10`                                                       |
| `CLIENT_ADDRESS_HEADER`                                   | No       | Header a trusted proxy sets to the caller's address, such as `X-Forwarded-For` or `Forwarded`; unset, the TCP peer                   |
| `MODERATION_PROVIDER`                                     | No       | Provider whose key checks each prompt before any charge, such as `openai`; unset, none is checked                                    |
| `MODERATION_BASE_URL`                                     | No       | `https` OpenAI-format base URL of that provider, default `https://api.openai.com/v1`                                                 |

`FIBER_RPC_URL` may not carry a username or password. When `FIBER_RPC_TOKEN` is set, it must use `https` unless its
host is loopback (`localhost`, `127.x.x.x`, `[::1]`), so the token never travels in clear.

Counts and caps are whole numbers from 0 to 1,000,000; `0` refuses everything for that cap. A cap counts uses (one chat
message or one image), not money.

`F402_ROOT_KEY`, `OPERATOR_TOKEN`, `FIBER_RPC_TOKEN` and every provider key are secrets: they are redacted from every log line.

Every response carries `X-Content-Type-Options: nosniff` and no CORS header: a browser page on another origin cannot
read any answer, and a preflight (`OPTIONS`) gets `404`.

## Health

`GET /health` answers `200 {"service":"ok","node":"reachable"}` when the node answers, and `503` with `"node"` set to
`"unreachable"` (no connection, an HTTP error or a reply that is not JSON-RPC) or `"unknown"` (no answer in time: we
can't confirm yet).

## Moderation

With `MODERATION_PROVIDER` set, every chat and image prompt is checked before any invoice, hold, free try or
credit. A request paid with an F402 token is not checked again: its prompt was checked before its challenge.

- Refused: `422` with `{"error":"CONTENT_REFUSED","category","message"}`. `category` is one of `sexual`, `hate`,
  `harassment`, `self-harm`, `violence`, `illicit` or `other`; the prompt is never repeated. Nothing is charged.
- Not checked (the provider failed, gave an unreadable answer or took over 10 s): `503` with
  `{"error":"MODERATION_UNAVAILABLE"}` and `Retry-After`. Nothing is charged; send the request again.

An image refused by its generator after payment has its hold cancelled (`not_charged`, `CONTENT_REFUSED`).

## Chat: `POST /v1/chat`

Body: JSON `{"model": string, "prompt": string}`, at most 16 KiB.

1. Without `Authorization`, the answer is `402` with `WWW-Authenticate: F402 token="<token>", invoice="<invoice>"` and
   `{"error":"PAYMENT_REQUIRED","priceShannons","feeShannons","totalShannons","validUntilMs"}` (amounts as strings). The invoice is for exactly the quoted price, created with
   SHA-256 so that its preimage proves payment; the invoice expires after 600 s, the token after 3,600 s. Send an
   `Idempotency-Key` header (1 to 128 of `A-Z a-z 0-9 _ -`): the same key and body get the same challenge until the
   token expires, never a second invoice.
2. Pay the invoice. Once the payment is `Success`, retry with `Authorization: F402 <token>:<preimage>` (64 lowercase
   hex, no `0x`). The service checks the token, `sha256(preimage)` against the payment hash, and that its node reports
   the invoice `Paid`, then serves the request once. The scheme's former name, `L402`, is still accepted here, so a
   client written before the rename keeps working.

The answer streams back as JSON lines (`Content-Type: application/x-ndjson`): one `{"delta": "..."}` per piece of text,
then `{"done": true, "model": "...", "finishReason": "stop" | "length"}`. `length` means the answer reached the model's
output cap; to read on, send a new, separately paid request whose prompt asks to continue (the service keeps no history).
A simulated answer carries `"simulated": true` in its last line and the header `X-Simulated: true`.

Models, priced in US dollars and converted to CKB at the current rate:

| Model                   | Answered by                                                  | Price (20% markup) | Output cap   | Offered when                         |
| ----------------------- | ------------------------------------------------------------ | ------------------ | ------------ | ------------------------------------ |
| `test-model`            | The simulated provider (a fixed answer)                      | 1 US cent          | 1,024 tokens | No provider key is set               |
| `claude-haiku-5.5`      | OpenRouter, `anthropic/claude-haiku-5.5`, reasoning off      | 0.12 US cent       | 1,024 tokens | `PROVIDER_OPENROUTER_API_KEY` is set |
| `deepseek-v4.1-flash`   | OpenRouter, `deepseek/deepseek-v4.1-flash`, reasoning off    | 0.1 US cent        | 1,024 tokens | `PROVIDER_OPENROUTER_API_KEY` is set |
| `gpt-5.6-luna`          | OpenRouter, `openai/gpt-5.6-luna`, reasoning off             | 0.25 US cent       | 1,024 tokens | `PROVIDER_OPENROUTER_API_KEY` is set |
| `gemini-3.8-flash`      | OpenRouter, `google/gemini-3.8-flash`, minimal reasoning     | 0.92 US cent       | 1,024 tokens | `PROVIDER_OPENROUTER_API_KEY` is set |
| `gemini-3.5-flash-lite` | OpenRouter, `google/gemini-3.5-flash-lite`, reasoning unset  | 0.46 US cent       | 1,024 tokens | `PROVIDER_OPENROUTER_API_KEY` is set |
| `gpt-5.6-terra`         | OpenRouter, `openai/gpt-5.6-terra`, reasoning off            | 2.48 US cents      | 1,024 tokens | `PROVIDER_OPENROUTER_API_KEY` is set |
| `claude-sonnet-5.5`     | OpenRouter, `anthropic/claude-sonnet-5.5`, minimal reasoning | 2.23 US cents      | 1,024 tokens | `PROVIDER_OPENROUTER_API_KEY` is set |

A provider model's price is what the provider charges for the most one use can cost, a prompt of `PROMPT_MAX_BYTES`
(4,096 UTF-8 bytes; a token covers at least one byte, and 64 tokens are allowed for the message template, an
estimate) and an answer at the output cap, plus
`PRICE_MARKUP_PERCENT`, rounded up to a hundredth of a cent. A shorter use costs the provider less, never more, so no
use is sold below its cost. The provider prices are those OpenRouter listed on 2026-12-12; a change on their side is
not followed until the table in `src/chat/chat-models.ts` is updated. A prompt above the cap is refused with
`400 PROMPT_TOO_LONG` before any invoice, hold, free try or credit.

### Gemini direct

With `GEMINI_API_KEYS` set, every offered Gemini model (an OpenRouter id `google/gemini-*`, Gemma excluded) is
answered by Google's OpenAI-compatible endpoint (`https://generativelanguage.googleapis.com/v1beta/openai`) under the
same name and price, which saves OpenRouter's fee on credit purchases. The models are still offered only with
`PROVIDER_OPENROUTER_API_KEY`, which also serves as the fallback.

- Each key is tried in order, then OpenRouter. A use moves on only while nothing has been written, so it is never
  answered twice. A key that answers 429 (quota spent), 5xx or nothing within 10 s is left out for that model for
  5 minutes; a refusal (400, 401, 404) is not.
- Google reports token counts, not a cost: a use is priced at the listed price from `total_tokens - prompt_tokens`
  as output, since `completion_tokens` leaves out thinking, and logged as `gemini direct use`. A free-tier key is
  billed nothing. This cost is never counted against the OpenRouter credit.
- Thinking counts against `max_tokens`, so `reasoning_effort` is kept low: `low` for `gemini-3.8-flash` (it
  refuses `minimal`), no field for the lite models (they refuse `none`), otherwise `none` where OpenRouter's
  setting turns reasoning off and `low` where it asks for minimal.
- On a free-tier key, Google may use prompts to improve its products, and Pro and image models have a quota of 0.
  Quotas are counted per Google Cloud project, not per key.

The output cap is bound in the token when the price is quoted: a paid request gets the cap it paid for, even if the
table changes. It is sent to the provider, and the service itself stops forwarding at 8 UTF-16 code units per token of
the cap, aborting the provider call. The token cap itself is enforced by the provider; the service's cut-off is a
character backstop, so an answer the provider does not cap stops at that many characters, not at an exact token count.

When the provider fails (a network error, a timeout, HTTP 408, 409, 429 or 5xx, or a malformed stream) before the first
delta, the service tries again within the same request, up to three attempts, 0.5 s then 1.5 s apart. A request the
provider rejects (another 4xx) is not tried again. Then:

- **Nothing was sent yet:** `503 {"error":"ANSWER_UNAVAILABLE"}` with `Retry-After: 2`. The token is still unused:
  send the same request with the same `Authorization` until the token expires.
- **Part of the answer was sent:** the stream ends with the line `{"error":"ANSWER_INTERRUPTED"}`. The token is still
  unused, and the same `Authorization` gets a whole new answer.
- If the client disconnects, the provider call is aborted and the token stays unused.

The service keeps no prompt and no answer once a request ends, and its log lines carry request ids, payment hashes,
codes and counts only. Provider keys are sent to the provider only, never in a response; error bodies from the provider
are never read or relayed.

What is not guaranteed about answers:

- The quality and the content of an answer are the model provider's.
- A token whose answer fails stays usable until it expires, so a client that keeps disconnecting can start many
  answers, at the service's cost, on one payment. Each such case is logged as `answer interrupted` with its payment
  hash.
- The provider's stream format and its max-tokens field are confirmed by `smoke:chat`, not by the tests, which use a
  stub provider; the local cap bounds an answer either way.

## Quotes: `GET /v1/quotes`

Returns `{"simulated": <boolean>, "quotes": [...]}`, one entry per model, or one entry with `?model=<name>`;
`simulated` is true while a simulated model is offered. Each entry has
`model`, `kind` (`chat` or `image`), `priceUsdMicros` (millionths of a US dollar: 1,200 is 0.12 cent), `priceShannons` (what the invoice asks), `feeShannons`, `totalShannons`, `rate` (micro US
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

| Status | `error`                   | Meaning                                                                          |
| ------ | ------------------------- | -------------------------------------------------------------------------------- |
| 400    | `BODY_INVALID`            | Not JSON, or `model` or `prompt` is not a string                                 |
| 400    | `BODY_TOO_LARGE`          | Body over 16 KiB                                                                 |
| 400    | `MODEL_UNKNOWN`           | No price for this model; no invoice was created                                  |
| 400    | `IDEMPOTENCY_KEY_INVALID` | The `Idempotency-Key` header is malformed                                        |
| 400    | `IDEMPOTENCY_KEY_REUSED`  | The key was used with another body                                               |
| 400    | `FREE_TRY_DEVICE_INVALID` | `Free-Try-Device` is not 22 to 64 of `A-Z a-z 0-9 _ -`                           |
| 429    | `TOO_MANY_UNPAID`         | This client holds too many unpaid challenges; no invoice, resumes at `resumesAt` |
| 503    | `MODEL_CAP_REACHED`       | The model's daily cap is reached; no invoice, resumes at `resumesAt`             |
| 503    | `DAILY_CAP_REACHED`       | The global daily cap is reached; no invoice, resumes at `resumesAt`              |
| 401    | `TOKEN_MALFORMED`         | `Authorization` is not `F402 <token>:<preimage>`                                 |
| 401    | `TOKEN_SIGNATURE_INVALID` | The token was not issued by this service, or was changed                         |
| 401    | `TOKEN_EXPIRED`           | The token has expired                                                            |
| 401    | `PREIMAGE_MISMATCH`       | The preimage does not hash to the token's payment hash                           |
| 401    | `TOKEN_REUSED`            | The token was already served (or is being served right now)                      |
| 401    | `TOKEN_MODEL_MISMATCH`    | The token was issued for another model                                           |
| 401    | `INVOICE_NOT_PAID`        | The node reports the invoice `Cancelled` or `Expired`                            |
| 503    | `PAYMENT_UNCONFIRMED`     | We can't confirm the payment yet: retry the same token                           |
| 503    | `INVOICE_UNCONFIRMED`     | We can't confirm the invoice was created yet: retry the same request             |
| 503    | `SERVICE_BUSY`            | Too many pending challenges: retry later                                         |
| 503    | `RATE_STALE`              | The rate is too old to quote: retry shortly; no invoice was created              |
| 503    | `RATE_MISSING`            | No rate has been read yet: retry shortly; no invoice was created                 |
| 502    | `INVOICE_ABOVE_QUOTE`     | The node's invoice asks more than the quote; it was not handed out               |

A `503` carries `Retry-After` and is never a failure: retry the same token or the same `Idempotency-Key`, never ask for
a new invoice. A refusal never comes with a new invoice.

What is not guaranteed:

- Served tokens are saved to `USED_TOKENS_FILE` in the background (within one second, a temp file then a rename) and
  written once more on `SIGTERM` or `SIGINT`, so a token served before a restart is refused `TOKEN_REUSED` after it.
  **A crash (not a normal stop) can lose about the last second: a token served then can be served once more until it
  expires** (at most 3,600 s after it was issued). A missing file starts empty; an unreadable or malformed one stops
  the start with `USED_TOKENS_FILE_CORRUPT`. If the file cannot be written, paid uses are still served, the failure
  is logged once and the write retried every second; a stop whose last write fails exits with code 1.
- If serving fails after the payment, the token is released and stays retryable until it expires. A crash between the
  answer and its delivery can therefore serve one payment twice.
- The token binds the model, output cap, price and payment hash, not the prompt.

## Free tries and caps

Simulated: the caps are placeholders until real model prices are set.

- **Free tries.** A chat request without `Authorization` and with `Free-Try-Device: <id>` (22 to 64 of `A-Z a-z 0-9 _ -`,
  a random id the app makes once and keeps) is a free try: five per device per UTC day, on `FREE_TRY_MODEL` only, which
  must be an offered chat model (checked at start: a provider model needs its provider key). The service keeps only an
  HMAC of the id, never the id. A served try streams its answer as a paid one does, with `X-Free-Tries-Remaining`. A
  free try that fails before any text is sent (`503 ANSWER_UNAVAILABLE`) is given back; one cut after part of its
  answer was sent (a stream ending with `ANSWER_INTERRUPTED`) counts as used.
  A malformed id gets `400 FREE_TRY_DEVICE_INVALID`.
- **When a try is not free.** The sixth try of the day (`429 FREE_TRIES_EXHAUSTED`), a try once the free tries of all
  devices are used (`429 FREE_TRY_POOL_EXHAUSTED`), each with `Retry-After` and `resumesAt` (the next UTC midnight),
  or a model other than `FREE_TRY_MODEL` (`400 FREE_TRY_MODEL_ONLY`) is refused with a message; nothing was charged and
  no invoice or cap unit is taken.
- **Paying when a try is not free.** A request that also sends `Pay-If-Not-Free: 1` gets the usual `402` paid challenge
  in those cases instead, so the person can pay right away. It carries `X-Free-Try-Refused` (the code above) and, unless
  the model was the reason, `X-Free-Tries-Reset-At`. Nothing is charged until the person pays that invoice. The app
  sends the header only once the person has chosen to pay: a paid challenge holds a cap unit.
- **Retrying a free try.** A malformed `Idempotency-Key` gets `400 IDEMPOTENCY_KEY_INVALID`, on a free try as on a paid
  request. With a valid one, a retry of a served free try within 600 s gets `409 FREE_TRY_ALREADY_SERVED` and takes
  no second try (the service keeps no copy of the answer to send again); the same key with another body gets `400 IDEMPOTENCY_KEY_REUSED`. A try that was not free and,
  with `Pay-If-Not-Free: 1`, became a paid challenge is kept too: the retry gets that same challenge back, never a free
  try, even if the pool has freed up since. Any other refusal, or a try that failed, is decided again on the retry.
- **Caps.** A new request over the cap of its model (`503 MODEL_CAP_REACHED`) or over the global cap
  (`503 DAILY_CAP_REACHED`) is refused before any invoice, with `Retry-After` and `resumesAt` (the next UTC midnight).
  A unit is reserved when the invoice is issued and counted when the use is served (an image: when it is delivered; it
  is given back when not charged). A unit is held while its invoice can be paid, counted from when the invoice is
  issued (600 s for chat; 120 s plus a minute for an image, then, once the hold is paid, until the hold limit plus a
  minute). An invoice issued late by a retry, after its first unit lapsed, is handed out only if the cap and the
  client's limit still allow. A refused invoice gives its unit back at once. A request whose invoice was handed out is
  never refused after payment, even when its unit has lapsed. A unit counts against the UTC day it was reserved on, and
  so does its use when paid, so each day's caps hold and reset at midnight.
- **Unpaid challenges per client.** One client may hold at most `UNPAID_CHALLENGES_PER_CLIENT` unpaid challenges (chat
  and images together). Past that, `429 TOO_MANY_UNPAID` with `Retry-After` and `resumesAt` (when its oldest unpaid
  challenge lapses); other clients are not affected and nothing was charged. A challenge counts until it is paid: a
  paid chat token whose serving failed, or a paid image still being generated, no longer counts. A client is the TCP peer, or the last value of `CLIENT_ADDRESS_HEADER` when a trusted proxy
  sets it (if that header is missing, the peer, and one warning is logged; without it, a loopback or private peer, most
  likely a proxy, also logs one warning). With `CLIENT_ADDRESS_HEADER=Forwarded`, the `for=` of its last element is used (quoted or not, `for=192.0.2.60:51000`,
  `for="[2001:db8::1]:4711"`). An IPv4 address counts without any port, an IPv6 address by its /64, the block one
  subscriber usually holds. A value that names no IP address (`for=unknown`, an obfuscated name) is counted as given,
  so every caller sharing it shares one limit, and logs one warning without the value. It is held in memory only while a challenge is unpaid, never saved, logged or
  shown.
- **Operator view.** `GET /operator/spending?days=1..31` (default 7) with `Authorization: Bearer <OPERATOR_TOKEN>`
  shows paid and free uses per model per day and today's caps: for each, `used`, `reserved` (held by unpaid
  challenges) and `remaining` (`cap - used - reserved`). It answers `404` when `OPERATOR_TOKEN` is not set and
  `401 OPERATOR_TOKEN_INVALID` for a wrong or missing token. It shows no device data.
- **Restart.** Counts are saved to `USAGE_FILE` in the background (a temp file, then a rename) and survive a restart:
  changes within one second go into one write, one write runs at a time, and a request never waits for the disk. On
  `SIGTERM` or `SIGINT` the service stops taking requests and gives running ones up to 5 s to finish. It then cancels
  every image hold not yet decided (`not_charged`, `SERVICE_STOPPING`: the payer's funds return now) and waits up to
  10 s for holds already being settled or cancelled to reach a final status. Last, it writes what is not saved yet (for
  at most 5 s) and exits: with code 1, and an error logged, if that write did not succeed. A failing write is logged
  once, retried every second, and its recovery is logged. A missing file starts empty. An unreadable or malformed file
  stops the start with `USAGE_FILE_CORRUPT`: move it away on purpose rather than silently lifting every cap.

What is not guaranteed:

- A client that makes a new device id on every call gets fresh free tries. The free-try cap of the day, the model cap
  and the global cap bound the damage; they do not stop it.
- Challenges that are never paid hold their cap unit until their invoice expires (600 s for chat, the hold limit for an
  image). The per-client limit stops one address from filling a cap; many addresses together still can, for that long.
- People behind one shared address (an office network, a carrier's NAT) share one limit of unpaid challenges.
- Behind a proxy, `CLIENT_ADDRESS_HEADER` must name a header that proxy sets: without it every caller shares the
  proxy's address and one limit, and with a header no proxy sets a client can pick any address it likes.
- Reservations are in memory: after a restart, invoices issued before it are still served and may take a day's count
  slightly over a cap. So may a use paid after its unit lapsed.
- A crash (not a normal stop) can lose up to about one second of counts, the changes not yet written.
- If the usage file cannot be written, a paid use is still served and counted in memory, and the write is retried every
  second; a free try that would be given answers `503 SERVICE_BUSY` until a write succeeds again (a device with none
  left is still told so).
- A free try is answered before it reaches the disk: a crash within that second gives it back.
- A request still running 5 s after a stop is cut off; if it was paid, its use may be missing from the counts.
- Images live in memory. A delivered image not yet downloaded is lost at a stop or a crash, though it was charged. A
  hold whose settle or cancel does not reach a final status within 10 s of a stop is left to the node: if the settle
  went through, the payer is charged for an image the service no longer has.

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
   `GET /v1/images/<paymentHash>/content` with `Authorization: F402 <token>:<preimage>`; it can be fetched again until
   the token expires and is charged once.

The service cancels the hold, so the payment becomes `Failed` and the amount stays in your channel, when generation
fails (`GENERATION_FAILED`, also for an empty image or a type other than PNG, JPEG or WebP), the provider refuses the
prompt (`CONTENT_REFUSED`), `IMAGE_HOLD_LIMIT_SEC` passes first (`HOLD_LIMIT_REACHED`; the generation is aborted
and a late image is discarded), or the service stops first (`SERVICE_STOPPING`). An invoice never paid ends `not_charged` with `INVOICE_EXPIRED`. At most 100 image
payments are in progress at once; beyond that `503 SERVICE_BUSY`.

`POST /v1/images` also answers `503 MODEL_CAP_REACHED` or `503 DAILY_CAP_REACHED` before any hold invoice, as for chat.

Content errors: `401` with the F402 codes above or `TOKEN_JOB_MISMATCH` (token for another image), `404 JOB_UNKNOWN`,
`409 IMAGE_NOT_DELIVERED`.

An image token is refused on `/v1/chat` (`TOKEN_MODEL_MISMATCH`). Image models:

| Model              | Made by                                                           | Price (20% markup) | Offered when                         |
| ------------------ | ----------------------------------------------------------------- | ------------------ | ------------------------------------ |
| `test-image-model` | The simulated generator (a fixed 1x1 PNG)                         | 4 US cents         | No provider key is set               |
| `flux-3-klein`     | OpenRouter Images API, `black-forest-labs/flux-3-image-klein`, 1K | 1.08 US cents      | `PROVIDER_OPENROUTER_API_KEY` is set |
| `flux-3`           | OpenRouter Images API, `black-forest-labs/flux-3-image`, 1K, PNG  | 5.76 US cents      | `PROVIDER_OPENROUTER_API_KEY` is set |

A simulated image is marked `"simulated": true` in the status and `x-simulated: true` on the download. A provider image
is asked at a fixed resolution, so each costs the provider the per-image price OpenRouter listed on 2026-12-12 ($0.009
and $0.048); its price is that cost plus `PRICE_MARKUP_PERCENT`. What the provider billed is logged as
`image provider cost` for each image. Any provider error, an answer that is not a JPEG, PNG or WebP, or one above
16 MiB is `GENERATION_FAILED`: the hold is cancelled. OpenRouter does not document how it reports a refused prompt,
so a provider refusal also ends as `GENERATION_FAILED`, not `CONTENT_REFUSED`.

What is not guaranteed:

- The service holds the preimage, so "charged only on delivery" rests on the service's code, not on the protocol.
- Jobs and preimages are kept in memory. **A restart during a hold leaves the payment held until it expires on the
  network** (hours), when it fails back to the payer; the service cannot settle or cancel it after the restart.
- A crash between the settle and the download can leave an image paid but not downloadable.
- Which channel carries a hold is chosen by the payer's route, not by the service: a hold uses the hold channel of
  `GET /v1/routes` only when the payer pins it there. Whether a forwarding reseller always forwards on the channel the
  route names, rather than another channel to the service, is checked by the test below, not promised.
- A hold the service forgets is released by the network when its TLCs expire. A direct hold asks for a final expiry of
  160 minutes, the shortest fnn accepts for a hold invoice. A hold routed through a reseller needs a final expiry of at
  least the reseller's `tlc_expiry_delta` (240 minutes by default; measured on fnn 0.10.1, which refuses a shorter one
  with "route hop incoming_tlc_expiry is too small"), and the payer's own TLC adds that delta again: the user's
  worst-case hold is then about 8 hours (480 minutes) rather than 160 minutes. If fnn still refuses the route, it is
  built with fnn's default final expiry, and a forgotten routed hold could last about 24 hours or more.

### Videos

A video is sold on the same path as an image: `POST /v1/images` with a video model, the same hold invoice, the same
status polls, and `GET /v1/images/<paymentHash>/content` returns `video/mp4`. The hold is settled only once the clip
has been downloaded and checked to be an MP4; any failure, refusal or `IMAGE_HOLD_LIMIT_SEC` passing first cancels
it. `GET /v1/quotes` marks a video model with `"media": "video"` and its length in `"videoSeconds"`; its `kind`
stays `"image"`, so older clients treat it as an image model. Videos are listed after the image models.

| Model             | Made by                                                  | Clip                   | Price (20% markup) |
| ----------------- | -------------------------------------------------------- | ---------------------- | ------------------ |
| `grok-video-lite` | OpenRouter Video API, `x-ai/grok-imagine-video-1.5-lite` | 4 s, 480p, 16:9        | 9.6 US cents       |
| `veo-3.1-lite`    | OpenRouter Video API, `google/veo-3.1-lite`              | 4 s, 720p, 16:9, sound | 24 US cents        |
| `veo-3.1-fast`    | OpenRouter Video API, `google/veo-3.1-fast`              | 4 s, 720p, 16:9, sound | 48 US cents        |

They are offered only when `PROVIDER_OPENROUTER_API_KEY` is set and prices are not simulated; there is no simulated
video. Each clip is asked at a fixed length, size and sound, so it costs the per-second price OpenRouter listed on
2026-12-14 times its length; the model catalog never takes these off sale. The service submits a job, polls it every
10 s (five failed polls in a row end it), and downloads at most 64 MiB. What the provider billed is logged as
`video provider cost`; a clip billed above its cost takes that model off sale until a restart. Each video model has
its own daily cap (`VIDEO_DAILY_CAP`).

What is not guaranteed, beyond the image list above:

- A clip takes from about 30 seconds to several minutes. If `IMAGE_HOLD_LIMIT_SEC` passes first the hold is cancelled
  and the user is not charged, but OpenRouter may still bill the service for the aborted job.
- OpenRouter does not document a refusal code; a failed job whose error mentions moderation or safety ends as
  `CONTENT_REFUSED`, any other as `GENERATION_FAILED`.

## Tools for agents: `/v1/tools`

Small tools an AI agent pays for per call over F402, as it pays for a chat answer. Each tool is sold under its own name
with its own gate: a tool's token never buys a chat use, nor a chat token a tool call (`TOKEN_MODEL_MISMATCH`).

`GET /v1/tools` lists each tool: `name`, `description`, `inputSchema` (JSON Schema), and its quote as in
`GET /v1/quotes` with `"kind": "tool"` (`model` is the name the token is bound to).

`POST /v1/tools/<name>` with the input as a JSON object, at most 16 KiB; `Idempotency-Key` as for chat.

1. The input is checked first: `400 INPUT_INVALID`, `URL_INVALID`, `URL_NOT_ALLOWED` or `HOST_UNKNOWN`, each with a
   `message` ending "Not charged.", and no invoice. An unknown tool is `404 TOOL_UNKNOWN`.
2. Without `Authorization`: `402` with the F402 challenge and the price, as for chat.
3. With `Authorization: F402 <token>:<preimage>`: the call runs once, `200 {"tool", "paymentHash", "output"}`. A
   token is served once (`401 TOKEN_REUSED` after). If the call fails on the service's side, `503 TOOL_UNAVAILABLE`
   with `Retry-After`: the same `Authorization` is served on a retry and not charged twice.

| Tool             | Input           | Output                                                            | Price                       |
| ---------------- | --------------- | ----------------------------------------------------------------- | --------------------------- |
| `fetch-page`     | `url`           | `url` (after redirects), `status`, `contentType`, `title`, `text` | 0.1 US cent                 |
| `summarize-page` | `url`, `focus`? | `url`, `status`, `model`, `title`, `summary`                      | One use of the model + 0.1¢ |
| `ckb-price`      | none            | `usdPerCkb` (8 decimals), `observedAt`, `simulated`?              | 0.05 US cent                |

- `fetch-page` takes http and https on the default ports only, with no credentials in the URL. The name must resolve
  only to public addresses: private, loopback, link-local, shared (100.64/10), documentation, multicast and reserved
  ranges, IPv4-mapped and NAT64 addresses are refused, before the charge and again when the connection is made, so a
  name cannot resolve to a private address after the check. At most three redirects, each checked the same way; 10 s;
  2 MiB read (gzip, deflate and br decoded); the text is cut at 20,000 characters (`truncated: true`).
- `summarize-page` uses the free-try model (`FREE_TRY_MODEL`), priced at one use of it plus a fetch; it reads only as
  much of the page as fits that model's prompt cap (4 KiB for a usual model). The page is given to the model as data,
  and the model is told to ignore instructions in it; that is asked, not enforced. It is not offered when the free-try
  model has no price.
- Tool calls have caps of their own (`TOOL_DAILY_CAP` per tool, and that times the number of tools for all), counted
  in memory: a restart starts them again. They also hold the unpaid-challenge limit per client.

What is not guaranteed:

- **A page that fails is a paid call.** What can be checked before the charge is refused there; a page that is down,
  times out, redirects to a private address or sends an unknown encoding after the payment is answered `200` with
  `error` (`PAGE_UNREACHABLE`, `PAGE_TIMEOUT`, `ADDRESS_NOT_ALLOWED`, `TOO_MANY_REDIRECTS`, `ENCODING_UNSUPPORTED`,
  `NOT_TEXT`). On the paid retry the name is not resolved again before the call: a host that stopped resolving is such
  a failure, not a refusal of a call already paid.
- The token is bound to the tool, not to its input: a paid token buys one call of that tool with the input sent then.
- The page text is the page's own content and may hold instructions aimed at an agent; an agent should treat it as
  data.
- Tool calls are not sold for prepaid credit.

## Prepaid credit: `/v1/credit`

Where a browser cannot run a Fiber node (iPhone), a voucher can be redeemed to **credit held by PayAsYouAsk**, valued in
US dollars: a voucher adds whole cents, and a use deducts its price in millionths of a dollar. It is the only place the service holds value for a user: bought explicitly, labelled as held by PayAsYouAsk
in every answer (`"heldBy": "PayAsYouAsk"`, header `X-Credit-Held-By: PayAsYouAsk`), and capped at
`CREDIT_CAP_USD_CENTS`. Converting credit back to CKB is not offered.

The device makes a random 32-byte **credit key** once and keeps it; it is sent as 43 unpadded base64url characters in
`Authorization: Credit <creditKey>`. The account id is the SHA-256 of the key as 64 lowercase hex characters. The
service stores account ids only. A reseller knows the account id, so it can add credit but never spend it.

A voucher becomes credit when the reseller's node pays a top-up invoice to the service's node:

1. `POST /v1/credit/topups` with `{"accountId": "<64 hex>", "valueUsdCents": "<digits>", "redemptionId": "<64 hex>"}`.
   The answer is `201 {"paymentHash", "invoice", "amountShannons", "valueUsdCents", "heldBy"}`: a normal invoice for
   the value at the current rate, with no routing fee (the reseller is the service's direct peer), expiring after
   600 s. It is saved before it is answered. The same `redemptionId` always gets the same invoice.
2. The reseller pays it, then sends `POST /v1/credit/topups/<paymentHash>/confirm`. The service reads its own invoice:
   only `Paid` credits, once per payment hash, saved before the answer
   `200 {"status": "credited", "balanceUsdMicros", "heldBy"}`. A paid top-up is credited even if it lifts the credit
   above the cap.

Redemption is all or nothing. When balance plus pending top-ups plus the value would pass the cap, the top-up is
refused with `409 CREDIT_CAP_REACHED` before any invoice exists: nothing is paid and the voucher stays redeemable.

Unpaid top-ups are limited like unpaid challenges, keyed by the same client address: one client may hold at most
`CREDIT_UNPAID_TOPUPS_PER_CLIENT` (past that `429 TOO_MANY_UNPAID` with `Retry-After` and `resumesAt`), and past
`CREDIT_UNPAID_TOPUPS_MAX` held in all every new top-up waits with `503 SERVICE_BUSY`. Neither creates an invoice.

`GET /v1/credit` with the credit key answers `{"heldBy", "balanceUsdMicros", "reservedUsdMicros",
"pendingTopUpUsdMicros", "capUsdCents", "history", "simulated"}`; `history` holds the last 100 entries
`{"kind": "topup" | "use", "amountUsdMicros", "model"?, "atMs", "balanceAfterUsdMicros"}`. A credit file written
before amounts were kept in millionths of a dollar is read as whole cents.

`POST /v1/chat` and `POST /v1/images` with `Authorization: Credit <creditKey>` charge the use to credit instead of a
`402`, at exactly the model's price. A chat answer streams as for a paid use; an image is made within
the request and answered `200` with its bytes. Both carry `X-Credit-Held-By`. A chat stream starts before anything
is charged, so it carries `X-Credit-Price-Usd-Micros` and states the charge only in its last line,
`{"done": true, "model", "finishReason", "chargedUsdMicros", "heldBy"}`; an image reply carries
`X-Credit-Charged-Usd-Micros`. The credit is held only after every check that costs nothing (model, caps), so concurrent uses can never overdraw it. A use
that fails, is refused or is cut off is **not charged**, even after part of a chat answer was sent: a cut answer ends
with `{"error": "ANSWER_INTERRUPTED", "notCharged": true}`, a refused image with `422 CONTENT_REFUSED`, a failed one
with `503 IMAGE_NOT_DELIVERED`.

| Code                                         | Status | Meaning                                                                       |
| -------------------------------------------- | ------ | ----------------------------------------------------------------------------- |
| `CREDIT_KEY_INVALID`                         | 401    | `Authorization: Credit` is missing or not 43 base64url characters             |
| `CREDIT_ACCOUNT_UNKNOWN`                     | 401    | No credit was ever added to this account                                      |
| `CREDIT_INSUFFICIENT`                        | 402    | The credit not already held by a use is below the price; not charged          |
| `ACCOUNT_INVALID`                            | 400    | The account id is not 64 lowercase hex characters                             |
| `CREDIT_VALUE_INVALID`                       | 400    | The value is not a positive whole number of US cents                          |
| `REDEMPTION_ID_INVALID`                      | 400    | The redemption id is not 64 lowercase hex characters                          |
| `TOPUP_UNKNOWN`                              | 404    | No top-up with this payment hash                                              |
| `CREDIT_CAP_REACHED`                         | 409    | The credit would pass the cap; no invoice, nothing paid                       |
| `REDEMPTION_ID_REUSED`                       | 409    | The redemption id was used for another account or value                       |
| `TOPUP_ALREADY_CREDITED`                     | 409    | This redemption was already credited                                          |
| `TOO_MANY_UNPAID`                            | 429    | This client holds too many unpaid top-ups; no invoice, resumes at `resumesAt` |
| `TOPUP_NOT_PAID`                             | 409    | The node reports the top-up invoice `Cancelled` or `Expired`                  |
| `INVOICE_ABOVE_QUOTE`                        | 502    | The node's invoice asks more than the quote; it is never handed out           |
| `INVOICE_UNCONFIRMED`, `PAYMENT_UNCONFIRMED` | 503    | We can't confirm yet: send the same request again                             |
| `SERVICE_BUSY`                               | 503    | Too many unpaid top-ups are held: retry later                                 |
| `CREDIT_UNSAVED`                             | 503    | The credit file could not be written yet: send the same request again         |
| `RATE_STALE`, `RATE_MISSING`                 | 503    | No usable rate: no invoice                                                    |
| `MODEL_CAP_REACHED`, `DAILY_CAP_REACHED`     | 503    | As for a paid use; no credit held                                             |

The cap and the prices are placeholders (simulated), so `GET /v1/credit` says `"simulated": true`.

What is not guaranteed:

- Credit is held by PayAsYouAsk: it rests on the service's records, not on the user's channel. A lost credit key is
  lost credit; there is no recovery.
- Uses are saved in the background: a crash can lose about a second of deductions (in the user's favour). Top-ups and
  credits are saved before they are answered.
- A top-up still unpaid holds cap room for its invoice expiry plus an hour, and top-up requests carry no credential:
  anyone who knows an account id can hold its room that long (a delay, never a loss). A top-up paid after that is still
  credited, so the credit can end slightly above the cap.
- A top-up that ended unpaid stays in `CREDIT_FILE`, which grows with every top-up asked for. Pruning ended top-ups,
  and a reseller credential on top-up requests, are follow-ups.
- An image is made within the request; a proxy that cuts the request sooner cuts the answer, and nothing is
  charged. Once the bytes are written the use is charged, even if the connection drops while they travel.
- The service has no CORS header, so a page must call `/v1/credit` from the same origin.

## Routes: `GET /v1/routes`

Which of the service's channels from each reseller should carry chat and which should carry image holds, so that held
payments do not tie up the channel chat is paid over:

```json
{
  "routes": [
    {
      "resellerPubkey": "<66 hex>",
      "chatChannelOutpoint": "0x<72 hex>",
      "holdChannelOutpoint": "0x<72 hex>",
      "isShared": false
    }
  ]
}
```

Only ready, enabled, public CKB channels are listed: a payer can name only a public channel in its route. Chat goes on
the channel where the reseller has the most to send (ties broken by out point), holds on the next one, but only if
the reseller has at least the largest image price on it, so it can forward one image. Otherwise, or with one channel,
holds share the chat channel and the answer says `"isShared": true`. An image payer pins its last hop to
`holdChannelOutpoint` with `build_router` (`hops_info` ending with the service's pubkey and that `channel_outpoint`)
and pays with `send_payment_with_router`. The answer is cached for 10 s; `503 ROUTES_UNAVAILABLE` with `retry-after`
when the node cannot list its channels.

What is not guaranteed:

- Chat payments are not pinned yet, so chat may still travel over the hold channel. Only holds are steered.
- The assignment follows balances and can change between two requests; a hold already in flight is not moved.

## Devnet test

Makes **one real payment** from a payer node to the service's node over a channel that must already be open and ready;
it opens, changes and settles nothing else. With no ready channel it says so and skips the payment.

```sh
FIBER_RPC_URL=http://127.0.0.1:<service port> PAYER_RPC_URL=http://127.0.0.1:<payer port> \
  FIBER_CURRENCY=Fibd pnpm --filter @payasyouask/service smoke:f402
```

It checks: `402` with an invoice for the quoted amount; a wrong preimage refused `PREIMAGE_MISMATCH`; after `Success`,
`sha256(preimage)` equals the payment hash, the request is served (`200`) and the same token is refused `TOKEN_REUSED`;
a cancelled, unpaid invoice never unlocks. Each line prints `PASS` or `FAIL`.

`smoke:image-hold` makes **three real hold payments**, each pinned to the hold channel `GET /v1/routes` names for the
reseller, and opens or changes no channel. Only the delivered image moves funds: 4 CKB at the smoke's simulated rate of
1 US cent per CKB (400000000 shannons), plus the reseller's routing fee (0.004 CKB) through a reseller.

```sh
# Direct: the payer node is the reseller, with a public channel to the service.
FIBER_RPC_URL=http://127.0.0.1:<service port> PAYER_RPC_URL=http://127.0.0.1:<reseller port> \
  FIBER_CURRENCY=Fibt pnpm --filter @payasyouask/service smoke:image-hold
# Through a reseller: the payer node has a channel to the reseller, which has channels to the service.
FIBER_RPC_URL=http://127.0.0.1:<service port> PAYER_RPC_URL=http://127.0.0.1:<payer port> \
  PAYER_VIA_PUBKEY=<reseller pubkey> FIBER_CURRENCY=Fibt \
  pnpm --filter @payasyouask/service smoke:image-hold
```

`FIBER_RPC_TOKEN`, if set, is sent to both nodes. Through a reseller, the final expiry is the larger of 160 minutes
and the reseller's `tlc_expiry_delta` read from the payer's graph, or `PAYER_HOP_TLC_EXPIRY_DELTA_MS` (default
14400000, 240 minutes) when the graph does not have it. A route refused as too short is rebuilt with fnn's default
and the same invoice is sent again; nothing was sent the first time. For each case it prints the route, the final
expiry used, the payer's worst-case hold (the first hop's TLC expiry), fnn's error text on a refusal, which service
channel received the hold, the payer's final `get_payment` status, the invoice status, and the payer's and the
service's channel balances before and after:

- **delivered**: payer `Success`, `sha256(preimage)` equals the hash, invoice `Paid`, job `delivered`, image served;
  the payer's channel paid the route's amount, the service's hold channel gained the price, its chat channel nothing.
- **failed**: payer `Failed`, invoice `Cancelled`, `not_charged` / `GENERATION_FAILED`, no balance moved, no TLC left.
- **stuck**: a generation that never ends, with a 20 s hold limit: payer `Failed` within 35 s of paying, invoice
  `Cancelled`, `not_charged` / `HOLD_LIMIT_REACHED`, no balance moved.

A payment with no final status within 60 s prints `FAIL` ("can't confirm") and is never sent again. With one channel
from the reseller to the service it prints `NOT VERIFIED` for the separation of chat and holds and goes on.

## Provider test

Calls the **real provider** with the key from the environment, once per offered provider model: a free try through the
service's chat route (`200`, JSON lines, a `done` line, no key in the response), then an answer cut at a 16-token cap
(`finishReason: "length"`), then a check that no log line holds the key or a prompt. It prints `PASS` or `FAIL` lines
with statuses, finish reasons and sizes only, never the key or the answer. It costs a few provider calls.

```sh
PROVIDER_OPENROUTER_API_KEY=... pnpm --filter @payasyouask/service smoke:chat
```

`smoke:image` makes one real image per provider image model and prints its format, size and time, and whether what
OpenRouter billed is within the cost its price is set from. It costs one image of each curated model (about 35 US
cents).

```sh
PROVIDER_OPENROUTER_API_KEY=... pnpm --filter @payasyouask/service smoke:image
```

`smoke:catalog` prints what the model catalog would offer now, with prices at a 20% markup, from OpenRouter's public
lists. It sends no key and costs nothing.

```sh
pnpm --filter @payasyouask/service smoke:catalog
```

`smoke:video` makes one real clip of `grok-video-lite` (about 8 US cents), or of each model named in
`VIDEO_SMOKE_MODELS`, and prints its type, size and time, and whether what OpenRouter billed is within its cost.

```sh
PROVIDER_OPENROUTER_API_KEY=... pnpm --filter @payasyouask/service smoke:video
```

## Model catalog

With an OpenRouter key, the models offered follow OpenRouter's public lists (`GET /api/v1/models`, and
`GET /api/v1/images/models/<id>/endpoints` for images), read at start and every `MODEL_REFRESH_MIN` minutes:

- **Curated models** (the tables above) keep their names and settings, and take the listed price, so a provider's price
  change is a price change here within the hour. A curated model OpenRouter no longer lists is taken off sale.
- **New chat models**: the three newest plain text models of each known maker (Anthropic, OpenAI, Google, DeepSeek,
  Meta, Mistral, Qwen, Moonshot, Zhipu, MiniMax, Cohere), released in the last year, that are billed per token only (no
  fee per request, reasoning priced no higher than output) and cost at most 10 US cents at the caps. Dated snapshots and
  coding variants are skipped. Each is sent `reasoning: { effort: "minimal" }` when it lists that field.
- **One trial request first**: before a new chat model is first offered, the service sends it one request capped at 16
  tokens, as it would be sold. It is offered only if that answer is a `200` with at most 16 output tokens and a billed
  cost within its listed prices. This costs a fraction of a cent per new model and runs once per model per start.
- **New image models**: the two newest of each known image maker, billed a fixed price per image at 1K (the low quality
  where there are qualities), at most 8 US cents an image. A model billed per token or per megapixel is not offered.
- **Price formula**: as above, cost at the caps plus `PRICE_MARKUP_PERCENT`. Every chat request carries
  `provider.max_price` at the listed price.
- **Loss guard**: after each use the service compares what OpenRouter billed with the cost the price is set from. A model
  billed above it is taken off sale until the next start, and the log line `model taken off sale` names it; add it to
  `MODEL_BLOCKLIST` to keep it off.
- A list that cannot be read, or gives no model, changes nothing. A model taken off sale keeps its route, so a use
  already paid for it can still be answered.
- The quote list changes with the catalog. A price can change between a quote and its payment only when a refresh
  falls inside the quote's 60 seconds.

| Variable            | Default | Meaning                                                                                                               |
| ------------------- | ------- | --------------------------------------------------------------------------------------------------------------------- |
| `MODEL_AUTO_UPDATE` | `on`    | `off` keeps the curated models at their built-in prices                                                               |
| `MODEL_REFRESH_MIN` | `60`    | Minutes between reads, 10 to 1440                                                                                     |
| `MODEL_BLOCKLIST`   | none    | Model names or OpenRouter ids never offered, separated by commas; `x-ai/grok-4.7` and `qwen/qwen3.8-flash` always are |

## Auto model

A chat request may name the model `auto`. The service picks the model before quoting: a short everyday prompt goes to
the cheapest offered light model (`deepseek-v4.1-flash`, `claude-haiku-5.5`, `gpt-5.6-luna`, with the free-try model
preferred so an Auto message can be a free try); code, maths, analysis or a prompt over 1200 characters goes to the
cheapest offered strong model (`deepseek-v4-pro`, `gemini-3.8-flash`, `gpt-5.4-mini`). The same body always resolves
to the same model, so a paid retry meets its token. The challenge, the payment and the cap count are those of the
picked model, and the answer's last line names it (`"model"`). `GET /v1/quotes` lists `auto` first, priced at the
dearest model it may pick, so the quote shown is a ceiling that a challenge never exceeds.

## Provider credit

Every five minutes the service reads how much the OpenRouter account can still spend: the lower of the key's remaining
limit (`GET /key`) and the account's credit less its usage (`GET /credits`), less the costs recorded since. Below
`PROVIDER_CREDIT_FLOOR_USD` (default `0.50`; `0` turns this off) no new use starts: quotes, free tries and credit uses
answer `503` `SERVICE_PAUSED` with `resumesAt`, the next check, and nothing is charged. A use already paid for goes on.
New uses resume at the first check above the floor, so topping up the account (by hand or with OpenRouter's own
automatic top-up) is all it takes. A read that fails keeps the last good one; before the first good read nothing is
paused. `GET /operator/spending` shows `providerCredit`: the estimate in micro-dollars, when it was read, and whether
new uses are paused.

## Run

```sh
pnpm --filter @payasyouask/service start
pnpm --filter @payasyouask/service test
pnpm --filter @payasyouask/service typecheck
```
