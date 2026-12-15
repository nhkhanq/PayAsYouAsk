# Resellers

[← User guide](README.md)

A reseller sells vouchers to users for local money, and runs the Fiber node that every user's payment passes through.
The node keeps a small routing fee from each payment as the reseller's commission. This page covers the reseller
dashboard. Setting up the reseller kit itself is covered in the [reseller kit README](../../apps/reseller/README.md).

## Contents

1. [Sign in](#1-sign-in)
2. [The dashboard](#2-the-dashboard)
3. [Make vouchers](#3-make-vouchers)
4. [Print or save the voucher sheet](#4-print-or-save-the-voucher-sheet)
5. [Follow your batches](#5-follow-your-batches)
6. [Channels and routing fees](#6-channels-and-routing-fees)
7. [Selling a voucher](#7-selling-a-voucher)

## 1. Sign in

Open the dashboard at `/reseller/dashboard` on your reseller's address and enter your **operator token**: the secret
set as `OPERATOR_TOKEN` when the kit was started.

<table>
  <tr><th>Computer</th><th>Phone</th></tr>
  <tr>
    <td><img src="images/web/reseller-sign-in.jpg" alt="The reseller sign-in page with an Operator token field" width="560"></td>
    <td><img src="images/mobile/reseller-sign-in.jpg" alt="The reseller sign-in page on a phone" width="220"></td>
  </tr>
</table>

> [!CAUTION]
> The operator token lets anyone make vouchers in your name. Never share it, and sign out with **Sign out** (top right)
> on a shared computer.

## 2. The dashboard

The dashboard shows the state of your vouchers, gift links, channels and fees. Every figure is labelled **Testnet**.

![The reseller dashboard with voucher and gift link counts](images/web/reseller-dashboard.jpg)

| Card                   | What it shows                                                                                   |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| **Vouchers issued**    | How many vouchers you made, and their total value in US dollars                                 |
| **Vouchers redeemed**  | How many users redeemed a voucher, and how much CKB was sent for them, at the simulated rate    |
| **Not yet redeemed**   | Vouchers still waiting, their value, and how many are being redeemed right now                  |
| **Gift links**         | **Waiting** (not used yet), **Used** (by the link or by the giver's own code), **Expired**     |

Under the voucher cards, the line **Redemptions are sent from the voucher wallet** shows the CKB address that pays
redemptions. Keep enough testnet CKB in that wallet for the vouchers you sell.

## 3. Make vouchers

1. Under **Make vouchers**, enter **How many** and the **Value of each, US$**.
2. Choose **Make vouchers**.

![The Make vouchers form with 2 vouchers of 1.00 US dollars](images/web/reseller-make-vouchers.jpg)

> [!NOTE]
> A voucher has a minimum value, shown under the form (for example **At least $0.81 each at the current rate**). A
> voucher pays the 162 CKB deposit of the user's first channel out of its own value, so it must be worth at least five
> such deposits. The dashboard does not make vouchers below that value.

## 4. Print or save the voucher sheet

After **Make vouchers**, the next page shows the batch: one card per voucher, with its value, a QR code, the code and
short instructions for the user.

![A sheet of two 1 dollar vouchers, codes blurred](images/web/reseller-voucher-sheet.jpg)

- Choose **Print or save as PDF** to print the cards, or to save them as a PDF to send.
- Each card shows **Unused** until the voucher is redeemed, then **Used**.
- The sheet stays in the dashboard, sealed with your operator token, so you can open it again later.

> [!IMPORTANT]
> A voucher code works like cash: anyone who has it can redeem it, once. The codes on this page are blurred for that
> reason. Hand each card or code to one buyer only.

## 5. Follow your batches

**Voucher batches** lists every batch you made, newest first: when it was made, how many vouchers and of what value,
the total, and how many are **unused** and **used**. **Open sheet** opens the batch's printable page again.

![The Make vouchers form above the Voucher batches table](images/web/reseller-batches.jpg)

## 6. Channels and routing fees

Further down, the dashboard shows the money that moves through your node.

![The Channels and Routing fees earned cards](images/web/reseller-channels-fees.jpg)

| Card                                  | What it shows                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------- |
| **Float**                             | What your node can still pay onward to the service, on its ready channels             |
| **Takings locked in user channels**   | What users have paid into their channels with you. It becomes yours as each channel closes |
| **Open user channels**                | How many users have a channel with you, and how many are opening or closing           |
| **Routing fees earned (estimated)**   | Your commission today, this week and in total                                         |

When float runs low, the kit can open another channel to the service, if you turned that on. Spent or idle user
channels are closed cooperatively. See the [reseller kit README](../../apps/reseller/README.md) for these settings.

## 7. Selling a voucher

1. The buyer pays you in local money.
2. You hand over a printed card, or send the code or the PDF.
3. The buyer opens PayAsYouAsk and redeems the code, or scans the QR code. See
   [Getting started](getting-started.md#4-redeem-a-voucher).

A buyer who does not want to use a voucher can turn it into a gift link for someone else. The dashboard counts those
links under **Gift links**.

---

Next: [Getting started](getting-started.md) →
