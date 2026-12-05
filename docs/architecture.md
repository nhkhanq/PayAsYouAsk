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
3. The reseller sends the voucher's value, plus the channel reserve, to that address on CKB.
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

## Withdrawing and recovering

- **Withdraw:** a cooperative close of the channel pays the unspent balance to an address the user names.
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

| Limit                                       | Why                                                                                            | What PayAsYouAsk does                              |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| iPhone browsers cannot run the in-page node | They lack the browser isolation the node needs                                                 | Vouchers become prepaid credit held by the service |
| The first setup takes about two minutes     | Two confirmations on CKB: the voucher transfer, then the channel                               | The app can be tried meanwhile                     |
| Each payment takes about two seconds        | A payment crosses one routing hop                                                              | The price and progress are shown                   |
| A channel holds a 100 CKB reserve           | It pays for closing the channel                                                                | Included in every voucher and returned on close    |
| The balance lives on the device             | The node's keys are in the browser                                                             | Key backup; small vouchers; withdraw by closing    |
| The reseller and the service must be online | They take part in every payment                                                                | Several channels and monitoring                    |
| Prices move with the CKB rate               | Prices are set in money and converted at quote time                                            | Each use shows its price before it is paid         |
| Not offered everywhere                      | Paying for services with crypto is unlawful in some countries, including Vietnam and Indonesia | PayAsYouAsk is not offered there                   |
