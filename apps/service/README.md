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

| Module                         | What                                                                   |
| ------------------------------ | ---------------------------------------------------------------------- |
| `src/main.ts`                  | Entry point: reads the configuration, starts the HTTP server           |
| `src/config.ts`                | Reads and validates the environment; a bad value stops the start       |
| `src/logger.ts`                | JSON log lines with every secret value redacted                        |
| `src/node-probe.ts`            | Asks the Fiber node for `node_info`: reachable, unreachable or unknown |
| `src/server.ts`                | HTTP server: `GET /health`, `POST /v1/chat`, a request id per response |
| `src/l402-gate.ts`             | Issues the `402` challenge and serves a paid token once                |
| `src/invoice-node.ts`          | Creates SHA-256 invoices on the service's node and reads their status  |
| `src/quote.ts`                 | Price and output cap per model (placeholder table, simulated prices)   |
| `src/used-tokens.ts`           | Tokens claimed or served, in memory                                    |
| `src/pending-challenges.ts`    | Challenges already issued per `Idempotency-Key`, in memory             |
| `src/smoke/l402-smoke.ts`      | Devnet test: one real payment unlocks exactly one request              |
| `src/package-manifest.test.ts` | Checks that dependencies are exact and stay server-side                |

## Configuration

Read from the environment only, once at start. A missing or malformed value stops the process with a message that names
the variable, never its value.

| Variable                  | Required | What                                                                   |
| ------------------------- | -------- | ---------------------------------------------------------------------- |
| `FIBER_RPC_URL`           | Yes      | `http` or `https` URL of the service's own Fiber node RPC              |
| `FIBER_CURRENCY`          | Yes      | Invoice currency of the node's network: `Fibb`, `Fibt` or `Fibd`       |
| `L402_ROOT_KEY`           | Yes      | Key that signs L402 tokens: lowercase hex, at least 32 bytes           |
| `FIBER_RPC_TOKEN`         | No       | Bearer token for the node RPC, needed only when it is not on localhost |
| `PROVIDER_<NAME>_API_KEY` | No       | API key of one model provider; any number of them                      |
| `SERVICE_HOST`            | No       | Address to listen on, default `127.0.0.1`                              |
| `SERVICE_PORT`            | No       | Port to listen on, an integer from 1 to 65535, default `8080`          |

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
   `{"error":"PAYMENT_REQUIRED","priceShannons":"<amount>"}`. The invoice is for exactly the quoted price, created with
   SHA-256 so that its preimage proves payment; the invoice expires after 600 s, the token after 3,600 s. Send an
   `Idempotency-Key` header (1 to 128 of `A-Z a-z 0-9 _ -`): the same key and body get the same challenge until the
   token expires, never a second invoice.
2. Pay the invoice. Once the payment is `Success`, retry with `Authorization: L402 <token>:<preimage>` (64 lowercase
   hex, no `0x`). The service checks the token, `sha256(preimage)` against the payment hash, and that its node reports
   the invoice `Paid`, then serves the request once.

The reply is simulated (`{"model", "reply", "simulated": true}`) until the model providers are connected. Prices are a
placeholder: `test-model` at 1 CKB (100,000,000 shannons), output capped at 1,024 tokens.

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

A `503` carries `Retry-After` and is never a failure: retry the same token or the same `Idempotency-Key`, never ask for
a new invoice. A refusal never comes with a new invoice.

What is not guaranteed:

- Used tokens are kept in memory. **A restart forgets them, so a token served before the restart can be served again
  until it expires** (at most 3,600 s after it was issued).
- If serving fails after the payment, the token is released and stays retryable until it expires. A crash between the
  answer and its delivery can therefore serve one payment twice.
- The token binds the model, output cap, price and payment hash, not the prompt.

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

## Run

```sh
pnpm --filter @payasyouask/service start
pnpm --filter @payasyouask/service test
pnpm --filter @payasyouask/service typecheck
```
