# Agent CLI

`payasyouask` asks PayAsYouAsk one question from a script or an AI agent and pays for it from the caller's own Fiber
node, over F402. No account, no API key, no card: the payment is the key. Testnet only.

```sh
export PAYASYOUASK_SERVICE_URL=https://<app name>/service
export FIBER_RPC_URL=http://127.0.0.1:8227      # your fnn node; FIBER_RPC_TOKEN if it asks for one
pnpm --filter @payasyouask/agent-cli ask --max-ckb 5 "Explain HTTP 402 Payment Required in two sentences"
echo "Write a haiku about channels" | pnpm --filter @payasyouask/agent-cli ask --json --model auto
```

## How one question goes

1. `POST /v1/chat` with the model and the prompt. The service answers `402` with a price, an estimated routing fee
   and `WWW-Authenticate: F402 token="…", invoice="…"`.
2. The CLI refuses (`ABOVE_MAX`, exit 2, nothing paid) when price plus fee is above `--max-ckb`, and
   (`INVOICE_ABOVE_QUOTE`) when the caller's own node reads the invoice as asking more than the quoted price.
3. It pays the invoice with `send_payment` from the caller's node, with `max_fee_rate` from `--max-fee-per-thousand`
   (a reseller's fee is its commission, so the fnn default of 5 per thousand is too low), and polls `get_payment`:
   Fiber pushes no events.
4. On `Success` the node knows the preimage, the proof of payment. The CLI sends the same request again with
   `Authorization: F402 <token>:<preimage>` and prints the streamed answer. A `503` is asked again with the same proof,
   never a second payment.

A payment still in flight after `--wait-sec` is not a failure: the CLI exits 3 with the token and says "We can't
confirm the payment yet". Run it once more with `--resume <token>`: it only checks that payment and never pays again.

## Output

Without `--json`, the answer goes to stdout and one receipt line to stderr. With `--json`, stdout gets one object:

| `status`      | Fields                                           | Exit |
| ------------- | ------------------------------------------------ | ---- |
| `answered`    | `answer`, `receipt` (model, price, fee, hash)    | 0    |
| `refused`     | `code`, `message`; nothing was paid              | 2    |
| `unconfirmed` | `token`, `paymentHash`; resume, do not pay again | 3    |
| `unanswered`  | `token`, `paymentHash`; paid, resume to read     | 3    |

`--model auto` (the default) lets the service pick the cheapest model fit for the prompt; `GET /v1/quotes` lists the
others.

## Paid tools for an agent (MCP)

`payasyouask-mcp` is an MCP server over stdio. It offers the service's paid tools (`GET /v1/tools`) to an MCP client
such as an AI coding agent, and pays for each call from the caller's own Fiber node, as `payasyouask` pays for a
question. Add it to the client's MCP configuration:

```json
{
  "mcpServers": {
    "payasyouask": {
      "command": "node",
      "args": ["apps/agent-cli/src/mcp.ts", "--max-ckb-per-call", "5", "--budget-ckb", "50"],
      "env": {
        "PAYASYOUASK_SERVICE_URL": "https://<app name>/service",
        "FIBER_RPC_URL": "http://127.0.0.1:8227"
      }
    }
  }
}
```

- Each tool is listed with its price. A call is paid only when price plus fee is within `--max-ckb-per-call`
  (default 5 CKB) and within what is left of `--budget-ckb` for the session (default 50 CKB). The free
  `session-budget` tool says what has been spent.
- A refusal by the service (a bad URL, a private address) comes back as an error result before any payment.
- A payment that cannot be confirmed is not a failure. The result says so, and calling the same tool with the same
  arguments again checks that payment and never pays a second time. While it is in doubt it counts against the budget
  at the per-call maximum; if it turns out failed, that amount is given back.
- It speaks MCP revisions 2025-06-18, 2025-03-26 and 2024-11-05, with the `tools` capability only. Its log goes to
  stderr; stdout carries only the protocol.

## Files

| File                  | What it does                                                             |
| --------------------- | ------------------------------------------------------------------------ |
| `src/pay-per-use.ts`  | The F402 flow: challenge, checks, payment, proof, retries; no I/O itself |
| `src/pay-per-ask.ts`  | One question on that flow, its answer read from JSON lines               |
| `src/pay-per-tool.ts` | The tool list, and one tool call on that flow                            |
| `src/mcp-server.ts`   | The MCP handler: tools, per-call maximum, session budget, resumes        |
| `src/mcp.ts`          | Arguments and environment of `payasyouask-mcp`                           |
| `src/fnn-payer.ts`    | Pays and polls from the caller's fnn node over JSON-RPC                  |
| `src/cli.ts`          | Arguments, environment, output and exit codes                            |

## May depend on

`@payasyouask/core` (F402 headers and token) and `@payasyouask/fiber` (the fnn JSON-RPC client) only.
