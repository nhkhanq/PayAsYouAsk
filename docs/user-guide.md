# User guide

How to use PayAsYouAsk: getting a balance, asking, making pictures and documents, building apps, keeping your work
in workspaces, and looking after your wallet.

> **Testnet preview.** PayAsYouAsk currently runs on the CKB test network. Vouchers carry test CKB only. Never send
> real funds to the app or to an address it shows.

## Contents

1. [Before you start](#1-before-you-start)
2. [Get a balance](#2-get-a-balance)
3. [How paying works](#3-how-paying-works)
4. [Chat](#4-chat)
5. [Images and videos](#5-images-and-videos)
6. [Agent: documents written step by step](#6-agent-documents-written-step-by-step)
7. [Build: small web apps](#7-build-small-web-apps)
8. [Workspaces](#8-workspaces)
9. [Your wallet](#9-your-wallet)
10. [Using more than one device](#10-using-more-than-one-device)
11. [iPhone and credit mode](#11-iphone-and-credit-mode)
12. [Troubleshooting](#12-troubleshooting)
13. [For developers and resellers](#13-for-developers-and-resellers)

## 1. Before you start

**What you need:**

- **A browser that can run your wallet.** On a computer, use a current Chrome or Edge; on Android, use Chrome. Your
  wallet is a Fiber node that runs inside the page, which needs a Chromium-based browser. iPhone browsers cannot run
  it; see [section 11](#11-iphone-and-credit-mode).
- **A voucher, a gift link or CKB in a JoyID wallet.** You do not need to buy cryptocurrency or create an account.

**Where your money lives:**

- It sits in a payment channel that your browser opens. Only your browser can pay from that channel.
- The reseller and the service receive only what each use costs.
- What you do not spend comes back to you when you [withdraw](#withdraw).

**Keep one tab open.** Your wallet runs in one window at a time, and it pauses while its tab is hidden. If you open
the app in a second window, the newest window takes over the wallet.

On Android you can install the app from the browser menu (**Add to Home screen**). It then opens like any other app.

## 2. Get a balance

### Redeem a voucher

1. Buy a voucher from a reseller. It comes as a code (`PAYA-…`), a printed card with a QR code, or a message.
2. Scan the QR code, or open **Wallet → Redeem** and enter the code.
3. Wait for setup. The first time takes about two minutes:

   | Step             | What happens                                           | Time              |
   | ---------------- | ------------------------------------------------------ | ----------------- |
   | Code checked     | Your reseller checks that the code is valid and unused | Seconds           |
   | Money on its way | The voucher's value travels to your wallet on CKB      | About 1 minute    |
   | Channel opening  | Your wallet opens a one-way channel to the reseller    | About 1.5 minutes |
   | Ready            | Your balance is in your channel                        |                   |

You can leave the screen during setup. Progress is saved, and it continues when you come back.

Up to 162 CKB of a voucher is a deposit, not a fee: 100 CKB that your channel keeps and 62 CKB that your wallet keeps
for transaction fees. Both are yours and come back when you withdraw. The first voucher pays it once. A later voucher
joins your channel: the app closes the channel you have and opens one holding both, so you keep a single deposit and
the new voucher adds its full value. Joining takes a few minutes, during which chat waits. A voucher must be worth at
least five deposits to open a channel.

### Receive a gift link

Someone can turn an unused voucher into a gift link. Open the link and choose **Redeem now**. A gift link works once
and expires. Treat it like cash: anyone who has the link can redeem it.

To make one yourself, go to **Wallet → Gift**, enter an unused voucher code and choose **Make a gift link**. Then send
the link to one person.

### Top up from JoyID

If you already hold CKB in a JoyID wallet, go to **Wallet → Top up**, enter the amount you want to spend, and sign in
the JoyID window that opens. A 100 CKB channel reserve is added on top of that amount; it comes back when you
withdraw.

If a top-up was refused because your JoyID coins are still held by an earlier attempt, choose **Free my CKB**. You
sign one transfer from your JoyID back to itself, and afterwards top-ups work again. Nothing leaves your wallet
except the network fee.

## 3. How paying works

Every message, picture, document step or app step is paid on its own, from your channel, in about one or two
seconds.

**Before you send,** the price is shown. It is set in US cents, shown in CKB at the current rate, and includes the
reseller's routing fee.

**After a use,** it shows one of these states:

| State                    | What it means                                                                                 | What to do                                                                      |
| ------------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **Paid**                 | The payment succeeded. A receipt shows the price, the fee and the payment's ID                | Nothing                                                                         |
| **Delivered**            | An image or video arrived, and only now was it charged                                        | Save it                                                                         |
| **Not charged**          | The use failed or was refused, and the payment was cancelled. The money stays in your channel | Try again if you like                                                           |
| **We can't confirm yet** | The network has not answered yet                                                              | Choose **Check again**. The app checks the same payment, so you never pay twice |
| **Price changed**        | The price rose between the quote and the payment. Nothing was paid                            | Send again at the new price                                                     |
| **Limit reached**        | A spending limit you set would be passed. Nothing was paid                                    | Raise the limit in **Wallet → Spending limits**, or wait until tomorrow         |

The app never pays a second time for a use whose first payment it could not confirm. Until such a use is settled,
the app waits before starting a new paid use.

## 4. Chat

1. Open **Chat** and pick a model. If you leave it on **Auto**, the app chooses the cheapest model that suits your
   question; the most it can cost is shown next to it.
2. Type your message, check the price, and send.

**More you can do:**

- **Attach a text file.** Use **+**, then **Attach a text file**, for text or code the AI should read with your
  message. The file becomes part of the message, so you pay for exactly what is sent. Images and PDFs cannot be
  attached yet.
- **Document mode.** Use **+**, then **Document**, for one long answer of up to about 2,000 words. You can save it
  as a Word or PDF file. It costs more than a message, and the price is shown first. Making the file itself is free:
  it is built on your device.
- **Web tools.** Use **+**, then **Search the web** or **Summarize a web page**. Each tool is a small payment of its
  own, shown before you confirm. The result is attached to your next message, so the AI answers from it and you see
  exactly what it read.
- **Charts.** In a workspace whose agents have the Charts skill, an answer can include a chart that the app draws for
  you.
- **Saved chats.** Your recent chats are kept in this browser and listed in the sidebar. **New chat** starts a fresh
  one. Chats are never sent to the service to be stored; with sync on, only a sealed copy is (see
  [section 10](#10-using-more-than-one-device)).

## 5. Images and videos

1. Open **Images** and describe the picture.
2. Pick a model and a shape, or leave the shape on **Auto**: the app then follows any size your description names,
   and makes a square otherwise.
3. Check the price and send.

**You pay only for a picture that arrives.** The payment is held while the picture is made. It is completed when the
picture is delivered, and cancelled if making it fails or is refused. Where short videos are offered, they work the
same way.

Pictures you receive are kept in this browser, up to 40. Use **Save image** to keep a copy as a file.

## 6. Agent: documents written step by step

The Agent writes a longer document than one message can hold, one paid part at a time.

1. Open **Agent** and describe the **Goal**.
2. Choose **Suggest what to cover**. This plan is one paid message.
3. Pick the parts you want. The button shows the most the document can cost, for example **Write it, up to 0.9 CKB**.
4. Choose **Write it**. Each part is paid as its own message, and none goes above the amount you approved.
5. When it is done, save the document as a Word or PDF file.

**Need more for the next part?** The agent stops and asks you first. You can allow more or stop there.

**Run interrupted?** A run that stops keeps what it wrote. You can continue it later with the parts that are left.

Finished documents are kept in this browser (up to 30) and listed in the sidebar while you are on the Agent screen.

## 7. Build: small web apps

Build makes a small web app (React and TypeScript) from a description.

1. Open **Build**, describe the app, and choose **Build it**.
2. The agent plans the files; the plan is one paid message.
3. You approve the estimate. The agent then writes one file per paid step, runs the app in the preview, and pays for
   a fix step if something breaks.
4. Watch it in **Preview**, or read the files in **Code**.
5. Ask for changes in the box under the steps. Each change is a paid step, with its price shown first.

**Versions.** Every paid step saves a version, and you can go back to an earlier one.

**Sharing.** **Share** gives a link that anyone can open for 7 days. A shared app runs sandboxed, apart from this site
and your wallet, and is marked as made by a user.

Apps run only in the preview frame and can read nothing of your wallet. They are kept in this browser.

## 8. Workspaces

A workspace keeps one field of work apart: its own instructions, notes, specialist agents and daily budget. The
**Chat**, **Images**, **Agent** and **Build** entries in the menu are the general space; a workspace is a space of its
own.

**Create one:**

1. Open **Workspaces** and choose **New workspace**.
2. Start from a template (Crypto & DeFi, Programming, Marketing & Content, Online selling, Research & News) or from
   **Blank workspace**.
3. Adjust the name, instructions, notes and agents, then save.

**Inside a workspace:**

- **Instructions and notes** go at the start of every message you send there, inside the price you see. Keep them
  short: they are paid for with every message.
- **Agents** are specialists with a role and, if you choose, their own model. Type `@` and the agent's name to ask
  one. An agent can hand a request over to Images, Agent or Build.
- **Skills** let an agent use a paid web tool (search the web, summarize a page, the CKB price) or draw charts. When
  the agent you are asking has tool skills, they appear as buttons above the message box.
- **Daily budget** is the most the workspace's uses may cost in one day, on top of your wallet's own limits.
- **Chats, pictures, documents and apps** made in a workspace are listed only inside it.

**Switch** between spaces from the **Workspaces** page, or with the mode picker beside the message box. The app does
not switch while a payment is not yet settled.

**Delete** a workspace from its card with the bin icon; the app asks you to confirm first. Its chats, documents, apps
and pictures are kept and move back to the general space.

You can keep up to 20 workspaces.

## 9. Your wallet

**Wallet** shows your balance and holds everything that keeps your money safe.

### Back up your keys

Do this first. Go to **Wallet → Back up your keys**, choose a password of at least 12 characters, and save the file
somewhere safe. The backup restores your keys and any CKB they hold on chain.

> A backup cannot bring back a channel's balance if this browser's data is lost. **Withdraw before you clear site
> data, reset the browser or change device.**

### Spending limits

Under **Wallet → Spending limits** you can set the most this device may spend in a day, overall and per model, fees
included. Leave a field empty for no limit. Limits never block a withdrawal.

### Withdraw

**Wallet → Withdraw** closes your channel and sends what you did not spend, plus the 100 CKB reserve, to a CKB address
you choose (`ckt1…` on testnet). The app checks the address, shows what the withdrawal takes, and asks before it
closes the channel.

Closing a channel cannot be undone. To use the app again afterwards, redeem a voucher or top up.

To take out **only part** of your balance, enter an amount. Fiber cannot take money out of an open channel, so the app
closes the channel to your wallet's own keys, sends the amount to the address, and opens a channel again with the
rest. It takes a few minutes, and chat waits until the new channel is ready. You pay small network fees for the
close, the send and the new channel. At least about 61 CKB can be sent (the smallest amount an address can hold), and at
least 10 CKB must stay; otherwise withdraw everything.

### Restore from a backup

On a new browser, go to **Wallet → Restore from a backup**, pick the backup file and enter its password. Your keys,
and the CKB they hold on chain, come back. A channel whose data was lost does not.

### Remove from this browser

**Wallet → Remove from this browser** deletes your keys and channel data from this browser. The app refuses while a
channel is open: withdraw first.

## 10. Using more than one device

With sync on, your chats, workspaces, agent documents and apps follow you to any device you have restored from the
same key backup.

**How your data is protected:**

- Everything is sealed on your device before it leaves, with a key made from your wallet keys.
- The service stores only the sealed copy. It cannot read it, and it learns only the copy's size and when it
  changes.

**What is not synced:** pictures, spending history, spending limits and your channel. They stay on each device.

**To set it up:**

1. On the first device, back up your keys.
2. On the second device, restore from that backup.
3. Within about a minute, your items appear.

Turn sync off or on for a device under **Wallet → Sync across devices**. You can also see when it last synced there,
and sync at once with **Sync now**.

Each wallet's synced copy holds up to 2 MB. If your items do not fit, the oldest apps, then documents, then chats
stay on their own device only, and the app tells you.

## 11. iPhone and credit mode

iPhone browsers cannot run the wallet. There, a voucher becomes **credit** held by PayAsYouAsk instead of a balance
in your own channel. The **Credit mode** page in the app explains it.

**How credit works:**

- Credit is capped at one large voucher.
- A use is charged from credit only once it is served.
- You can export your credit key, to keep it or move it to another device.

Credit cannot be withdrawn. To hold your own balance, use a computer or an Android phone.

## 12. Troubleshooting

| Problem                                      | What to do                                                                                                                                            |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **"We can't confirm yet"** stays on screen   | Keep the tab open and in front, then choose **Check again**. A hidden tab pauses the wallet. The same payment is checked; you are never charged twice |
| Setup stopped part way                       | Open **Redeem** again. Saved progress continues from where it stopped. Do not enter a new code for the same voucher                                   |
| The wallet light is dark or pulsing          | The wallet is starting or reconnecting. Wait a few seconds with the tab in front                                                                      |
| A message was refused with **Limit reached** | Raise the limit in **Wallet → Spending limits**, or the workspace's daily budget                                                                      |
| A top-up from JoyID says your coins are held | Choose **Free my CKB** and sign the transfer, then top up again                                                                                       |
| The app is open in two windows               | The wallet runs in the window opened last. Close the other one, or continue in the newest                                                             |
| You want to change browser or device         | Back up your keys, withdraw, then restore on the new device and redeem or top up there                                                                |

Short answers to common questions are also under **Help** in the app.

## 13. For developers and resellers

- **Developers and AI agents.** The **API** page walks through one paid request step by step. The
  [`payasyouask` command-line client and MCP server](../apps/agent-cli/README.md) let a script or an AI agent pay
  per call from its own Fiber node, with no API key.
- **Resellers.** The [reseller kit](../apps/reseller/README.md) issues vouchers (including printable cards with QR
  codes), redeems them on CKB and shows vouchers, channels, fees and float.
- **How it works inside.** See [architecture.md](architecture.md) and the [glossary](glossary.md).
