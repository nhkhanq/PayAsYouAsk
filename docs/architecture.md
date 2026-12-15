# Architecture

How PayAsYouAsk is put together, how one use is paid, and what the system does not guarantee. Terms are defined in the
[glossary](glossary.md).

## Components

| Component             | Runs where                               | Does                                                                                                                                                                      | Never does                                                                |
| --------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| User app              | The browser (a hosted web app)           | Runs a Fiber node in the page; redeems vouchers; opens and closes the user's one-way channel; pays for each use; shows receipts; backs up keys                            | Send the user's keys anywhere except a backup the user controls           |
| Service               | PayAsYouAsk servers, beside a Fiber node | Prices each use; issues an invoice per use; calls the model providers; settles or cancels image payments; keeps prepaid credit for iPhone users                           | Hold a user's channel key, or serve a use whose payment has not succeeded |
| Reseller node and kit | The reseller's server                    | Accepts users' one-way channels; forwards each payment to the service and keeps a routing fee; issues and redeems vouchers; shows the reseller's vouchers, fees and float | Spend a user's balance: only the user's node can pay                      |
| CKB                   | The layer-1 chain                        | Carries voucher transfers and the opening and closing of channels                                                                                                         |                                                                           |
| Model providers       | Their APIs                               | Answer prompts and generate images                                                                                                                                        | See any payment data                                                      |

```
User node ── one-way channel (private, funded by the user's node) ──► Reseller node ══ channel ══► Service node
                                                                      keeps a routing fee on every payment
```

## Redeeming a voucher

1. The user enters a single-use voucher code bought from a reseller.
2. The app starts its in-page Fiber node and sends the node's CKB address to the reseller.
3. The reseller sends the voucher's value to that address on CKB. The channel's 100 CKB reserve and a 62 CKB change cell
   come out of that value as a deposit, returned when the user withdraws.
4. The user's node opens a one-way channel to the reseller's node with that money. Money in a one-way channel can flow
   only from the user to the reseller, and whatever is not spent returns to the user when the channel closes.

## Paying for one use

1. The app sends a request (a prompt, or an image request) to the service.
2. The service answers `402 Payment Required` with an invoice for the use's price and a token bound to that payment.
3. The app pays the invoice from its channel over a fixed route: user, reseller, service. The reseller's node keeps its
   routing fee, which the app has shown and allowed in advance.
4. When the payment succeeds, Fiber gives the app the invoice's preimage. The app sends it with the token; the service
   checks that the preimage matches the payment and that the token has not been used, then serves the request.
5. Fiber does not push events: every payment is polled until it succeeds, fails, or times out. A timeout is shown as
   "not confirmed yet" and the same invoice is retried; a use is never charged twice.

### Images

An image is paid with a hold invoice. The payment reaches the service but is not completed: the service generates the
image, then settles the payment once the image is delivered, or cancels it if generation fails or the request is
refused. A cancelled payment leaves the money in the user's channel.

## Workspaces

A workspace keeps one field of work apart: crypto, programming, marketing, an online shop, research, or one the user
writes. It holds a name and an icon, the field, expert instructions, short notes, up to five agents (a name, a role and
a preferred model each), up to six starting prompts and an optional daily budget. Five templates create a ready one.

- **Where it is kept:** in the browser, in IndexedDB, with the open workspace's id in local storage. The general
  space (internally "Personal") always exists and is not stored. Nothing about a workspace is sent to the service on
  its own.
- **How it is entered:** Chat, Images, Agent and Build in the menu are the general space. A workspace is opened from
  the Workspaces screen, and is shown under that menu entry while it is open; choosing a general entry, or leaving it,
  returns to the general space.
- **What it groups:** every chat, Agent document, Build app and picture is tagged with the workspace it was made in,
  and each list shows only the open workspace's items. Deleting a workspace leaves its items, which move to the general space.
  Switching is refused while a paid use is not settled, so a use always counts in the workspace it was asked in.
- **How its context reaches a paid message:** the app puts the instructions, notes and, when the message names an
  agent with `@Name`, that agent's role in front of the message, inside the one prompt the payment buys. The service
  sees one ordinary prompt; the price is set by the use's cap, so a longer context does not raise it. The editor keeps
  the context to at most half of a message, the composer counts it, and it is cut if a message would pass the cap. The
  screen and the saved history show only what the user typed, with a tag naming the workspace.
- **Agents:** a named agent's message goes to its preferred model when the service sells it, else to the model picked
  in chat. Some template agents hand the request to another screen instead: Build for an app, Images for a picture,
  Agent for a report.
