# Chat and images

[← User guide](README.md)

Every message and every picture is its own payment from your channel. You see the price before you send, and a
receipt after.

## Contents

1. [How paying works](#1-how-paying-works)
2. [Chat](#2-chat)
3. [Receipts](#3-receipts)
4. [More you can do in chat](#4-more-you-can-do-in-chat)
5. [Images](#5-images)

## 1. How paying works

Each use is paid on its own, from your channel, in about one or two seconds. The price is set in US cents, shown in CKB
at the current rate, and includes the reseller's routing fee.

After a use, it shows one of these states:

| State                    | What it means                                                                         | What to do                                                    |
| ------------------------ | ------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **Paid**                 | The payment succeeded. A receipt shows the price, the fee and the payment's ID        | Nothing                                                       |
| **Delivered**            | A picture arrived, and only now was it charged                                        | Save it                                                       |
| **Not charged**          | The use failed or was refused, and the payment was cancelled. The money stays in your channel | Try again if you like                                 |
| **We can't confirm yet** | The network has not answered yet                                                      | Choose **Check again**. The same payment is checked, so you never pay twice |
| **Price changed**        | The price rose between the quote and the payment. Nothing was paid                    | Send again at the new price                                   |
| **Limit reached**        | A spending limit you set would be passed. Nothing was paid                            | Raise the limit in **Wallet → Spending limits**, or wait until tomorrow |

> [!NOTE]
> The app never pays a second time for a use whose first payment it could not confirm. Until such a use is settled, it
> waits before starting a new paid use.

## 2. Chat

1. Open **Chat**. Pick a suggestion to fill the message box, or type your own question.
2. Leave the model on **Auto**, or pick one. **Auto** chooses the cheapest model that suits your question.
3. Check the price next to the model, for example **Up to 0.93¢ a message**, and send with **↑**.

<table>
  <tr><th>Computer</th><th>Phone</th></tr>
  <tr>
    <td><img src="images/web/chat-start.jpg" alt="The chat screen: Ask anything, with suggestions and the price" width="560"></td>
    <td><img src="images/mobile/chat-ready.jpg" alt="A question ready to send on a phone, Up to 0.93 cents" width="220"></td>
  </tr>
</table>

**What does a message cost?** Choose **ⓘ** next to the price. It explains what **Auto** picks and the most one message
can cost, the reseller's fee included.

<table>
  <tr>
    <td><img src="images/web/chat-price.jpg" alt="The price details: Auto picks the cheapest model that fits" width="560"></td>
    <td><img src="images/mobile/chat-price.jpg" alt="The price details on a phone" width="220"></td>
  </tr>
</table>

The answer appears in the chat, marked **Paid** once its payment succeeded.

![A paid answer: a plan for a cheap weekend trip](images/web/chat-answer.jpg)

**Long answers.** A message is priced for a set length. If the answer reaches it, the app says so under the answer:
**The answer stops here: it reached the length this use was priced for.** For a longer text, use document mode (below)
or [the Agent](agent-build-workspaces.md#1-agent-documents-written-step-by-step).

![The end of an answer: the length notice, Paid, copy and Receipt](images/web/chat-paid.jpg)

Under each answer you can **copy** it or open its **Receipt**.

## 3. Receipts

Choose **Receipt** under an answer or a picture to see exactly what was paid.

![The receipt of a chat answer: price, reseller fee, payment ID and time](images/web/chat-receipt.jpg)

| Line             | What it shows                                                                   |
| ---------------- | ------------------------------------------------------------------------------- |
| **Price**        | What the use cost, in US cents and in CKB                                       |
| **Reseller fee** | The part of the price that your reseller's node kept as its routing fee         |
| **Payment**      | The payment's ID on the Fiber network                                           |
| **Time**         | When it was paid                                                                |

## 4. More you can do in chat

Choose **+** next to the model to add to your message:

| Option                   | What it does                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------- |
| **Attach a text file**   | Adds text or code for the AI to read. The file becomes part of the message, so you pay for exactly what is sent. Images and PDFs cannot be attached yet |
| **Document**             | One long answer of up to about 2,000 words, which you can save as a Word or PDF file. It costs more than a message, and the price is shown first. Making the file is free: it is built on your device |
| **Search the web**       | A small paid web search. The result is attached to your next message                               |
| **Summarize a web page** | A small paid summary of a page. The result is attached to your next message                        |

**Saved chats.** Your recent chats are kept in this browser and listed under **Recents**. **New chat** starts a fresh
one. Chats are never stored by the service; with sync on, only a sealed copy is (see
[Sync across devices](wallet.md#8-sync-across-devices)).

## 5. Images

1. Open **Images** and describe the picture.
2. Pick a model, and a shape, or leave the shape on **Auto**: the app then follows any size your description names,
   and makes a square otherwise.
3. Check the price, for example **1.08¢ an image**, and send.

<table>
  <tr><th>Computer</th><th>Phone</th></tr>
  <tr>
    <td><img src="images/web/image-delivered.jpg" alt="A watercolor fox reading a book, marked Delivered, with Save image" width="560"></td>
    <td><img src="images/mobile/images.jpg" alt="The Images screen on a phone: Dream it up" width="220"></td>
  </tr>
</table>

> [!TIP]
> **You pay only for a picture that arrives.** The payment is held while the picture is made. It completes when the
> picture is **Delivered**, and is cancelled, **Not charged**, if making it fails or is refused. Where short videos
> are offered, they work the same way.

Choose **Save image** to keep a copy as a file. Pictures are kept in this browser, up to 40, and listed under **Your
images**. The receipt works as in chat:

![The receipt of a delivered picture](images/web/image-receipt.jpg)

---

← [Getting started](getting-started.md) · Next: [Agent, Build and workspaces](agent-build-workspaces.md) →
