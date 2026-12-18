# PayAsYouAsk user guide

Pay only for what you ask. Every top AI model, a few cents a use, with no card and no subscription. Each message,
picture or step is paid on its own, from a payment channel that your own browser opens.

This guide follows one complete journey: a reseller makes vouchers, a user redeems one, and the user chats, makes
pictures, writes documents and builds apps. It shows every screen on a computer and on a phone.

> [!WARNING]
> **Testnet preview.** PayAsYouAsk runs on the CKB test network. Vouchers carry test CKB only, and the CKB price shown
> in the app is simulated. Never send real funds to the app or to an address it shows.

## The journey at a glance

```mermaid
flowchart LR
    R["Reseller<br/>makes vouchers"] -- "sells a voucher<br/>for local money" --> U["User<br/>redeems the code"]
    U -- "the voucher's value<br/>opens a channel" --> W["Wallet in the browser<br/>balance in your channel"]
    W -- "one payment per use,<br/>routed by the reseller" --> S["PayAsYouAsk<br/>answers with the AI model"]
```

| Step | Who      | What happens                                                                          | Guide                                                  |
| ---- | -------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 1    | Reseller | Signs in to the dashboard and makes a batch of vouchers, printed with QR codes         | [Resellers](reseller.md)                               |
| 2    | User     | Buys a voucher for local money, or receives a gift link                               | [Getting started](getting-started.md)                  |
| 3    | User     | Redeems the code. The app opens a payment channel that only the user's wallet can pay from | [Getting started](getting-started.md#4-redeem-a-voucher) |
| 4    | User     | Chats and makes pictures. Each use shows its price first and a receipt after          | [Chat and images](chat-and-images.md)                  |
| 5    | User     | Writes long documents with the Agent, builds small apps, keeps work in workspaces     | [Agent, Build and workspaces](agent-build-workspaces.md) |
| 6    | User     | Backs up keys, sets spending limits, withdraws what is left                           | [Wallet and safety](wallet.md)                         |

<table>
  <tr>
    <td align="center"><b>1. The reseller makes vouchers</b></td>
    <td align="center"><b>3. The user redeems one</b></td>
    <td align="center"><b>4. Each answer is paid on its own</b></td>
  </tr>
  <tr>
    <td><img src="images/web/reseller-voucher-sheet.jpg" alt="A sheet of two printable vouchers with QR codes" width="300"></td>
    <td><img src="images/web/redeem-done.jpg" alt="The redeem screen with all four setup steps done" width="300"></td>
    <td><img src="images/web/chat-receipt.jpg" alt="A chat answer marked Paid, with its receipt open" width="300"></td>
  </tr>
</table>

## Contents

| Page                                                     | What it covers                                                                          |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [Resellers](reseller.md)                                 | Sign in, the dashboard, making vouchers, printing the sheet, gift links, channels, fees |
| [Getting started](getting-started.md)                    | What you need, the home page, the menu, redeeming a voucher, gift links, JoyID top-up   |
| [Chat and images](chat-and-images.md)                    | How paying works, prices, the states of a use, receipts, chat tools, pictures           |
| [Agent, Build and workspaces](agent-build-workspaces.md) | Documents written step by step, small web apps, workspaces with their own agents        |
| [Wallet and safety](wallet.md)                           | Backup, spending limits, withdraw, restore, sync across devices, iPhone credit mode     |
| [Troubleshooting](troubleshooting.md)                    | What to do when something waits or stops, Help in the app, and the API for developers   |

## Words the app uses about money

The app uses a few words in one exact sense. They tell you what has and has not happened to your money.

| Word                     | Meaning                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| **In your channel**      | Your balance. It sits in a payment channel that only your wallet can pay from            |
| **Paid**                 | The payment for this use succeeded                                                       |
| **Delivered**            | A picture arrived, and only then was it charged                                          |
| **Not charged**          | The use failed or was refused, and the payment was cancelled                             |
| **We can't confirm yet** | The network has not answered yet. The app checks the same payment again; it never pays twice |
| **Redeemed**             | A voucher's value has reached your channel                                               |
| **Credit**               | On iPhone only: a prepaid balance held by PayAsYouAsk, capped at one large voucher       |

## Screens in this guide

The computer screenshots were taken in Chrome at 1440 × 900. The phone screenshots were taken in Chrome on an Android
phone. Prices in the screenshots are examples: they change with the model and the CKB rate.