- **Skills:** each agent lists what it can do besides answering. A tool skill shows a button above the composer
  while that agent (or, with none named, the workspace) is in use; the charts skill adds one line to the context
  asking for a ` ```chart ` block of JSON, which the app draws on the device as a bar or line chart, and shows as
  plain text when it cannot be read.
- **Paid web tools:** searching the web, reading a page, summarizing a page and the CKB price are each a separate use,
  quoted and paid like a message, then shown and attached to the next message as a file. Web search goes through
  OpenRouter's web plugin with the Exa engine (at most five results) and a small model that writes the answer with
  its sources. A refused input is never charged; a paid call that could not run is retried with the same payment.
- **Modes in general chat:** the composer's mode picker and the empty chat list the workspaces, so a workspace is one
  choice away from general chat.
- **Budgets:** a workspace's daily budget counts every message and tool use made in it, on top of the wallet's own
  limits, which always apply.

Limits of the first version: a workspace is never shared with another person (it syncs across the user's own devices,
below); there is no retrieval over
large documents; agents do not talk to each other or act for the user; a tool payment that is not settled is not
resumed after a reload.

## Syncing across devices

Chats, workspaces, agent documents and built apps follow the user to another device restored from the same key
backup. They are sealed on the device before they leave it:

- **Keys:** two keys are derived with HKDF-SHA256 from the in-page node's key: a seal key, which never leaves the
  device, and a token. The service stores the record under the SHA-256 of the token, so a stolen database holds no
  token either.
- **Seal:** the snapshot is compressed, then sealed with XChaCha20-Poly1305 under a fresh random nonce. The service
  sees a record id, its size and when it changes; it cannot read or change the contents without the device noticing.
- **Merge:** each item carries the time it last changed; the newer copy wins. A deletion is kept for 60 days so a
  device that comes back later does not bring the item back. A write that crosses another device's is refused by
  version and merged again.
- **Size:** one record holds at most 2 MiB sealed; when it would not fit, the oldest apps, then documents, then chats
  stay on their device only, and the app says so. Writes are rate-limited per record.
- **Not synced:** pictures, spending history, spending limits and the channel itself stay on the device. Sync can be
  turned off per device in the wallet. Credit mode has no node key and does not sync.

## Withdrawing and recovering

- **Withdraw:** a cooperative close of the channel pays the unspent balance to an address the user names.
- **Withdraw part:** Fiber 0.10.1 cannot take funds out of an open channel. The channel closes cooperatively to the
  node's own key, the amount is sent from there to the user's address, and a channel opens again with the rest. Each
  step is saved; the send is signed and saved before it goes out, and is only ever sent again as the same
  transaction. No channel can pay until the new one is ready.
- **Recover:** the in-page node's keys can be exported as an encrypted backup. Keys alone are not enough today: after
  a force close, the user's share is locked to a per-channel key that only the node's own data holds, and a node
  restored from keys alone does not claim it. So the app withdraws by cooperative close, and never reconnects a
  restored node with its old key while it still has open channels (the reseller would force-close them). Recovery
  from keys alone after a force close is not guaranteed yet.

## Resellers and liquidity

A reseller supplies the liquidity its users spend: its channel to the service carries their payments, and what users
pay sits on the reseller's side of their one-way channels until those close. The reseller kit closes spent or idle
channels, recovers the money on CKB, and opens new channels to the service as needed. Accepting a user's one-way
channel also locks 100 CKB of the reseller's own. The reseller earns a routing fee on every payment it forwards; the
app pays with a raised fee cap so the commission is allowed, and finds the route itself, since every payment enters
through the user's only channel, the one to its reseller.

## Limits

| Limit                                       | Why                                                                                            | What PayAsYouAsk does                                  |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| iPhone browsers cannot run the in-page node | They lack the browser isolation the node needs                                                 | Vouchers become prepaid credit held by the service     |
| The first setup takes about two minutes     | Two confirmations on CKB: the voucher transfer, then the channel                               | The app can be tried meanwhile                         |
| Each payment takes about two seconds        | A payment crosses one routing hop                                                              | The price and progress are shown                       |
| A channel holds a 100 CKB reserve           | It pays for closing the channel                                                                | Taken from the voucher as a deposit, returned on close |
| The balance lives on the device             | The node's keys are in the browser                                                             | Key backup; small vouchers; withdraw by closing        |
| The reseller and the service must be online | They take part in every payment                                                                | Several channels and monitoring                        |
| Prices move with the CKB rate               | Prices are set in money and converted at quote time                                            | Each use shows its price before it is paid             |
| Not offered everywhere                      | Paying for services with crypto is unlawful in some countries, including Vietnam and Indonesia | PayAsYouAsk is not offered there                       |
