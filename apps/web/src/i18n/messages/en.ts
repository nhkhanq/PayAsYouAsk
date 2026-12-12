export const en = {
  "app.skipToContent": "Skip to content",
  "app.notice":
    "Preview build for the Fiber Network Product Hackathon. It runs on testnet: never use " +
    "real funds.",
  "app.documentTitle": "{screen} - {brand}",
  "nav.label": "Main",
  "nav.chat": "Chat",
  "nav.images": "Images",
  "nav.wallet": "Wallet",
  "nav.help": "Help",
  "language.label": "Language",
  "language.name": "English",
  "screen.comingSoon": "{screen} is coming. Nothing on this screen is real yet.",
  "chat.title": "Chat",
  "chat.empty": "Ask any top AI model, and pay a few cents for each use.",
  "chat.model": "Model",
  "chat.prompt": "Your message",
  "chat.price":
    "Next message with {model}: {cents} US cents ({ckb}), plus a reseller fee of up to {fee}.",
  "chat.priceSimulated": "Simulated price",
  "chat.priceLoading": "Getting the price of the next message…",
  "chat.priceUnavailable":
    "We could not get the price right now. Nothing can be sent until the price is shown.",
  "chat.notConfigured": "Chat payments are not set up on this build.",
  "chat.send": "Pay and send",
  "chat.checkAgain": "Check again",
  "chat.messages": "Messages",
  "chat.state.paying": "Paying…",
  "chat.state.answering": "Paid. Answering…",
  "chat.state.done": "Paid",
  "chat.state.unknown":
    "We can't confirm yet that this message was paid. We keep checking the same payment: you " +
    "will never pay twice for it.",
  "chat.state.notYet":
    "Not paid yet: your node is getting ready. Check again to try the same payment.",
  "chat.state.notPaid": "This payment did not go through. Nothing was paid.",
  "chat.state.noFunds":
    "Not enough in your channel for this message. Nothing was paid. Add money in the Wallet first.",
  "chat.state.refused": "This message was not sent. Nothing was paid ({code}).",
  "chat.state.contentRefused":
    "This message was refused by moderation ({category}). Not charged: nothing was paid.",
  "chat.category.sexual": "sexual content",
  "chat.category.hate": "hate",
  "chat.category.harassment": "harassment",
  "chat.category.self-harm": "self-harm",
  "chat.category.violence": "violence",
  "chat.category.illicit": "illicit activity",
  "chat.category.other": "other",
  "chat.state.priceChanged":
    "The price changed before paying. Nothing was paid. Check the new price and send again.",
  "chat.state.answerAgain":
    "Paid. We could not get the answer yet; check again to ask with the same payment.",
  "chat.state.alreadyAnswered":
    "Paid. This answer was already delivered and cannot be shown again.",
  "chat.state.answerRefused": "Paid. The service refused to answer ({code}).",
  "chat.receipt": "Paid {cents} US cents ({ckb}) + fee {fee} · payment {hash} · {time}",
  "chat.balance": "{amount} in your channel",
  "chat.simulatedAnswer": "Simulated answer",
  "chat.limit.DAILY_LIMIT_REACHED":
    "Not sent: this message would go above your daily limit. Nothing was paid.",
  "chat.limit.MODEL_LIMIT_REACHED":
    "Not sent: this message would go above your daily limit for {model}. Nothing was paid.",
  "chat.limit.SPENDING_UNREADABLE":
    "Not sent: your spending limits could not be read on this device. Save them again below. " +
    "Nothing was paid.",
  "limits.title": "Spending limits",
  "limits.lead":
    "Set the most this device may pay in a day, price and reseller fee included. A message " +
    "that would go above a limit is not sent. Limits never stop a withdrawal.",
  "limits.spentToday":
    "Spent today: {amount}. A payment we can't confirm yet counts as spent until we can.",
  "limits.unreadable":
    "Your saved limits could not be read. Saving limits again starts today's count from zero.",
  "limits.daily": "Daily limit (CKB)",
  "limits.model": "Daily limit for {model} (CKB)",
  "limits.hint": "Leave a field empty for no limit. A day starts at midnight on this device.",
  "limits.save": "Save limits",
  "limits.saved": "Limits saved on this device.",
  "limits.invalid": "Enter each limit in CKB, like 20 or 2.5, or leave it empty.",
  "limits.notSaved": "Limits could not be saved on this device. Nothing changed.",
  "images.title": "Images",
  "images.empty": "Images are charged only when they are delivered.",
  "images.prompt": "Describe the image",
  "images.price":
    "Next image with {model}: {cents} US cents ({ckb}), plus a reseller fee of up to {fee}. " +
    "It is held in your channel while the image is made and charged only if it is delivered.",
  "images.priceSimulated": "Simulated price",
  "images.priceLoading": "Getting the price of the next image…",
  "images.priceUnavailable":
    "We could not get the price right now. No image can be made until the price is shown.",
  "images.notConfigured": "Image payments are not set up on this build.",
  "images.send": "Hold payment and make image",
  "images.checkAgain": "Check again",
  "images.gallery": "Your images",
  "images.balance": "{amount} in your channel",
  "images.held": "{amount} of it is held for an image, not spent",
  "images.state.paying": "Sending the payment…",
  "images.state.notYet":
    "Not sent yet: your node is getting ready. Nothing is held. Check again to send the same " +
    "payment.",
  "images.state.held":
    "Payment held: {amount} stays in your channel, not spent. It is charged only if the image " +
    "is delivered.",
  "images.state.generating": "Generating… {amount} is held in your channel, not spent.",
  "images.state.unknown":
    "We can't confirm yet. A held amount is charged only if the image is delivered. We keep " +
    "checking the same payment: you will never pay twice for it.",
  "images.state.delivered": "Delivered and charged",
  "images.state.fetchAgain":
    "Delivered and charged. The image did not download yet: check again to fetch it.",
  "images.state.notDownloaded":
    "Delivered and charged, but the image could not be downloaded ({code}).",
  "images.state.notChargedRefused":
    "Not charged: the provider refused this prompt. The held amount was released; your " +
    "balance is unchanged.",
  "images.state.notChargedFailed":
    "Not charged: the image could not be made ({code}). The held amount was released; your " +
    "balance is unchanged.",
  "images.state.refused": "This image was not started. Nothing was paid ({code}).",
  "images.state.priceChanged":
    "The price changed before paying. Nothing was paid. Check the new price and try again.",
  "images.receipt": "Charged {cents} US cents ({ckb}) + fee {fee} · payment {hash} · {time}",
  "images.simulated": "Simulated image",
  "images.alt": "Image for: {prompt}",
  "wallet.title": "Wallet",
  "wallet.empty": "Your balance will show here, in your channel.",
  "wallet.giftLink": "Give a voucher as a gift",
  "wallet.redeemLink": "Redeem a voucher",
  "wallet.error": "This did not finish. Nothing was sent; reload the page and try again.",
  "backup.title": "Key backup",
  "backup.prompt": "Save a backup of your keys. Your balance is in your channel, on this device.",
  "backup.lead":
    "A backup restores your node's keys and the money they hold on chain. It cannot bring back " +
    "the balance in your channel if this browser's data is lost: withdraw first.",
  "backup.password": "Backup password",
  "backup.passwordAgain": "Type the password again",
  "backup.passwordNote":
    "We never see this password and cannot reset it. Without it, the backup cannot be opened.",
  "backup.save": "Save backup file",
  "backup.saving": "Encrypting…",
  "backup.saved": "Backup file saved. Keep it and its password apart from this device.",
  "backup.BACKUP_PASSWORD_TOO_SHORT": "Use at least {min} characters.",
  "backup.BACKUP_PASSWORDS_DIFFER": "The two passwords are different. Type them again.",
  "restore.title": "Restore from a backup",
  "restore.file": "Backup file",
  "restore.submit": "Restore keys",
  "restore.BACKUP_UNREADABLE":
    "This file could not be opened with this password. Check the password, or choose another file.",
  "restore.BACKUP_VERSION_UNSUPPORTED":
    "This backup was made by a newer version of the app. Update the app, then try again.",
  "restore.RESTORE_CHANNEL_EXISTS":
    "This browser already has a channel with its own keys. Withdraw it before restoring other " +
    "keys.",
  "restore.RESTORE_FUNDS_PRESENT":
    "The keys in this browser hold money on chain. Send it to your address before restoring " +
    "other keys.",
  "restore.RESTORE_FUNDS_UNKNOWN":
    "We can't check yet whether the keys in this browser hold money, so nothing was replaced. " +
    "Try again shortly.",
  "restore.RESTORE_SETUP_IN_PROGRESS":
    "A voucher is being redeemed into the keys in this browser: its money may still be on its " +
    "way to them, or a channel may still be opening with it. Nothing was replaced. Open Redeem a " +
    "voucher to follow the setup: let it finish, or choose Start again with a code. While the " +
    "app is open, your node keeps checking it, and lets an open with no channel go about ten " +
    "minutes after it was asked.",
  "restore.RESTORE_SETUP_STOPPED_TRANSFER":
    "You stopped a voucher setup, and its money may still be on its way to the keys in this " +
    "browser. Nothing was replaced. Keep the app open and try again in about ten minutes: your " +
    "node keeps checking the transfer. If the money does not arrive, contact the reseller who " +
    "sold the voucher.",
  "restore.RESTORE_SETUP_STOPPED_OPEN":
    "You stopped a voucher setup after your node asked for its channel, and that channel may " +
    "still appear. Nothing was replaced. Keep the app open and try again in about ten minutes: " +
    "your node keeps checking for the channel.",
  "restore.done": "Keys restored. The page reloads to start your node with them.",
  "restore.channelNote":
    "Money that was in a channel when this browser's data was lost cannot be recovered from the " +
    "keys alone.",
  "withdraw.title": "Withdraw",
  "withdraw.lead":
    "Close your channel and send the balance in your channel to an address you choose, such as " +
    "your JoyID address or an exchange deposit address.",
  "withdraw.address": "Address to receive your balance",
  "withdraw.submit": "Withdraw",
  "withdraw.closing": "Closing your channel…",
  "withdraw.ADDRESS_INVALID": "This is not a CKB address. Check what you typed.",
  "withdraw.ADDRESS_NETWORK_MISMATCH":
    "This address is for another network. Use a testnet address; it starts with ckt1.",
  "withdraw.WITHDRAW_NO_CHANNEL": "You have no open channel to withdraw.",
  "withdraw.WITHDRAW_PAYMENT_IN_FLIGHT":
    "A payment is still being confirmed. Withdraw once it is done.",
  "withdraw.reached": "Withdrawn. Your balance was sent to {address} in transaction {txHash}.",
  "withdraw.failed":
    "Your channel was closed by force, so your balance did not go to this address. It stays " +
    "with this device's keys.",
  "withdraw.timeout":
    "We can't confirm yet that your channel is closed. Keep this page open; we keep checking.",
  "fund.title": "Fund from JoyID",
  "fund.lead":
    "Already hold CKB? Move some from your JoyID wallet into your channel. It stays yours: " +
    "unspent money comes back when you withdraw.",
  "fund.amount": "Amount (CKB)",
  "fund.reserveNote":
    "100 CKB of this stays in your channel as a reserve and comes back when you withdraw. The " +
    "reseller adds 100 CKB of its own.",
  "fund.submit": "Fund from JoyID",
  "fund.sign": "Sign in JoyID",
  "fund.cancel": "Cancel",
  "fund.opening": "Preparing your channel…",
  "fund.waitingSignature":
    "Sign the transaction in JoyID within 4 minutes. If you closed JoyID, tap Cancel.",
  "fund.confirming": "Your channel is being opened. This takes about two minutes.",
  "fund.ready": "Your channel is ready. The balance in your channel is {amount} CKB.",
  "fund.notFunded": "Not funded. No channel was opened and nothing left your JoyID wallet.",
  "fund.timeout":
    "We can't confirm yet whether your channel is open. Keep this page open; we keep checking.",
  "fund.FUND_BELOW_MINIMUM": "The reseller needs at least {amount} CKB to open a channel.",
  "fund.JOYID_BALANCE_TOO_LOW":
    "Your JoyID wallet does not hold enough CKB for this amount and the network fee.",
  "fund.JOYID_POPUP_UNSUPPORTED":
    "JoyID cannot open from the installed app. Open this page in your browser.",
  "fund.JOYID_POPUP_BLOCKED":
    "Your browser blocked the JoyID window. Allow pop-ups for this site and try again.",
  "fund.JOYID_SUB_KEY_UNSUPPORTED":
    "This JoyID device key cannot fund a channel yet. Use the device that created your JoyID " +
    "account.",
  "fund.FUND_OPEN_REFUSED":
    "The reseller did not accept the channel now. Nothing left your wallet. Try again in a few " +
    "minutes.",
  "fund.FUND_SPEND_ABOVE_AMOUNT":
    "This transaction would take more than you asked, so it was not signed. Nothing left your " +
    "wallet.",
  "fund.FUND_NO_WALLET_INPUT":
    "This transaction would take more than you asked, so it was not signed. Nothing left your " +
    "wallet.",
  "fund.FUND_TX_CHANGED":
    "This transaction would take more than you asked, so it was not signed. Nothing left your " +
    "wallet.",
  "fund.FUND_UNAVAILABLE": "Funding from JoyID is not available on this page yet.",
  "sweep.lead": "Money held on chain by this device's keys, outside your channel: {amount} CKB.",
  "sweep.submit": "Send it to this address",
  "sweep.reached": "Sent in transaction {txHash}.",
  "sweep.failed": "The network refused this transaction. Nothing was sent.",
  "sweep.timeout":
    "We can't confirm yet that it was sent (transaction {txHash}). We keep checking.",
  "sweep.SWEEP_NOTHING_TO_SEND": "There is nothing on chain to send.",
  "sweep.SWEEP_TOO_SMALL":
    "The amount on chain is too small to send: a CKB cell needs at least 61 CKB.",
  "sweep.SWEEP_SETUP_OPENING":
    "Your node has asked for a channel with this money, and the money is in use until the node " +
    "lists that channel. Nothing was sent. While the app is open, your node keeps checking. If " +
    "no channel is listed about ten minutes after it asked, sending is allowed again, though we " +
    "can't confirm yet that the open did not go through. Open Redeem a voucher to follow the " +
    "setup, then try again.",
  "sweep.SWEEP_CHANNEL_OPENING":
    "A channel is being opened with this money. Wait until it is ready.",
  "clear.title": "Remove this node from this browser",
  "clear.lead": "This deletes your node's keys and channel data from this browser.",
  "clear.CLEAR_CHANNEL_OPEN":
    "You have an open channel. Withdraw first: once this browser's data is gone, the balance in " +
    "your channel cannot be recovered, not even from a backup.",
  "clear.CLEAR_SETUP_IN_PROGRESS":
    "A voucher is being redeemed into this node: its money may still be on its way to these " +
    "keys, or a channel may still be opening with it. Nothing was removed. Open Redeem a voucher " +
    "to follow the setup: let it finish, or choose Start again with a code. While the app is " +
    "open, your node keeps checking it, and lets an open with no channel go about ten minutes " +
    "after it was asked.",
  "clear.CLEAR_SETUP_STOPPED_TRANSFER":
    "You stopped a voucher setup, and its money may still be on its way to this node's keys. " +
    "Nothing was removed. Keep the app open and try again in about ten minutes: your node keeps " +
    "checking the transfer. If the money does not arrive, contact the reseller who sold the " +
    "voucher.",
  "clear.CLEAR_SETUP_STOPPED_OPEN":
    "You stopped a voucher setup after this node asked for its channel, and that channel may " +
    "still appear. Nothing was removed. Keep the app open and try again in about ten minutes: " +
    "your node keeps checking for the channel.",
  "clear.CLEAR_NO_BACKUP":
    "You have not saved a backup of your keys. Without one, any money these keys hold on chain " +
    "is lost when you remove them.",
  "clear.confirm": "I understand what will be lost",
  "clear.submit": "Remove",
  "gift.title": "Gift",
  "gift.receive.lead": "You opened a gift link for AI uses.",
  "gift.receive.ready":
    "Gift link received. The reseller checks it only when you redeem it: it may have expired, or " +
    "it may already have been redeemed.",
  "gift.receive.redeem": "Go to redeem",
  "gift.receive.note": "The gift stays on this page until you reload it; the link still holds it.",
  "gift.invalid.VOUCHER_FORMAT_INVALID":
    "This gift link is broken. Ask the person who sent it to send it again.",
  "gift.invalid.VOUCHER_CHECKSUM_INVALID":
    "A character in this gift link is wrong. Ask the person who sent it to send it again.",
  "gift.give.lead":
    "Turn a voucher you have not redeemed into a link for one friend. The link works once and " +
    "expires after a set time.",
  "gift.give.codeLabel": "Your voucher code",
  "gift.give.submit": "Make a gift link",
  "gift.give.sending": "Making the link…",
  "gift.give.made": "Your gift link is ready. Send it to one person.",
  "gift.give.linkLabel": "Gift link",
  "gift.give.copy": "Copy link",
  "gift.give.copied": "Copied",
  "gift.give.copiedNotice": "Gift link copied.",
  "gift.give.expires": "It expires on {date}.",
  "gift.give.bearer":
    "Until it is redeemed, anyone with the link can redeem it. Your own code still works, and " +
    "whichever is redeemed first uses the voucher.",
  "gift.give.VOUCHER_FORMAT_INVALID": "This is not a voucher code. Check what you typed.",
  "gift.give.VOUCHER_CHECKSUM_INVALID": "A character in this code is wrong. Check what you typed.",
  "gift.give.VOUCHER_UNKNOWN": "This code was not issued by this reseller.",
  "gift.give.VOUCHER_USED":
    "This voucher was already redeemed, or is being redeemed, so it cannot be given as a gift.",
  "gift.give.GIFT_NOT_REGIFTABLE": "This is a gift code. Redeem it; it cannot be given again.",
  "gift.give.notConfigured":
    "This app is not connected to a reseller yet, so it cannot make gift links. Nothing was sent.",
  "gift.give.unavailable":
    "We could not get an answer from the reseller. Your voucher still works; try again shortly.",
  "redeem.title": "Redeem a voucher",
  "redeem.lead":
    "Enter the code from your voucher or gift. The first time, setting up takes about two minutes.",
  "redeem.codeLabel": "Voucher code",
  "redeem.submit": "Redeem",
  "redeem.loading": "Checking for a setup in progress…",
  "redeem.stepsLabel": "Setup steps",
  "redeem.step.code.title": "Code checked",
  "redeem.step.code.detail": "The reseller checks your code and sends its value to your node.",
  "redeem.step.code.estimate": "A few seconds",
  "redeem.step.transfer.title": "Money on its way",
  "redeem.step.transfer.detail":
    "The money travels to your node on the CKB network and waits for one confirmation.",
  "redeem.step.transfer.estimate": "About a minute",
  "redeem.step.channel.title": "Channel opening",
  "redeem.step.channel.detail":
    "Your node opens a one-way channel to the reseller with this money. Only your node can pay " +
    "from it.",
  "redeem.step.channel.estimate": "About a minute and a half",
  "redeem.step.ready.title": "Ready",
  "redeem.step.ready.detail": "Your balance is in your channel, ready to pay for each use.",
  "redeem.step.ready.estimate": "As soon as the channel is open",
  "redeem.stepStatus.done": "Done",
  "redeem.stepStatus.current": "In progress",
  "redeem.stepStatus.waiting": "Next",
  "redeem.stepStatus.stopped": "Stopped",
  "redeem.working.code": "Checking your code with the reseller…",
  "redeem.working.transfer": "Waiting for the money to reach your node…",
  "redeem.working.channel": "Opening your channel…",
  "redeem.waitingForNode": "Waiting for your payment node to be ready…",
  "redeem.onItsWay": "{amount} on its way. It is not in your channel yet.",
  "redeem.transfer-unknown":
    "We can't confirm yet that the money reached your node. We keep checking; there is no need " +
    "to enter the code again.",
  "redeem.channel-unknown":
    "We can't confirm yet that your channel is open. We keep checking; your node will not open a " +
    "second channel.",
  "redeem.paused": "Paused while this tab is in the background. Come back to this tab to go on.",
  "redeem.ready": "Your voucher is redeemed. {amount} is in your channel.",
  "redeem.readyNoAmount": "Your voucher is redeemed. Your balance is in your channel.",
  "redeem.rateSimulated": "The CKB price used for this voucher is simulated on testnet.",
  "redeem.chatLink": "Keep using free tries in chat while this runs",
  "redeem.retry": "Try again",
  "redeem.goOnWithStopped": "Go on with the stopped setup",
  "redeem.discard": "Start again with a code",
  "redeem.discardNote":
    "Starting again stops this setup. Money already on its way stays with your node's keys; if " +
    "it does not arrive, contact the reseller who sold the voucher.",
  "redeem.VOUCHER_FORMAT_INVALID": "This is not a voucher code. Check what you typed.",
  "redeem.VOUCHER_CHECKSUM_INVALID": "A character in this code is wrong. Check what you typed.",
  "redeem.VOUCHER_UNKNOWN":
    "This code was not issued by this reseller. Check the code, or ask the reseller who sold it.",
  "redeem.VOUCHER_USED":
    "This voucher was already redeemed. If you did not redeem it, ask the reseller who sold it.",
  "redeem.VOUCHER_EXPIRED": "This gift has expired. Ask the person who sent it for a new one.",
  "redeem.ADDRESS_INVALID":
    "The reseller could not read your node's address. Nothing was sent and your code still " +
    "works; try again, and ask the reseller if it happens again.",
  "redeem.ADDRESS_NETWORK_MISMATCH":
    "This reseller works on another network than this app. Nothing was sent; ask the reseller.",
  "redeem.RATE_UNAVAILABLE":
    "The reseller has no CKB price right now. Nothing was sent and your code still works; try " +
    "again in a few minutes.",
  "redeem.TRANSFER_UNAVAILABLE":
    "The reseller could not send the money right now. Nothing was sent and your code still " +
    "works; try again in a few minutes.",
  "redeem.RESELLER_UNAVAILABLE":
    "We could not get an answer from the reseller. Try again with the same code: if it was " +
    "already accepted, you get the same transfer, never a second one.",
  "redeem.RESELLER_NOT_CONFIGURED":
    "This app is not connected to a reseller yet, so it cannot redeem vouchers. Nothing was sent.",
  "redeem.RESELLER_PUBKEY_INVALID":
    "This app's reseller settings are wrong, so it cannot redeem vouchers. Nothing was sent; " +
    "tell the reseller.",
  "redeem.RESELLER_ADDRESS_NOT_WSS":
    "This app's reseller node is not on a secure address the browser can reach, so it cannot " +
    "redeem vouchers. Nothing was sent; tell the reseller.",
  "redeem.SETUP_IN_PROGRESS":
    "A setup is already under way on this device. Go on with it, or start again with a code.",
  "redeem.SETUP_STOPPED_OPEN_PENDING":
    "A setup you stopped asked for a channel that may still appear, so a new voucher waits until " +
    "your node has checked it. Go on with that setup, or keep the app open and try again in " +
    "about ten minutes.",
  "redeem.SETUP_STOPPED_TRANSFER_PENDING":
    "This voucher is redeemed, and its money is on its way to your node's keys. A setup you " +
    "stopped may still have money on its way there too, so your node does not open a channel for " +
    "this voucher yet. Keep the app open and enter this code again later: you get the same " +
    "money, never twice, and the setup goes on. If this message shows again, your node is still " +
    "checking the stopped setup. You can also go on with the stopped setup now. If money does " +
    "not arrive, contact the reseller.",
  "redeem.SETUP_NODE_UNSUPPORTED":
    "This browser can't run the payment node, so a voucher can't go into a channel here. Nothing " +
    "was sent. Open this page in Chrome or Edge on Android or a computer.",
  "redeem.SETUP_NODE_STOPPED":
    "The payment node is stopped. Reload the page to start it; your progress is kept.",
  "redeem.SETUP_INTERRUPTED": "Setup stopped before it finished. Your progress is kept; try again.",
  "redeem.TRANSFER_REJECTED":
    "The CKB network refused the reseller's transfer, so the money did not reach your node. Your " +
    "code stays used: contact the reseller who sold it.",
  "redeem.SETUP_FUNDS_NOT_ARRIVED":
    "The money has not reached your node yet, so no channel was opened. Try again in a minute.",
  "redeem.RESELLER_NODE_UNREACHABLE":
    "The reseller's node did not answer, so your channel is not open yet. The money stays with " +
    "your node; try again shortly.",
  "redeem.CHANNEL_OPEN_FAILED":
    "The channel could not be opened. The money goes back to your node; try again shortly.",
  "redeem.CHANNEL_OPEN_UNCONFIRMED":
    "We can't confirm yet whether your channel opened: your node asked for it about ten minutes " +
    "ago and has not seen it listed. Try again: if the channel appears, your node takes it over " +
    "instead of opening another, and if it still does not, a new channel is asked for. If this " +
    "keeps happening, contact the reseller.",
  "redeem.OPEN_NOT_ONE_WAY":
    "The channel that opened is not a one-way channel from your node, so it is not used. The " +
    "money stays with your node's keys; contact the reseller.",
  "redeem.OPEN_BELOW_MINIMUM":
    "This voucher is too small to open a channel. The money stays with your node's keys; " +
    "contact the reseller who sold it.",
  "help.title": "Help",
  "help.empty": "Answers about vouchers, channels and receipts will live here.",
  "node.status.label": "Payment node",
  "node.phase.starting": "Starting the payment node",
  "node.phase.connecting": "Connecting to your reseller",
  "node.phase.ready": "Ready",
  "node.phase.paused": "Paused while this tab is in the background",
  "node.id": "Node {id}",
  "node.stopped.startTimeout":
    "The payment node is taking too long to start. Reload the page to try again.",
  "node.stopped.startFailed": "The payment node could not start. Reload the page to try again.",
  "node.stopped.storeFailed":
    "This browser could not save the node's keys, so the node was not started. " +
    "Check that site storage is allowed, then reload.",
  "node.stopped.stopped": "The payment node is stopped. Reload the page to start it again.",
  "node.storageLost":
    "This browser no longer has the data of a channel you opened, so the payment node is stopped " +
    "and will not reconnect. Do not clear this site's data, and ask your reseller for help.",
  "node.otherTab": "{brand} is already open in another tab. Close it to use this one.",
  "node.credit.title": "Credit mode on this browser",
  "node.credit.body":
    "This browser can't run the payment node that keeps your balance in your channel. Here, a " +
    "redeemed voucher becomes credit held by {brand} instead: bought explicitly, shown as " +
    "credit, and capped at one large voucher.",
  "node.credit.howTo":
    "For a balance in your own channel, open this page in Chrome or Edge on Android or a computer.",
  "credit.title": "Credit mode",
  "credit.heldBy": "Credit held by {brand}",
  "credit.why":
    "This browser can't run the payment node that keeps your balance in your own channel. Here, " +
    "a redeemed voucher becomes credit held by {brand}: bought explicitly, shown as credit, and " +
    "capped at one large voucher. Each chat message or image is paid from that credit.",
  "credit.noWithdraw": "Credit can't be withdrawn or turned back into CKB.",
  "credit.keyLoss":
    "Your credit is tied to a credit key kept in this browser. If you lose it, or this site's " +
    "data is cleared, the credit is lost. Save the key somewhere safe.",
  "credit.learnMore": "How credit mode works",
  "credit.walletLink": "Redeem a voucher to credit",
  "credit.balance": "Credit: {cents} US cents",
  "credit.reserved": "{cents} US cents held for a use in progress.",
  "credit.cap": "Credit is capped at {cents} US cents.",
  "credit.noCredit": "No credit yet. Redeem a voucher to add credit.",
  "credit.balanceUnavailable": "We can't show your credit right now. Reload the page to try again.",
  "credit.simulated": "Prices and the cap are simulated on testnet.",
  "credit.historyTitle": "Recent uses and top-ups",
  "credit.history.topup": "Added {cents} US cents",
  "credit.history.use": "{model}: {cents} US cents",
  "credit.history.useNoModel": "Use: {cents} US cents",
  "credit.redeem.title": "Redeem to credit",
  "credit.redeem.submit": "Redeem to credit",
  "credit.redeem.working": "Redeeming your voucher…",
  "credit.redeem.credited":
    "Your voucher is redeemed: {cents} US cents added. Credit: {balance} US cents, held by " +
    "{brand}.",
  "credit.redeem.unconfirmed":
    "We can't confirm yet that your voucher was redeemed. Check again with the same code: you " +
    "won't pay twice.",
  "credit.redeem.checkAgain": "Check again",
  "credit.redeem.VOUCHER_FORMAT_INVALID": "This is not a voucher code. Check what you typed.",
  "credit.redeem.VOUCHER_CHECKSUM_INVALID":
    "A character in this code is wrong. Check what you typed.",
  "credit.redeem.ACCOUNT_INVALID":
    "The reseller could not read your credit account. Nothing was paid and your code still works.",
  "credit.redeem.BODY_INVALID":
    "The reseller could not read this request. Nothing was paid and your code still works.",
  "credit.redeem.BODY_TOO_LARGE":
    "The reseller could not read this request. Nothing was paid and your code still works.",
  "credit.redeem.VOUCHER_UNKNOWN":
    "This code was not issued by this reseller. Check the code, or ask the reseller who sold it.",
  "credit.redeem.VOUCHER_USED":
    "This voucher was already redeemed. If you did not redeem it, ask the reseller who sold it.",
  "credit.redeem.CREDIT_CAP_REACHED":
    "This voucher would take your credit past its cap. Nothing was paid and your code still works.",
  "credit.redeem.CREDIT_VALUE_INVALID":
    "This voucher can't be redeemed to credit. Nothing was paid; ask the reseller who sold it.",
  "credit.redeem.CREDIT_PAYMENT_FAILED":
    "The reseller could not add the credit. Nothing was paid and your code still works.",
  "credit.redeem.VOUCHER_EXPIRED":
    "This gift has expired. Ask the person who sent it for a new one.",
  "credit.redeem.RESELLER_UNAVAILABLE":
    "We can't reach the reseller right now. Try again with the same code: you won't pay twice.",
  "credit.redeem.RESELLER_NOT_CONFIGURED":
    "This page has no reseller set up, so vouchers can't be redeemed here yet.",
  "credit.key.title": "Save your credit key",
  "credit.key.show": "Show key",
  "credit.key.copy": "Copy",
  "credit.key.copied": "Copied.",
  "credit.key.label": "Credit key",
  "credit.key.restoreTitle": "I have a credit key",
  "credit.key.restoreLead": "Use the credit key you saved on another browser or before.",
  "credit.key.restore": "Use this key",
  "credit.key.CREDIT_KEY_INVALID": "That is not a credit key. Check what you pasted.",
  "credit.key.CREDIT_KEY_EXISTS": "This browser already has a credit key, so it was not replaced.",
  "credit.key.CREDIT_KEY_UNREADABLE":
    "The credit key saved in this browser can't be read. Don't clear this site's data; ask " +
    "your reseller for help.",
  "credit.key.CREDIT_KEY_STORE_UNAVAILABLE":
    "This browser does not let the page save a credit key, so credit can't be used here. Turn " +
    "off private browsing and try again.",
  "credit.needCredit": "Redeem a voucher to add credit, then come back here.",
  "credit.pricesUnavailable": "We can't show prices right now, so nothing can be sent.",
  "credit.modelLabel": "Model",
  "credit.price": "Next use with {model}: {cents} US cents from credit.",
  "credit.chat.promptLabel": "Your message",
  "credit.chat.send": "Send",
  "credit.chat.sending": "Waiting for the answer…",
  "credit.chat.paid": "Paid from credit: {cents} US cents.",
  "credit.images.promptLabel": "Describe the image",
  "credit.images.make": "Make the image",
  "credit.images.making": "Making your image…",
  "credit.images.delivered": "Delivered · paid from credit: {cents} US cents.",
  "credit.images.alt": "The image made from your description",
  "credit.images.simulated": "This image is simulated on testnet.",
  "credit.chat.simulated": "This answer is simulated on testnet.",
  "credit.unconfirmed":
    "We can't confirm yet whether this use was charged. Check your credit history before you " +
    "try again.",
  "credit.historyLink": "Check your credit history",
  "credit.notCharged.ANSWER_INTERRUPTED": "The answer was cut off. Not charged.",
  "credit.notCharged.ANSWER_UNAVAILABLE":
    "The model could not answer right now. Not charged. Try again in a moment.",
  "credit.notCharged.CREDIT_INSUFFICIENT": "Not enough credit for this use. Not charged.",
  "credit.notCharged.CREDIT_KEY_INVALID": "Your credit key was not accepted. Not charged.",
  "credit.notCharged.CREDIT_ACCOUNT_UNKNOWN":
    "No credit was added to this credit key yet. Not charged.",
  "credit.notCharged.MODEL_CAP_REACHED":
    "This model has reached its daily limit. Not charged. Try again tomorrow.",
  "credit.notCharged.DAILY_CAP_REACHED":
    "Today's limit is reached. Not charged. Try again tomorrow.",
  "credit.notCharged.MODEL_UNKNOWN": "This model is not offered. Not charged.",
  "credit.notCharged.BODY_INVALID": "The service could not read this request. Not charged.",
  "credit.notCharged.CONTENT_REFUSED": "This request was refused by moderation. Not charged.",
  "credit.notCharged.MODERATION_UNAVAILABLE":
    "We could not check this request yet. Not charged: send it again shortly.",
  "credit.notCharged.IMAGE_NOT_DELIVERED": "The image could not be made. Not charged.",
} as const;
