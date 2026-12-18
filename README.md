# PayAsYouAsk

**Pay only for what you ask: AI on [Fiber Network](https://www.fiber.world/).** Every top AI model, a few cents per use, with no card,
no subscription and no shared account. Each message or image is its own Fiber payment, made from a channel you own and
routed through a local reseller who earns a small fee on every use. Images are charged only when they are delivered.

> **Status:** pre-release, built during the
> [Fiber Network Product Hackathon](https://talk.nervos.org/t/11371) (4 to 18 December 2026). Test networks only;
> nothing here is ready for real funds.

## The problem

Most people in many countries cannot pay a monthly AI subscription by card, and most would not use a month's worth. So
they share accounts: several people on one login, with their chats visible to each other, and an account that can be
locked at any time. Paying per use exists for people who already hold crypto, but the money sits in a platform balance,
and it is sold only online.

## How PayAsYouAsk works

1. **Buy a voucher** from a reseller, for local money.
2. **Redeem it in the app.** The reseller sends the voucher's value to a Fiber node that runs inside your browser, and
   your node opens a one-way payment channel to the reseller. The balance stays yours: whatever you do not spend comes
   back to you when you close the channel. Setup takes about two minutes the first time.
3. **Use any model.** Before each message you see its price. Your node pays it over Fiber in about two seconds,
   through the reseller's node to the PayAsYouAsk service, and the answer arrives. The reseller keeps a routing fee.
4. **Images are charged only when they work.** The payment for an image is held, and released to PayAsYouAsk only when the
   image is delivered. If generation fails or is refused, the payment is cancelled and the money stays in your channel.
5. **Withdraw at any time** by closing your channel to an address you choose.

## What you can do with it

- **Chat** with dozens of models, or let **Auto** pick the cheapest one that suits the question. Attach text files,
  ask for a long answer as a Word or PDF document, and add paid web search or page summaries.
- **Make images**, and short videos where offered, charged only when they arrive.
- **Agent:** have a longer document planned and written part by part, within an amount you approve.
- **Build:** describe a small web app; an agent writes it file by file, runs it in a sandboxed preview, fixes it, and
  lets you share it.
- **Workspaces:** keep one field of work apart, with its own instructions, specialist agents and daily budget.
- **Your wallet:** spending limits, an encrypted key backup, withdrawal at any time, and encrypted sync of your chats,
  workspaces, documents and apps across your devices.

Step-by-step instructions, with screenshots on a computer and a phone, are in the
[user guide](docs/user-guide/README.md).

## Why Fiber

Fiber is a payment-channel network on CKB: payments are off-chain, settle in seconds and cost a tiny fee, so a single
AI message can be paid on its own. Its one-way channels are made for paying per use; its routing fee pays the reseller
on every payment, inside the protocol; and its hold invoices make "charged only when delivered" a property of the
payment itself.

## What is not guaranteed

- **The quality of an answer.** It comes from the model provider.
- **A use is paid only when its payment succeeds.** If the app cannot confirm a payment in time it says so, and it
  retries the same payment; it never charges twice for one use.
- **Your balance lives on your device.** Back up your keys; if the browser's data is lost before you withdraw and you
  have no backup, the remaining balance is lost.
- **iPhone browsers cannot run the Fiber node.** On iPhone, vouchers become prepaid credit held by the PayAsYouAsk service.
- **The reseller and the service must be online** for a use to be paid.
- **Prices move with the CKB exchange rate** between the quote and the redemption of a voucher.
- **Availability.** PayAsYouAsk is not offered where paying for services with crypto is unlawful, including Vietnam and
  Indonesia.

## Repository

| Path             | What                                                                                                                                                       |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`       | The user app                                                                                                                                               |
| `apps/service`   | The service: prices each use, asks for payment, calls the model providers                                                                                  |
| `apps/reseller`  | The reseller kit, run beside a reseller's Fiber node                                                                                                       |
| `apps/agent-cli` | `payasyouask`: one paid question from a script or an AI agent, over F402, paid from its own Fiber node; `payasyouask-mcp`: the paid tools as an MCP server |
| `packages/core`  | Shared logic without I/O                                                                                                                                   |
| `packages/fiber` | The Fiber adapter: a client for Fiber nodes and a wrapper for the in-page node                                                                             |
| `docs/`          | [Architecture](docs/architecture.md) and [glossary](docs/glossary.md)                                                                                      |

See [docs/README.md](docs/README.md).

## License

[MIT](LICENSE)
