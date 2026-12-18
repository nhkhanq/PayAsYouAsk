# Getting started

[← User guide](README.md)

From a voucher in your hand to a balance in your channel, in about two minutes.

## Contents

1. [What you need](#1-what-you-need)
2. [Open the app](#2-open-the-app)
3. [Find your way around](#3-find-your-way-around)
4. [Redeem a voucher](#4-redeem-a-voucher)
5. [Receive or give a gift link](#5-receive-or-give-a-gift-link)
6. [Top up from JoyID](#6-top-up-from-joyid)

## 1. What you need

| You need                                   | Why                                                                                                   |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| **Chrome or Edge** on a computer, or **Chrome on Android** | Your wallet is a Fiber node that runs inside the page. It needs a Chromium-based browser |
| **A voucher code, a gift link or CKB in a JoyID wallet** | That is where your balance comes from. You need no account, no card and no crypto exchange |

On an iPhone, the wallet cannot run in the browser. A voucher there becomes **credit** instead: see
[iPhone and credit mode](wallet.md#9-iphone-and-credit-mode).

> [!TIP]
> On Android you can add the app to your home screen from Chrome's menu (**Add to Home screen**). It then opens like any
> other app.

## 2. Open the app

The home page explains the idea in one screen. Choose **Get started** to open the app, or **See how it works** for the
three steps from voucher to answer.

<table>
  <tr><th>Computer</th><th>Phone</th></tr>
  <tr>
    <td><img src="images/web/landing.jpg" alt="The home page: Pay only for what you ask" width="560"></td>
    <td><img src="images/mobile/landing.jpg" alt="The home page on a phone" width="220"></td>
  </tr>
  <tr>
    <td><img src="images/web/landing-how-it-works.jpg" alt="How it works: from voucher to answer, step 1 Buy a voucher" width="560"></td>
    <td><img src="images/mobile/landing-how-it-works.jpg" alt="How it works on a phone" width="220"></td>
  </tr>
</table>

## 3. Find your way around

On a computer, the menu is the sidebar on the left. On a phone, open it with **☰** at the top left.

<table>
  <tr><th>Menu on a phone</th><th>What each entry does</th></tr>
  <tr>
    <td><img src="images/mobile/menu.jpg" alt="The menu on a phone" width="220"></td>
    <td>

| Entry                  | What it is for                                         |
| ---------------------- | ------------------------------------------------------ |
| Balance (top)          | What is **in your channel**. Tap it to open the wallet |
| **Chat**               | Ask any AI model, one paid message at a time           |
| **Images**             | Make a picture; you pay only if it is delivered        |
| **Agent**              | Have a long document written, part by part             |
| **Build**              | Have a small web app written and run                   |
| **Workspaces**         | Keep one field of work apart, with its own agents      |
| **Wallet**             | Redeem, gift, top up, withdraw, back up, set limits    |
| **Help**               | Short answers to common questions                      |
| **New chat**, Recents  | Start a chat, or reopen a saved one                    |
| **API for developers** | Pay per request from a script or an AI agent           |
| **Redeem a voucher**   | Go straight to the redeem screen                       |

</td>
  </tr>
</table>

The yellow bar **Your balance lives on this device. Back up your keys.** stays at the top until you back up your keys.
Do that early: see [Back up your keys](wallet.md#2-back-up-your-keys).

## 4. Redeem a voucher

1. Open **Wallet → Redeem**, or **Redeem a voucher** in the menu. Scanning the QR code on a printed voucher opens the
   same screen with the code filled in.
2. Enter the code (`PAYA-…`) and choose **Redeem**.
3. Wait while setup runs. The first time takes about two minutes, and each step shows its state:

| Step                 | What happens                                       | Time              |
| -------------------- | -------------------------------------------------- | ----------------- |
| **Code checked**     | Your reseller checks that the code is valid and unused | Seconds       |
| **Money on its way** | The voucher's value travels to your wallet on CKB  | About 1 minute    |
| **Channel opening**  | Your wallet opens a channel that only it can pay from | About 1.5 minutes |
| **Ready**            | Your balance is in your channel                    |                   |

<table>
  <tr>
    <td align="center"><b>Code checked</b></td>
    <td align="center"><b>Channel opening</b></td>
    <td align="center"><b>Redeemed</b></td>
  </tr>
  <tr>
    <td><img src="images/web/redeem-checking.jpg" alt="Setup step 1: Checking your code" width="300"></td>
    <td><img src="images/web/redeem-opening.jpg" alt="Setup step 3: Opening your channel, 1,000 CKB on its way" width="300"></td>
    <td><img src="images/web/redeem-done.jpg" alt="All steps done: Redeemed, the balance is in your channel" width="300"></td>
  </tr>
</table>

When setup ends, the app says **Redeemed!** with the amount now in your channel, and the balance at the top updates.

<table>
  <tr><th>Setup on a phone</th><th>The wallet afterwards</th><th>Your wallet on a computer</th></tr>
  <tr>
    <td><img src="images/mobile/redeem-steps.jpg" alt="Setup steps on a phone" width="200"></td>
    <td><img src="images/mobile/wallet.jpg" alt="The wallet on a phone with the balance in your channel" width="200"></td>
    <td><img src="images/web/wallet.jpg" alt="The wallet on a computer" width="420"></td>
  </tr>
</table>

**Good to know:**

- **You can leave the screen during setup.** Progress is saved and continues when you come back. Setup pauses while
  the tab is in the background.
- **Up to 162 CKB of the first voucher is a deposit, not a fee:** 100 CKB that your channel keeps and 62 CKB that your
  wallet keeps for network fees. Both are yours and come back when you withdraw. The wallet shows it as **Plus a 162
  CKB deposit, returned when you withdraw**.
- **A later voucher joins your channel.** The app closes the channel you have and opens one holding both, so you keep a
  single deposit and the new voucher adds its full value. This takes a few minutes, and chat waits until it is done.
- **The ID on the wallet card is not an address.** It names your device on the Fiber network. Never send CKB to it.

> [!NOTE]
> **Who holds your money?** It sits in a payment channel that your browser opened. Only your browser can pay from it.
> The reseller and the service receive only what each use costs.

## 5. Receive or give a gift link

### Receive a gift

Open the gift link you were sent. The app shows **Someone sent you AI uses!** Choose **Redeem now**, then follow the
same setup as [Redeem a voucher](#4-redeem-a-voucher).

![The gift page: Gift link received, Redeem now](images/web/gift-receive.jpg)

A gift link works once and expires 7 days after it was made. It is checked when you redeem: it may have expired or
been used by then.

### Give a gift

1. Open **Wallet → Gift**.
2. Enter an unused voucher code and choose **Make a gift link**.
3. Choose **Copy link** and send it to one person.

<table>
  <tr>
    <td><img src="images/web/gift-make.jpg" alt="The Gift screen with a voucher code entered, code blurred" width="420"></td>
    <td><img src="images/web/gift-link-ready.jpg" alt="Your gift link is ready, with Copy link and its expiry, link blurred" width="420"></td>
  </tr>
</table>

The links you made are kept on this device under **Gift links you made**, with their state (**Waiting to be
received** until someone redeems one). **Check again** refreshes the states. The reseller keeps no copy of a link, so a
link you remove cannot be shown again.

> [!IMPORTANT]
> Treat a gift link like cash: anyone who has it can redeem it. Your own voucher code still works too, and whichever is
> redeemed first wins.

## 6. Top up from JoyID

If you already hold testnet CKB in a JoyID wallet, you can move it into your channel without a voucher.

1. Open **Wallet → Top up**.
2. Enter the **Amount to spend (CKB)**. JoyID also sends 100 CKB as the channel's reserve, which comes back when you
   withdraw.
3. Choose **Top up from JoyID** and sign in the JoyID window that opens, within 4 minutes.
4. Wait about two minutes while the channel opens.

![The Top up from JoyID dialog](images/web/wallet-top-up.jpg)

If the app says your JoyID's CKB is still held by an earlier top-up that never went through, choose **Free my CKB**
and sign once. It moves all your JoyID's CKB to your own JoyID address in one transaction; only the network fee leaves
it. Then top up again.

> [!TIP]
> The JoyID window must open as a pop-up. If your browser blocks it, allow pop-ups for the site and try again. From the
> installed app, use the browser instead.

---

← [Resellers](reseller.md) · Next: [Chat and images](chat-and-images.md) →
