# Glossary

| Term                        | Meaning                                                                                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **User**                    | A person who uses AI in the PayAsYouAsk app and pays per use                                                                                                       |
| **Reseller**                | A business that sells vouchers for local money and runs a Fiber node that routes its users' payments, earning a fee on each                                        |
| **Service**                 | The PayAsYouAsk server that prices each use, calls the model providers and receives the payments                                                                   |
| **Use**                     | One chat message or one image; each is paid on its own                                                                                                             |
| **Voucher**                 | A single-use code bought from a reseller; redeeming it funds the user's channel                                                                                    |
| **Redeem**                  | Enter a voucher in the app so that its value reaches the user's node                                                                                               |
| **Channel**                 | A Fiber payment channel; the user's is one-way, from the user's node to the reseller's                                                                             |
| **One-way channel**         | A private channel in which money can flow only from the side that opened it; unspent money returns to that side on close                                           |
| **Reserve**                 | The part of a channel's funds (100 CKB) kept to pay for closing it; returned on close                                                                              |
| **Invoice**                 | A payment request from the service for one use: amount, payee, payment hash                                                                                        |
| **Preimage**                | The secret whose hash an invoice names; Fiber gives it to the payer when the payment succeeds                                                                      |
| **L402**                    | A way to charge for an HTTP request: the server answers `402 Payment Required` with an invoice and a token, and the client retries with the token and the preimage |
| **Hold invoice**            | An invoice the service settles only after delivering the image, or cancels so that the money stays with the user                                                   |
| **Delivered / not charged** | The two ends of an image: settled after delivery, or cancelled                                                                                                     |
| **Routing fee**             | The fee a Fiber node keeps for forwarding a payment; a reseller's commission                                                                                       |
| **Receipt**                 | The record of one paid use: price, fee, payment hash, time                                                                                                         |
| **Credit**                  | Prepaid value held by the service, used where the browser cannot run a Fiber node (iPhone)                                                                         |
| **Withdraw**                | Close the channel so that the unspent balance goes to an address the user chooses                                                                                  |
| **Key backup**              | An encrypted copy of the browser node's keys; it restores the node and the money its keys hold on chain, not the balance of a channel whose data was lost          |
| **Fiber node**              | Software that holds payment channels and sends or receives Fiber payments                                                                                          |
| **In-page node**            | A Fiber node running inside the user app in the browser                                                                                                            |
| **CKB**                     | The Nervos Common Knowledge Base, the layer-1 chain Fiber settles on; also its native token                                                                        |
| **JoyID**                   | A passkey wallet; a user who holds CKB can fund a channel from it without a seed phrase                                                                            |
| **Workspace**               | A space for one field of work in the app, with its own instructions, notes, agents and daily budget                                                                |
| **Workspace agent**         | A specialist inside a workspace, asked with `@Name`; it has a role, and may have its own model and skills                                                          |
| **Skill**                   | What a workspace agent can do besides answering: a paid web tool, or drawing charts                                                                                |
| **Paid tool**               | A service call sold on its own over L402, such as web search or a page summary                                                                                     |
| **Agent run**               | A document the Agent writes part by part, each part a paid message, within an estimate the user approved                                                           |
| **Build step**              | One paid message of the app builder: a plan, a file, a fix or a change                                                                                             |
| **Spending limit**          | The most a device may spend in a day, overall or per model; set by the user and checked before every payment                                                       |
| **Sync**                    | Copying chats, workspaces, documents and apps across the user's devices, sealed on the device so the service cannot read them                                      |
