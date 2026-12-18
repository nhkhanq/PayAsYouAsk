# Wallet and safety

[← User guide](README.md)

**Wallet** shows your balance and holds everything that keeps your money safe. Your balance lives on this device, so a
few minutes here protect it.

## Contents

1. [The wallet screen](#1-the-wallet-screen)
2. [Back up your keys](#2-back-up-your-keys)
3. [Spending limits](#3-spending-limits)
4. [Withdraw](#4-withdraw)
5. [Withdraw part of your balance](#5-withdraw-part-of-your-balance)
6. [Restore from a backup](#6-restore-from-a-backup)
7. [Remove from this browser](#7-remove-from-this-browser)
8. [Sync across devices](#8-sync-across-devices)
9. [iPhone and credit mode](#9-iphone-and-credit-mode)

## 1. The wallet screen

<table>
  <tr><th>Computer</th><th>Phone</th></tr>
  <tr>
    <td><img src="images/web/wallet.jpg" alt="The wallet: balance in your channel, quick actions and Keep it safe" width="560"></td>
    <td><img src="images/mobile/wallet-safety.jpg" alt="The wallet's Keep it safe list on a phone" width="220"></td>
  </tr>
</table>

| Part                  | What it is                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------- |
| **In your channel**   | Your balance, plus the 162 CKB deposit that comes back when you withdraw                       |
| **ID**                | Your device's ID on the Fiber network. It is not an address: never send CKB to it              |
| **Redeem**, **Gift**  | Add a voucher, or turn one into a gift link. See [Getting started](getting-started.md)         |
| **Top up**            | Move CKB from a JoyID wallet. See [Top up from JoyID](getting-started.md#6-top-up-from-joyid)  |
| **Withdraw**          | Send what you did not spend to an address you choose                                           |
| **Keep it safe**      | Backup, spending limits, sync, restore, and removing the wallet from this browser              |

## 2. Back up your keys

Do this first. The yellow bar at the top of the app reminds you until you do.

1. Open **Wallet → Back up your keys**.
2. Choose a **Backup password** of at least 12 characters and repeat it.
3. Choose **Save backup file** and keep the file somewhere safe, away from this device.

![Back up your keys: backup password and Save backup file](images/web/wallet-backup.jpg)

The list then shows **Saved** next to **Back up your keys**. The backup restores your keys and any CKB they hold on
chain.

> [!CAUTION]
> We never see your password and cannot reset it. Lose it, lose the backup. And a backup cannot bring back a channel's
> balance if this browser's data is lost: **withdraw before you clear site data, reset the browser or change device.**

## 3. Spending limits

**Wallet → Spending limits** sets the most this device may spend in a day, fees included: a daily limit overall, and a
limit per model if you want one. The screen also shows what you spent today.

![Spending limits: daily limit and a limit per model, in CKB](images/web/wallet-limits.jpg)

Use CKB amounts like `20` or `2.5`, or leave a field empty for no limit. Choose **Save limits**. A use that would pass a
limit is refused with **Limit reached**, and nothing is paid. Limits never block a withdrawal.

## 4. Withdraw

**Wallet → Withdraw** closes your channel and sends what you did not spend, plus the 100 CKB channel reserve, to a CKB
address you choose (`ckt1…` on testnet).

1. Enter the address under **Send to address**.
2. Leave **Amount** empty to withdraw everything.
3. Choose **Withdraw**. The app checks the address, shows what the withdrawal takes, and asks **Close your channel and
   withdraw?** before it closes the channel.

![The Withdraw dialog: address, amount and Withdraw](images/web/wallet-withdraw.jpg)

> [!WARNING]
> Closing a channel cannot be undone. To use the app again afterwards, redeem a voucher or top up.

If the app says **We can't confirm yet that your channel is closed**, keep the page open: it keeps checking.

## 5. Withdraw part of your balance

To take out only part of your balance, enter an **Amount** (or **Max**). Fiber cannot take money out of an open
channel, so the app does it in three steps, each shown on screen:

1. **Closing your channel…** to your wallet's own keys.
2. **Sending … to the address…**
3. **Reopening your channel with the rest…**

It takes a few minutes, and chat waits until the new channel is ready. You pay small network fees for the close, the
send and the new channel. At least about 61 CKB can be sent (the smallest amount an address can hold), and at least
10 CKB must stay; otherwise withdraw everything.

## 6. Restore from a backup

On a new browser, open **Wallet → Restore from a backup**, choose the backup file and enter its password, then
**Restore keys**. Your keys, and the CKB they hold on chain, come back, and the page reloads to start your wallet.

Money left in a channel cannot be recovered from keys alone. That is why you withdraw before you change device.

## 7. Remove from this browser

**Wallet → Remove from this browser** deletes your keys and channel data from this browser. The app refuses while a
channel is open: withdraw first.

## 8. Sync across devices

With sync on, your chats, workspaces, agent documents and apps follow you to any device you restored from the same
key backup.

![Sync across devices: Sync this device, its status and Sync now](images/web/wallet-sync.jpg)

**To set it up:**

1. On the first device, [back up your keys](#2-back-up-your-keys).
2. On the second device, [restore from that backup](#6-restore-from-a-backup).
3. Within about a minute, your items appear.

Turn sync on or off for each device with **Sync this device**. The screen shows when it last synced, and **Sync now**
syncs at once.

**How your data is protected:**

- Everything is sealed on your device before it leaves, with a key made from your wallet keys.
- The service stores only the sealed copy. It cannot read it, and learns only the copy's size and when it changes.

**What is not synced:** pictures, spending history, spending limits and your channel. They stay on each device. Each
wallet's synced copy holds up to 2 MB; if your items do not fit, the oldest apps, then documents, then chats stay on
their own device only, and the app tells you.

## 9. iPhone and credit mode

iPhone browsers cannot run the wallet. There, a voucher becomes **credit** held by PayAsYouAsk instead of a balance in
your own channel. The **Credit mode** page in the app explains it.

- Credit is capped at one large voucher.
- A use is charged from credit only once it is served.
- You can export your credit key, to keep it or move it to another device.

Credit cannot be withdrawn. To hold your own balance, use a computer or an Android phone.

---

← [Agent, Build and workspaces](agent-build-workspaces.md) · Next: [Troubleshooting](troubleshooting.md) →
