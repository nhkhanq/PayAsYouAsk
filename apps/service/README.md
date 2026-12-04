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

| Module                         | What                                                                    |
| ------------------------------ | ----------------------------------------------------------------------- |
| `src/main.ts`                  | Entry point: reads the configuration, starts the HTTP server            |
| `src/config.ts`                | Reads and validates the environment; a bad value stops the start        |
| `src/logger.ts`                | JSON log lines with every secret value redacted                         |
| `src/node-probe.ts`            | Asks the Fiber node for `node_info`: reachable, unreachable or unknown  |
| `src/server.ts`                | HTTP server: `GET /health`, a request id on every response and log line |
| `src/package-manifest.test.ts` | Checks that dependencies are exact and stay server-side                 |

## Configuration

Read from the environment only, once at start. A missing or malformed value stops the process with a message that names
the variable, never its value.

| Variable                  | Required | What                                                                   |
| ------------------------- | -------- | ---------------------------------------------------------------------- |
| `FIBER_RPC_URL`           | Yes      | `http` or `https` URL of the service's own Fiber node RPC              |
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

## Run

```sh
pnpm --filter @payasyouask/service start
pnpm --filter @payasyouask/service test
pnpm --filter @payasyouask/service typecheck
```
