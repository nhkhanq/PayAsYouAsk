export const en = {
  "app.skipToContent": "Skip to content",
  "app.backTo": "Back to {screen}",
  "app.notice": "Testnet preview: never use real funds.",
  "app.documentTitle": "{screen} - {brand}",
  "landing.documentTitle": "{brand}: pay only for what you ask",
  "landing.nav.label": "Sections",
  "landing.nav.how": "How it works",
  "landing.nav.why": "Why {brand}",
  "landing.nav.fiber": "Fiber Network",
  "landing.cta": "Get started",
  "landing.hero.eyebrow": "Testnet preview · Built on Fiber Network",
  "landing.hero.title1": "Pay only for",
  "landing.hero.title2": "what you ask.",
  "landing.hero.lead":
    "Every top AI model, a few cents a message. No card, no subscription, no crypto to buy.",
  "landing.hero.secondary": "See how it works",
  "landing.hero.chip.paid": "Message paid",
  "landing.hero.chip.delivered": "Image delivered",
  "landing.hero.chip.channel": "In your channel",
  "landing.hero.chip.receipt": "Receipt ready",
  "landing.marquee.label": "What you get",
  "landing.marquee.noCard": "No card",
  "landing.marquee.noSubscription": "No subscription",
  "landing.marquee.perMessage": "Pay per message",
  "landing.marquee.delivered": "Images charged only when delivered",
  "landing.marquee.yourKeys": "Your channel, your keys",
  "landing.marquee.localMoney": "Vouchers in local money",
  "landing.marquee.receipts": "A receipt for every use",
  "landing.marquee.browser": "Runs in your browser",
  "landing.how.eyebrow": "How it works",
  "landing.how.title": "From voucher to answer",
  "landing.how.voucher.title": "Buy a voucher",
  "landing.how.voucher.body": "Pay a reseller near you in local money. You get a voucher code.",
  "landing.how.channel.title": "Redeem it",
  "landing.how.channel.body":
    "Your wallet opens a channel right in this browser. The first setup takes about two minutes.",
  "landing.how.ask.title": "Ask away",
  "landing.how.ask.body":
    "Each message is paid from your channel, a few cents at a time. Images are charged only when delivered.",
  "landing.mock.example": "Example",
  "landing.mock.voucher": "Voucher",
  "landing.mock.voucherCode": "PAYA-7K2M-Q9XD",
  "landing.mock.voucherHint": "Bought from a local reseller",
  "landing.mock.opening": "Opening your channel",
  "landing.mock.ready": "Ready to ask",
  "landing.mock.question": "Plan a cheap weekend trip",
  "landing.mock.answer": "Here's a two-day plan that keeps it simple and cheap…",
  "landing.mock.paid": "Paid",
  "landing.why.eyebrow": "Why {brand}",
  "landing.why.title": "Fair by design",
  "landing.why.own.title": "Your balance stays yours",
  "landing.why.own.body":
    "Your wallet runs in your browser and opens its own channel. Only it can pay from that balance.",
  "landing.why.perUse.title": "Pay per message",
  "landing.why.perUse.body":
    "Each message is its own payment of a few cents. Nothing renews, nothing to cancel.",
  "landing.why.images.title": "Delivered, or not charged",
  "landing.why.images.body":
    "An image's price is held, not spent, and charged only when the image arrives.",
  "landing.why.noCrypto.title": "No crypto to buy",
  "landing.why.noCrypto.body": "Buy a voucher from a reseller with the money you already use.",
  "landing.why.receipts.title": "A receipt for every use",
  "landing.why.receipts.body": "Every paid use comes with a payment receipt you can check.",
  "landing.why.limits.title": "Limits you set",
  "landing.why.limits.body":
    "Cap what this device spends in a day, and withdraw what is left whenever you like.",
  "landing.fiber.eyebrow": "Under the hood",
  "landing.fiber.title": "Built on Fiber Network",
  "landing.fiber.body":
    "Fiber is a payment channel network on CKB, the Nervos layer-1 blockchain. Your wallet " +
    "opens a channel on CKB once. After that, each message is paid off-chain in seconds, for a tiny fee.",
  "landing.fiber.you": "You",
  "landing.fiber.youHint": "Your wallet, in this browser",
  "landing.fiber.reseller": "Reseller",
  "landing.fiber.resellerHint": "Routes the payment, keeps a small fee",
  "landing.fiber.service": "{brand}",
  "landing.fiber.serviceHint": "Answers once it is paid",
  "landing.fiber.statsLabel": "Numbers",
  "landing.fiber.stat.speed": "~2 s",
  "landing.fiber.stat.speedHint": "per payment, measured on testnet",
  "landing.fiber.stat.hops": "1 hop",
  "landing.fiber.stat.hopsHint": "between you and the service",
  "landing.fiber.stat.cards": "0",
  "landing.fiber.stat.cardsHint": "cards or subscriptions",
  "landing.final.title": "Ask your first question.",
  "landing.final.body": "Redeem a voucher and you're in.",
  "landing.footer.tagline": "Pay only for what you ask.",
  "landing.footer.notice":
    "Testnet preview: never use real funds. Not offered where paying with crypto is unlawful.",
  "landing.footer.help": "Help",
  "landing.footer.redeem": "Redeem a voucher",
  "common.close": "Close",
  "nav.label": "Main",
  "nav.menu": "Open the menu",
  "nav.closeMenu": "Close the menu",
  "nav.chat": "Chat",
  "nav.images": "Images",
  "nav.wallet": "Wallet",
  "nav.help": "Help",
  "shell.inChannel": "in your channel",
  "language.label": "Language",
  "language.name": "English",
  "receipt.open": "Receipt",
  "nav.api": "API",
  "nav.apiLink": "API for developers",
  "help.apiLink": "Building an app or an AI agent? Use the API: pay per request, no key.",
  "chat.recents": "Recents",
  "api.title": "API",
  "api.lead":
    "Call every model from your own code or AI agent. Each request is paid from your own Fiber node, a few cents at a time.",
  "api.base": "Base URL",
  "api.noKey":
    "No account and no API key: the payment is the key (L402). Testnet only: your node pays in testnet CKB.",
  "api.howTitle": "How one request works",
  "api.step.ask":
    "POST your prompt. The service answers 402 with the price and an L402 challenge: a token and a Fiber invoice.",
  "api.step.pay":
    "Pay the invoice from your own Fiber node with send_payment. Allow a fee of up to 150 per thousand: the reseller's routing fee is its commission.",
  "api.step.prove": "Poll get_payment until it is Success. Its preimage is your proof of payment.",
  "api.step.read":
    "Send the same request again with Authorization: L402 <token>:<preimage>. The answer streams as JSON lines.",
  "api.unknownRule":
    "A payment you can't confirm yet is not a failure: keep the token and check the same payment again. Never pay a second invoice for the same request.",
  "api.samples": "Code to start from",
  "api.agentNote":
    "For an AI agent, wrap ask() as a tool: every call is one paid request, and your agent never holds more than your node allows.",
  "api.endpoints": "Endpoints",
  "api.endpoint.quotes": "Models, prices and the routing fee, free to read.",
  "api.endpoint.chat": "A paid answer, streamed as JSON lines.",
  "api.endpoint.images": "A paid image; charged only when it is delivered.",
  "api.models": "Models and prices now",
  "api.modelsLoading": "Reading prices…",
  "api.modelsUnavailable": "Prices can't be read right now. GET /v1/quotes lists them.",
  "api.col.model": "Model",
  "api.col.kind": "Kind",
  "api.col.price": "Price, fee included",
  "api.kind.chat": "Chat",
  "api.kind.image": "Image",
  "api.kind.document": "Long document",
  "api.documentNote":
    "A model whose name ends in :doc answers up to 4096 tokens, a long document, at its own " +
    "price; auto:doc picks the way auto does.",
  "api.priceCell": "{cents}¢ · {ckb}",
  "api.copy": "Copy",
  "api.copied": "Copied",
  "chat.documentMode": "Document",
  "chat.documentModeOff": "Turn off document mode",
  "chat.agentTag": "Agent",
  "chat.copy": "Copy the answer",
  "chat.tools": "More options",
  "chat.limitsHint": "Cap what chat may spend a day and per model.",
  "chat.cut": "The answer stops here: it reached the length this use was priced for.",
  "chat.cutAgent": "Write a longer document with the Agent",
  "chat.documentModeHint":
    "A long answer, up to about 2000 words, as one document to save as Word or PDF. Priced higher.",
  "chat.documentTag": "Document",
  "chat.documentReady": "Save it as a file. Making it is free: it is built on this device.",
  "document.word": "Word",
  "document.pdf": "PDF",
  "document.building": "Making the file…",
  "document.failed": "The file couldn't be made. The answer is still here.",
  "receipt.price": "Price",
  "receipt.fee": "Reseller fee",
  "receipt.payment": "Payment",
  "receipt.time": "Time",
  "receipt.cents": "{cents}¢ · {ckb}",
  "chat.title": "Chat",
  "chat.hero": "Ask anything.",
  "chat.empty": "Top AI models, a few cents a message. No card, no subscription.",
  "chat.model": "Model",
  "chat.prompt": "Your message",
  "chat.placeholder": "Ask anything…",
  "chat.suggestionsLabel": "Ideas to start with",
  "chat.suggestion.trip": "Plan a cheap weekend trip",
  "chat.suggestion.explain": "Explain blockchains like I'm 12",
  "chat.suggestion.caption": "Write a caption for my photo",
  "chat.suggestion.email": "Make my email sound polite",
  "chat.priceShort": "{cents}¢ a message",
  "agent.title": "Agent",
  "agent.lead":
    "Give it a goal. It plans the steps and pays for each one from your wallet, never above your budget.",
  "agent.goal": "Goal",
  "agent.goalPlaceholder":
    "For example: compare three ways to learn Spanish and pick one for a busy parent",
  "agent.budget": "Budget, CKB",
  "agent.stepCap": "Most per step, CKB",
  "agent.rules":
    "Each step is a paid message from your own wallet, using Auto. A step starts only if its highest " +
    "possible price still fits the budget and the per-step limit. Your spending limits apply too.",
  "agent.waitingForWallet": "Your wallet is starting. The agent can start once it is ready.",
  "agent.needsWallet":
    "The agent pays each step from your own wallet, which this browser can't run. Use a desktop " +
    "or Android browser.",
  "agent.start": "Start the agent",
  "agent.output": "What you get",
  "agent.output.document": "A document",
  "agent.output.documentHint": "Each step writes one section; you get a Word or PDF file.",
  "agent.output.answer": "An answer",
  "agent.output.answerHint": "The steps work it out; you get one written answer.",
  "agent.fileReady": "Your file is ready. Making it is free: it is built on this device.",
  "agent.stopButton": "Stop after this step",
  "agent.stopping": "Stopping after this step…",
  "agent.spent": "Paid {spent}",
  "agent.ofBudget": "of {budget}",
  "agent.paidBy": "Paid {cost} · answered by {model}",
  "agent.detail": "{detail} · {cost} counted",
  "agent.status.waiting": "Waiting",
  "agent.status.running": "Paying and working…",
  "agent.status.done": "Paid",
  "agent.status.notCharged": "Not charged",
  "agent.status.unknown": "Can't confirm yet",
  "agent.stop.done": "Done. Every step above was paid separately.",
  "agent.stop.user": "Stopped, as you asked.",
  "agent.stop.budget": "Stopped: the next step could go over your budget.",
  "agent.stop.stepCap": "Stopped: one step could cost more than your per-step limit.",
  "agent.stop.noPrice": "Stopped: no price shows right now. Nothing more was charged.",
  "agent.stop.stepFailed":
    "Stopped: a step was not answered. Check it in Chat, where its payment can be checked again.",
  "agent.stop.planUnreadable": "Stopped: the plan could not be read. Try a clearer goal.",
  "nav.agent": "Agent",
  "chat.auto": "Auto",
  "chat.autoHint": "Picks the cheapest model that fits; at most {cents}¢",
  "chat.priceCompact": "{cents}¢",
  "chat.priceAutoShort": "Up to {cents}¢ a message",
  "chat.priceDocumentShort": "{cents}¢ a document",
  "chat.priceAutoDocumentShort": "Up to {cents}¢ a document",
  "chat.priceDocument":
    "Document mode: the answer may run to about 2000 words (4096 tokens), four times a message, " +
    "so it is priced at that length: {cents}¢ ({ckb}), plus a reseller fee of up to {fee}.",
  "chat.priceAuto":
    "Auto sends a short question to a small fast model and code, maths or a long prompt to a " +
    "stronger one, the cheapest that fits. You are charged that model's price: at most {cents}¢ " +
    "({ckb}) per message, plus a reseller fee of up to {fee}.",
  "composer.tooLong": "Too long to send: shorten it by about {over} characters.",
  "chat.priceInfo": "Price details",
  "chat.price": "{model}: {cents}¢ ({ckb}) per message, plus a reseller fee of up to {fee}.",
  "chat.priceSimulated": "Simulated price",
  "chat.priceLoading": "Getting the price…",
  "chat.priceUnavailable": "Price unavailable right now. Nothing can be sent until it shows.",
  "chat.notConfigured": "Chat payments aren't set up on this build.",
  "chat.send": "Pay and send",
  "chat.checkAgain": "Check again",
  "chat.messages": "Messages",
  "chat.newChat": "New chat",
  "chat.historyEmpty": "No saved chats yet.",
  "chat.historyDelete": 'Delete "{title}" from this device',
  "chat.waitForMessage": "Wait until the message in progress settles.",
  "chat.state.paying": "Paying…",
  "chat.state.answering": "Paid · answering…",
  "chat.state.done": "Paid",
  "chat.state.unknown":
    "We can't confirm yet that this was paid. We keep checking the same payment, so you never " +
    "pay twice.",
  "chat.state.notYet": "Not paid yet: your wallet is getting ready. Check again to retry.",
  "chat.state.notPaid": "The payment didn't go through. Nothing was paid.",
  "chat.state.noFunds": "Not enough in your channel. Nothing was paid. Top up in Wallet.",
  "chat.state.refused": "Not sent. Nothing was paid ({code}).",
  "chat.state.contentRefused": "Blocked by moderation ({category}). Not charged.",
  "chat.category.sexual": "sexual content",
  "chat.category.hate": "hate",
  "chat.category.harassment": "harassment",
  "chat.category.self-harm": "self-harm",
  "chat.category.violence": "violence",
  "chat.category.illicit": "illicit activity",
  "chat.category.other": "other",
  "chat.state.priceChanged": "The price changed. Nothing was paid. Check it and send again.",
  "chat.state.answerAgain": "Paid. The answer didn't arrive yet: check again, same payment.",
  "chat.state.alreadyAnswered": "Paid. This answer was already delivered once.",
  "chat.state.answerRefused": "Paid, but the service refused to answer ({code}).",
  "chat.balance": "{amount} in your channel",
  "chat.simulatedAnswer": "Simulated answer",
  "chat.limit.DAILY_LIMIT_REACHED": "Not sent: over your daily limit. Nothing was paid.",
  "chat.limit.MODEL_LIMIT_REACHED":
    "Not sent: over your daily limit for {model}. Nothing was paid.",
  "chat.limit.SPENDING_UNREADABLE":
    "Not sent: your limits couldn't be read. Save them again. Nothing was paid.",
  "limits.title": "Spending limits",
  "limits.lead": "The most this device may spend in a day, fees included.",
  "limits.spentToday": "Spent today: {amount}",
  "limits.unreadable": "Saved limits couldn't be read. Saving again restarts today's count.",
  "limits.daily": "Daily limit (CKB)",
  "limits.model": "{model} per day (CKB)",
  "limits.hint": "Leave empty for no limit. Limits never block a withdrawal.",
  "limits.save": "Save limits",
  "limits.saved": "Limits saved.",
  "limits.invalid": "Use CKB amounts like 20 or 2.5, or leave it empty.",
  "limits.notSaved": "Couldn't save on this device. Nothing changed.",
  "images.title": "Images",
  "images.hero": "Dream it up.",
  "images.empty": "Pay only when your image is delivered. If it fails, it's free.",
  "images.prompt": "Describe the image",
  "images.model": "Image model",
  "select.search": "Search",
  "select.noMatch": "No match",
  "images.placeholder": "Describe your image…",
  "images.priceShort": "{cents}¢ an image",
  "images.priceInfo": "Price details",
  "images.price":
    "{model}: {cents}¢ ({ckb}) per image, plus a reseller fee of up to {fee}. Held in your " +
    "channel while it's made, charged only if delivered.",
  "images.priceSimulated": "Simulated price",
  "images.priceLoading": "Getting the price…",
  "images.priceUnavailable": "Price unavailable right now. No image until it shows.",
  "images.notConfigured": "Image payments aren't set up on this build.",
  "images.send": "Make image",
  "images.checkAgain": "Check again",
  "images.gallery": "Your images",
  "images.balance": "{amount} in your channel",
  "images.held": "{amount} held for an image, not spent",
  "images.state.paying": "Sending the payment…",
  "images.state.notYet": "Not sent yet: your wallet is getting ready. Nothing is held.",
  "images.state.held": "{amount} held in your channel, not spent. Charged only if delivered.",
  "images.state.generating": "Making your image… {amount} held in your channel, not spent.",
  "images.state.unknown":
    "We can't confirm yet. A held amount is charged only if the image is delivered. We keep " +
    "checking the same payment.",
  "images.state.delivered": "Delivered",
  "images.state.fetchAgain": "Delivered and charged, but not downloaded yet. Check again.",
  "images.state.notDownloaded": "Delivered and charged, but it couldn't download ({code}).",
  "images.state.notChargedRefused":
    "Not charged: the provider refused this prompt. Your balance is unchanged.",
  "images.state.notChargedFailed": "The image failed ({code}). Not charged.",
  "images.state.refused": "Not started. Nothing was paid ({code}).",
  "images.state.priceChanged": "The price changed. Nothing was paid. Check it and try again.",
  "images.simulated": "Simulated image",
  "images.alt": "Image for: {prompt}",
  "images.save": "Save image",
  "wallet.title": "Wallet",
  "wallet.balanceLabel": "In your channel",
  "wallet.noBalance": "No balance yet",
  "wallet.noBalanceHint": "Redeem a voucher to start. The first setup takes about two minutes.",
  "wallet.id": "Wallet {id}",
  "wallet.actions": "Quick actions",
  "wallet.action.redeem": "Redeem",
  "wallet.action.gift": "Gift",
  "wallet.action.fund": "Top up",
  "wallet.action.withdraw": "Withdraw",
  "wallet.safety": "Keep it safe",
  "wallet.safety.backup": "Back up your keys",
  "wallet.safety.backupTodo": "Recommended",
  "wallet.safety.backupDone": "Saved",
  "wallet.safety.restore": "Restore from a backup",
  "wallet.safety.remove": "Remove from this browser",
  "wallet.giftLink": "Give a voucher as a gift",
  "wallet.redeemLink": "Redeem a voucher",
  "wallet.error": "That didn't finish. Nothing was sent. Reload and try again.",
  "backup.title": "Back up your keys",
  "backup.prompt": "Your balance lives on this device. Back up your keys.",
  "backup.lead":
    "A backup restores your keys and the money they hold on chain. It can't bring back a " +
    "channel's balance if this browser's data is lost, so withdraw first.",
  "backup.password": "Backup password",
  "password.show": "Show password",
  "password.hide": "Hide password",
  "backup.passwordAgain": "Repeat password",
  "backup.passwordNote": "We never see it and can't reset it. Lose it, lose the backup.",
  "backup.save": "Save backup file",
  "backup.saving": "Encrypting…",
  "backup.saved": "Backup saved. Keep the file and password away from this device.",
  "backup.BACKUP_PASSWORD_TOO_SHORT": "Use at least {min} characters.",
  "backup.BACKUP_PASSWORDS_DIFFER": "The passwords don't match.",
  "restore.title": "Restore from a backup",
  "restore.file": "Backup file",
  "restore.chooseFile": "Choose a backup file",
  "restore.submit": "Restore keys",
  "restore.BACKUP_UNREADABLE": "Couldn't open this file with this password.",
  "restore.BACKUP_VERSION_UNSUPPORTED": "This backup is from a newer app version. Update first.",
  "restore.RESTORE_CHANNEL_EXISTS":
    "This browser already has a channel. Withdraw it before restoring other keys.",
  "restore.RESTORE_FUNDS_PRESENT":
    "The keys here hold money on chain. Send it out before restoring other keys.",
  "restore.RESTORE_FUNDS_UNKNOWN":
    "We can't check yet whether the keys here hold money, so nothing was replaced. Try again " +
    "shortly.",
  "restore.RESTORE_SETUP_IN_PROGRESS":
    "A voucher setup is still running on these keys, so nothing was replaced. Let it finish in " +
    "Redeem a voucher, or start again with a code there. An open with no channel is let go " +
    "about ten minutes after it was asked.",
  "restore.RESTORE_SETUP_STOPPED_TRANSFER":
    "A stopped setup may still have money on its way here, so nothing was replaced. Keep the " +
    "app open and try again in about ten minutes. If the money never arrives, contact your " +
    "reseller.",
  "restore.RESTORE_SETUP_STOPPED_OPEN":
    "A stopped setup's channel may still appear, so nothing was replaced. Keep the app open and " +
    "try again in about ten minutes.",
  "restore.done": "Keys restored. Reloading to start your wallet…",
  "restore.channelNote": "Money left in a channel can't be recovered from keys alone.",
  "withdraw.title": "Withdraw",
  "withdraw.lead": "Close your channel and send what's left to an address you choose.",
  "withdraw.address": "Send to address",
  "withdraw.addressPlaceholder": "ckt1…",
  "withdraw.submit": "Withdraw",
  "withdraw.closing": "Closing your channel…",
  "withdraw.ADDRESS_INVALID": "That's not a CKB address.",
  "withdraw.ADDRESS_NETWORK_MISMATCH": "Wrong network: use a testnet address (starts with ckt1).",
  "withdraw.WITHDRAW_NO_CHANNEL": "You have no open channel to withdraw.",
  "withdraw.WITHDRAW_PAYMENT_IN_FLIGHT": "A payment is still being confirmed. Try once it's done.",
  "withdraw.reached": "Withdrawn to {address} in transaction {txHash}.",
  "withdraw.failed":
    "Your channel was force-closed, so the money didn't go to this address. It stays with this " +
    "device's keys.",
  "withdraw.timeout": "We can't confirm yet that your channel is closed. Keep this page open.",
  "fund.title": "Top up from JoyID",
  "fund.lead": "Move CKB from your JoyID into your channel. Unspent money comes back on withdraw.",
  "fund.amount": "Amount to spend (CKB)",
  "fund.reserveNote":
    "JoyID also sends 100 CKB as the channel's reserve. It comes back when you withdraw.",
  "fund.submit": "Top up from JoyID",
  "fund.sign": "Sign in JoyID",
  "fund.cancel": "Cancel",
  "fund.opening": "Preparing your channel…",
  "fund.waitingSignature": "Sign in JoyID within 4 minutes. Closed it? Tap Cancel.",
  "fund.confirming": "Opening your channel. About two minutes.",
  "fund.ready": "Ready! {amount} CKB in your channel.",
  "fund.notFunded": "Not funded. Nothing left your JoyID.",
  "fund.timeout": "We can't confirm yet whether your channel is open. Keep this page open.",
  "fund.FUND_BELOW_MINIMUM": "The minimum is {amount} CKB.",
  "fund.JOYID_BALANCE_TOO_LOW": "Your JoyID doesn't hold enough CKB for this and the fee.",
  "fund.JOYID_POPUP_UNSUPPORTED": "JoyID can't open from the installed app. Use your browser.",
  "fund.JOYID_POPUP_BLOCKED": "Your browser blocked the JoyID window. Allow pop-ups and retry.",
  "fund.JOYID_SUB_KEY_UNSUPPORTED":
    "This JoyID device key can't fund a channel yet. Use the device that created your JoyID.",
  "fund.FUND_OPEN_REFUSED":
    "The reseller didn't accept the channel now. Nothing left your wallet. Retry in a few minutes.",
  "fund.FUND_WALLET_CELLS_HELD":
    "Your JoyID's CKB is still held by an earlier top-up that never went through. Nothing left your wallet. Free it below, then top up again.",
  "free.start": "Free my CKB",
  "free.sign": "Sign in JoyID",
  "free.note":
    "Moves all your JoyID's CKB to your own JoyID address in one transaction. Only the network fee (0.001 CKB) leaves it.",
  "free.sending": "Moving your CKB to your own address. About a minute.",
  "free.done": "Done. Your CKB is free again: top up now.",
  "free.sent": "Sent. We can't confirm it yet: wait a minute, then top up.",
  "free.notSent": "Not sent. Nothing moved; your CKB stays in JoyID.",
  "free.JOYID_POPUP_UNSUPPORTED": "JoyID can't open from the installed app. Use your browser.",
  "free.JOYID_POPUP_BLOCKED": "Your browser blocked the JoyID window. Allow pop-ups and retry.",
  "free.JOYID_SUB_KEY_UNSUPPORTED": "Sign with your JoyID main key, not a sub key.",
  "free.FREE_NOTHING_TO_MOVE": "Your JoyID holds too little CKB to move.",
  "free.FREE_TX_CHANGED": "JoyID returned a different transaction, so nothing was sent.",
  "free.FREE_UNAVAILABLE": "Freeing CKB isn't available here yet.",
  "fund.FUND_SPEND_ABOVE_AMOUNT":
    "This would take more than you asked, so it wasn't signed. Nothing left your wallet.",
  "fund.FUND_NO_WALLET_INPUT":
    "This would take more than you asked, so it wasn't signed. Nothing left your wallet.",
  "fund.FUND_TX_CHANGED":
    "This would take more than you asked, so it wasn't signed. Nothing left your wallet.",
  "fund.FUND_UNAVAILABLE": "Topping up from JoyID isn't available here yet.",
  "sweep.lead": "{amount} CKB is held on chain by this device's keys, outside your channel.",
  "sweep.submit": "Send it to this address",
  "sweep.reached": "Sent in transaction {txHash}.",
  "sweep.failed": "The network refused this transaction. Nothing was sent.",
  "sweep.timeout": "We can't confirm yet that it was sent ({txHash}). We keep checking.",
  "sweep.SWEEP_NOTHING_TO_SEND": "There's nothing on chain to send.",
  "sweep.SWEEP_TOO_SMALL": "Too small to send: the network needs at least 61 CKB.",
  "sweep.SWEEP_SETUP_OPENING":
    "This money is being used to open a channel, so nothing was sent. Follow it in Redeem a " +
    "voucher. If no channel shows about ten minutes after it was asked, sending is allowed " +
    "again, though we can't confirm yet that the open didn't go through.",
  "sweep.SWEEP_CHANNEL_OPENING": "A channel is opening with this money. Wait until it's ready.",
  "clear.title": "Remove from this browser",
  "clear.lead": "Deletes your keys and channel data from this browser.",
  "clear.CLEAR_CHANNEL_OPEN":
    "You have an open channel. Withdraw first: once this data is gone, its balance can't be " +
    "recovered, not even from a backup.",
  "clear.CLEAR_SETUP_IN_PROGRESS":
    "A voucher setup is still running, so nothing was removed. Let it finish in Redeem a " +
    "voucher, or start again with a code there. An open with no channel is let go about ten " +
    "minutes after it was asked.",
  "clear.CLEAR_SETUP_STOPPED_TRANSFER":
    "A stopped setup may still have money on its way here, so nothing was removed. Keep the app " +
    "open and try again in about ten minutes. If it never arrives, contact your reseller.",
  "clear.CLEAR_SETUP_STOPPED_OPEN":
    "A stopped setup's channel may still appear, so nothing was removed. Keep the app open and " +
    "try again in about ten minutes.",
  "clear.CLEAR_NO_BACKUP":
    "No backup saved. Any money these keys hold on chain is lost when you remove them.",
  "clear.confirm": "I understand what will be lost",
  "clear.submit": "Remove",
  "gift.title": "Gift",
  "gift.receive.lead": "Someone sent you AI uses!",
  "gift.receive.ready":
    "Gift link received. It's checked when you redeem: it may have expired or been used.",
  "gift.receive.redeem": "Redeem now",
  "gift.receive.note": "The gift stays here until you reload; the link still holds it.",
  "gift.invalid.VOUCHER_FORMAT_INVALID": "This gift link is broken. Ask for it again.",
  "gift.invalid.VOUCHER_CHECKSUM_INVALID": "A character in this link is wrong. Ask for it again.",
  "gift.give.lead": "Turn an unused voucher into a link for one friend. It works once and expires.",
  "gift.give.codeLabel": "Your voucher code",
  "gift.give.submit": "Make a gift link",
  "gift.give.sending": "Making the link…",
  "gift.give.made": "Your gift link is ready. Send it to one person.",
  "gift.give.linkLabel": "Gift link",
  "gift.give.copy": "Copy link",
  "gift.give.copied": "Copied",
  "gift.give.copiedNotice": "Gift link copied.",
  "gift.give.expires": "Expires {date}",
  "gift.give.bearer":
    "Anyone with the link can redeem it until it's used. Your own code still works too: " +
    "whichever is redeemed first wins.",
  "gift.give.VOUCHER_FORMAT_INVALID": "That's not a voucher code.",
  "gift.give.VOUCHER_CHECKSUM_INVALID": "A character in this code is wrong.",
  "gift.give.VOUCHER_UNKNOWN": "This reseller didn't issue this code.",
  "gift.give.VOUCHER_USED": "This voucher is already redeemed (or being redeemed).",
  "gift.give.GIFT_NOT_REGIFTABLE": "This is a gift code. Redeem it; it can't be gifted again.",
  "gift.give.notConfigured": "No reseller is connected yet, so no gift links. Nothing was sent.",
  "gift.give.unavailable": "The reseller didn't answer. Your voucher still works; retry soon.",
  "redeem.title": "Redeem a voucher",
  "redeem.lead": "Enter your voucher or gift code. First time? Setup takes about two minutes.",
  "redeem.codeLabel": "Voucher code",
  "redeem.codePlaceholder": "PAYA-…",
  "redeem.submit": "Redeem",
  "redeem.loading": "Checking for a setup in progress…",
  "redeem.stepsLabel": "Setup steps",
  "redeem.step.code.title": "Code checked",
  "redeem.step.code.detail": "Your reseller checks the code.",
  "redeem.step.code.estimate": "Seconds",
  "redeem.step.transfer.title": "Money on its way",
  "redeem.step.transfer.detail": "The value travels to your wallet on CKB.",
  "redeem.step.transfer.estimate": "About 1 min",
  "redeem.step.channel.title": "Channel opening",
  "redeem.step.channel.detail": "Your wallet opens a channel only it can pay from.",
  "redeem.step.channel.estimate": "About 1.5 min",
  "redeem.step.ready.title": "Ready",
  "redeem.step.ready.detail": "Your balance is in your channel.",
  "redeem.step.ready.estimate": "Then you're set",
  "redeem.stepStatus.done": "Done",
  "redeem.stepStatus.current": "In progress",
  "redeem.stepStatus.waiting": "Next",
  "redeem.stepStatus.stopped": "Stopped",
  "redeem.working.code": "Checking your code…",
  "redeem.working.transfer": "Waiting for the money to arrive…",
  "redeem.working.channel": "Opening your channel…",
  "redeem.waitingForNode": "Waiting for your wallet to be ready…",
  "redeem.onItsWay": "{amount} on its way, not in your channel yet.",
  "redeem.transfer-unknown":
    "We can't confirm yet that the money arrived. We keep checking; no need to re-enter the code.",
  "redeem.channel-unknown":
    "We can't confirm yet that your channel is open. We keep checking; no second channel is " +
    "opened.",
  "redeem.paused": "Paused while this tab is in the background. Come back to continue.",
  "redeem.ready": "Redeemed! {amount} is in your channel.",
  "redeem.readyNoAmount": "Redeemed! Your balance is in your channel.",
  "redeem.rateSimulated": "The CKB price for this voucher is simulated on testnet.",
  "redeem.chatLink": "Keep using free tries in chat meanwhile",
  "redeem.retry": "Try again",
  "redeem.goOnWithStopped": "Continue the stopped setup",
  "redeem.discard": "Start again with a code",
  "redeem.discardNote":
    "This stops the setup. Money already on its way stays with your wallet's keys; if it never " +
    "arrives, contact your reseller.",
  "redeem.VOUCHER_FORMAT_INVALID": "That's not a voucher code.",
  "redeem.VOUCHER_CHECKSUM_INVALID": "A character in this code is wrong.",
  "redeem.VOUCHER_UNKNOWN": "This reseller didn't issue this code. Check it, or ask your reseller.",
  "redeem.VOUCHER_USED": "Already redeemed. If it wasn't you, ask your reseller.",
  "redeem.VOUCHER_EXPIRED": "This gift has expired. Ask the sender for a new one.",
  "redeem.ADDRESS_INVALID":
    "The reseller couldn't read your wallet's address. Nothing was sent and your code still " +
    "works: try again.",
  "redeem.ADDRESS_NETWORK_MISMATCH":
    "This reseller is on another network. Nothing was sent; ask your reseller.",
  "redeem.RATE_UNAVAILABLE":
    "The reseller has no CKB price right now. Nothing was sent; your code still works. Retry " +
    "in a few minutes.",
  "redeem.TRANSFER_UNAVAILABLE":
    "The reseller couldn't send the money right now. Nothing was sent; your code still works. " +
    "Retry in a few minutes.",
  "redeem.RESELLER_UNAVAILABLE":
    "The reseller didn't answer. Try the same code again: if it was accepted, you get the same " +
    "transfer, never a second one.",
  "redeem.RESELLER_NOT_CONFIGURED": "No reseller is connected yet, so no redeeming. Nothing sent.",
  "redeem.RESELLER_PUBKEY_INVALID": "This app's reseller settings are wrong. Nothing was sent.",
  "redeem.RESELLER_ADDRESS_NOT_WSS":
    "This app's reseller can't be reached securely from a browser. Nothing was sent.",
  "redeem.SETUP_IN_PROGRESS": "A setup is already running here. Continue it, or start again.",
  "redeem.SETUP_STOPPED_OPEN_PENDING":
    "A stopped setup's channel may still appear, so a new voucher waits. Continue that setup, " +
    "or keep the app open and retry in about ten minutes.",
  "redeem.SETUP_STOPPED_TRANSFER_PENDING":
    "Redeemed: its money is on its way to your wallet's keys. A stopped setup may have money " +
    "on its way too, so no channel opens yet. Keep the app open and enter this code again " +
    "later: you get the same money, never twice. Or continue the stopped setup now. If money " +
    "never arrives, contact your reseller.",
  "redeem.SETUP_NODE_UNSUPPORTED":
    "This browser can't run your wallet, so nothing was sent. Use Chrome or Edge on Android or " +
    "a computer.",
  "redeem.SETUP_NODE_STOPPED": "Your wallet is stopped. Reload to start it; progress is kept.",
  "redeem.SETUP_INTERRUPTED": "Setup stopped early. Progress is kept: try again.",
  "redeem.TRANSFER_REJECTED":
    "The network refused the reseller's transfer, so no money arrived. Your code stays used: " +
    "contact your reseller.",
  "redeem.SETUP_FUNDS_NOT_ARRIVED": "The money hasn't arrived yet. Try again in a minute.",
  "redeem.RESELLER_NODE_UNREACHABLE":
    "The reseller didn't answer, so your channel isn't open yet. The money stays with you; " +
    "retry shortly.",
  "redeem.CHANNEL_OPEN_FAILED": "The channel couldn't open. The money comes back; retry shortly.",
  "redeem.CHANNEL_OPEN_UNCONFIRMED":
    "We can't confirm yet whether your channel opened. Try again: if it shows up, your wallet " +
    "takes it over instead of opening another. If this keeps happening, contact your reseller.",
  "redeem.OPEN_NOT_ONE_WAY":
    "The channel that opened isn't the right kind, so it isn't used. The money stays with your " +
    "keys; contact your reseller.",
  "redeem.OPEN_BELOW_MINIMUM":
    "This voucher is too small to open a channel. The money stays with your keys; contact your " +
    "reseller.",
  "help.title": "Help",
  "help.lead": "Quick answers. No jargon.",
  "help.q.pay": "How do I pay?",
  "help.a.pay":
    "Buy a voucher from a reseller with local money and redeem it here. Each message is then " +
    "paid from your channel, a few cents at a time.",
  "help.q.hold": "Who holds my money?",
  "help.a.hold":
    "You do. Your balance sits in a channel your browser opened, and only your browser can pay " +
    "from it. Withdraw when you're done: what you didn't spend comes back.",
  "help.q.fail": "Am I charged if something fails?",
  "help.a.fail":
    "A message counts as paid only once its payment goes through. Images are charged only when " +
    "delivered; if one fails, the held amount is released.",
  "help.q.unknown": "What does “we can't confirm yet” mean?",
  "help.a.unknown":
    "The network hasn't answered yet. We keep checking the same payment, so you never pay twice.",
  "help.q.browser": "What if I clear my browser?",
  "help.a.browser":
    "Your balance lives on this device. Back up your keys and withdraw before clearing site " +
    "data: a backup can't bring back money left in a channel.",
  "help.q.setup": "Why does setup take two minutes?",
  "help.a.setup":
    "The first time, your money moves on the CKB network and your channel opens. After that, " +
    "each payment takes about two seconds.",
  "help.q.iphone": "Can I use it on iPhone?",
  "help.a.iphone":
    "iPhone browsers can't run your wallet, so there a voucher becomes prepaid credit held by " +
    "{brand}, capped at one large voucher.",
  "help.q.testnet": "Is this real money?",
  "help.a.testnet": "Not yet. This preview runs on CKB testnet: never use real funds.",
  "node.status.label": "Wallet status",
  "node.phase.starting": "Starting",
  "node.phase.connecting": "Connecting",
  "node.phase.ready": "Ready",
  "node.phase.paused": "Paused",
  "node.phase.offline": "Offline",
  "node.phase.credit": "Prepaid credit",
  "node.light": "Wallet: {state}",
  "node.reload": "Reload",
  "node.stopped.startTimeout": "Your wallet is taking too long to start. Reload to try again.",
  "node.stopped.startFailed": "Your wallet couldn't start. Reload to try again.",
  "node.stopped.storeFailed":
    "This browser won't let us save your wallet's keys. Allow site storage, then reload.",
  "node.stopped.stopped": "Your wallet is stopped. Reload to start it again.",
  "node.storageLost":
    "This browser lost your channel's data, so your wallet is stopped. Don't clear site data; " +
    "ask your reseller for help.",
  "node.otherTab": "{brand} is open in another window or tab.",
  "node.moved": "{brand} is now open in another window. Your wallet runs there.",
  "node.taking": "Moving your wallet to this window…",
  "node.useHere": "Use it here",
  "node.credit.title": "Credit mode",
  "node.credit.body":
    "This browser can't run your own wallet. Here, a redeemed voucher becomes credit held by " +
    "{brand}: bought on purpose, shown as credit, capped at one large voucher.",
  "node.credit.howTo": "For a balance in your own channel, use Chrome or Edge on Android or a PC.",
  "credit.title": "Credit mode",
  "credit.heldBy": "Credit held by {brand}",
  "credit.why":
    "This browser can't run your own wallet, so a redeemed voucher becomes credit held by " +
    "{brand}: bought on purpose, shown as credit, capped at one large voucher. Each message or " +
    "image is paid from it.",
  "credit.noWithdraw": "Credit can't be withdrawn or turned back into CKB.",
  "credit.keyLoss":
    "Your credit is tied to a key in this browser. Lose it or clear site data, and the credit " +
    "is gone. Save the key somewhere safe.",
  "credit.learnMore": "How credit mode works",
  "credit.walletLink": "Redeem a voucher to credit",
  "credit.balance": "{cents}¢ credit",
  "credit.reserved": "{cents}¢ held for a use in progress.",
  "credit.cap": "Capped at {cents}¢.",
  "credit.noCredit": "No credit yet. Redeem a voucher to add some.",
  "credit.balanceUnavailable": "Can't show your credit right now. Reload to try again.",
  "credit.simulated": "Prices and the cap are simulated on testnet.",
  "credit.historyTitle": "Recent activity",
  "credit.history.topup": "Added {cents}¢",
  "credit.history.use": "{model} · {cents}¢",
  "credit.history.useNoModel": "Use · {cents}¢",
  "credit.redeem.title": "Redeem to credit",
  "credit.redeem.submit": "Redeem to credit",
  "credit.redeem.working": "Redeeming your voucher…",
  "credit.redeem.credited": "Redeemed! {cents}¢ added. Credit: {balance}¢, held by {brand}.",
  "credit.redeem.unconfirmed":
    "We can't confirm yet that your voucher was redeemed. Check again with the same code: you " +
    "won't pay twice.",
  "credit.redeem.checkAgain": "Check again",
  "credit.redeem.VOUCHER_FORMAT_INVALID": "That's not a voucher code.",
  "credit.redeem.VOUCHER_CHECKSUM_INVALID": "A character in this code is wrong.",
  "credit.redeem.ACCOUNT_INVALID":
    "The reseller couldn't read your credit account. Nothing was paid; your code still works.",
  "credit.redeem.BODY_INVALID":
    "The reseller couldn't read this request. Nothing was paid; your code still works.",
  "credit.redeem.BODY_TOO_LARGE":
    "The reseller couldn't read this request. Nothing was paid; your code still works.",
  "credit.redeem.VOUCHER_UNKNOWN": "This reseller didn't issue this code. Check it, or ask them.",
  "credit.redeem.VOUCHER_USED": "Already redeemed. If it wasn't you, ask your reseller.",
  "credit.redeem.CREDIT_CAP_REACHED":
    "This would take your credit over its cap. Nothing was paid; your code still works.",
  "credit.redeem.CREDIT_VALUE_INVALID":
    "This voucher can't become credit. Nothing was paid; ask your reseller.",
  "credit.redeem.CREDIT_PAYMENT_FAILED":
    "The reseller couldn't add the credit. Nothing was paid; your code still works.",
  "credit.redeem.VOUCHER_EXPIRED": "This gift has expired. Ask the sender for a new one.",
  "credit.redeem.RESELLER_UNAVAILABLE":
    "Can't reach the reseller now. Retry with the same code: you won't pay twice.",
  "credit.redeem.RESELLER_NOT_CONFIGURED": "No reseller is set up here yet.",
  "credit.key.title": "Your credit key",
  "credit.key.show": "Show key",
  "credit.key.copy": "Copy",
  "credit.key.copied": "Copied",
  "credit.key.label": "Credit key",
  "credit.key.restoreTitle": "I have a credit key",
  "credit.key.restoreLead": "Paste a key you saved before or on another browser.",
  "credit.key.restore": "Use this key",
  "credit.key.CREDIT_KEY_INVALID": "That's not a credit key.",
  "credit.key.CREDIT_KEY_EXISTS": "This browser already has a credit key; it wasn't replaced.",
  "credit.key.CREDIT_KEY_UNREADABLE":
    "The saved credit key can't be read. Don't clear site data; ask your reseller.",
  "credit.key.CREDIT_KEY_STORE_UNAVAILABLE":
    "This browser won't let us save a credit key. Turn off private browsing and retry.",
  "credit.needCredit": "Add credit first: redeem a voucher.",
  "credit.pricesUnavailable": "Prices unavailable right now, so nothing can be sent.",
  "credit.modelLabel": "Model",
  "credit.price": "{model} · {cents}¢ from credit",
  "credit.chat.promptLabel": "Your message",
  "credit.chat.send": "Send",
  "credit.chat.sending": "Waiting for the answer…",
  "credit.chat.paid": "Paid from credit: {cents}¢",
  "credit.images.promptLabel": "Describe the image",
  "credit.images.make": "Make image",
  "credit.images.making": "Making your image…",
  "credit.images.delivered": "Delivered · paid from credit: {cents}¢",
  "credit.images.alt": "The image made from your description",
  "credit.images.simulated": "This image is simulated on testnet.",
  "credit.chat.simulated": "This answer is simulated on testnet.",
  "credit.unconfirmed":
    "We can't confirm yet whether this was charged. Check your credit history before retrying.",
  "credit.historyLink": "Check your credit history",
  "credit.notCharged.ANSWER_INTERRUPTED": "The answer was cut off. Not charged.",
  "credit.notCharged.ANSWER_UNAVAILABLE": "The model couldn't answer right now. Not charged.",
  "credit.notCharged.CREDIT_INSUFFICIENT": "Not enough credit. Not charged.",
  "credit.notCharged.CREDIT_KEY_INVALID": "Your credit key wasn't accepted. Not charged.",
  "credit.notCharged.CREDIT_ACCOUNT_UNKNOWN": "No credit on this key yet. Not charged.",
  "credit.notCharged.MODEL_CAP_REACHED": "This model hit its daily limit. Not charged.",
  "credit.notCharged.DAILY_CAP_REACHED": "Today's limit is reached. Not charged.",
  "credit.notCharged.SERVICE_PAUSED": "Paused for a few minutes. Try again soon. Not charged.",
  "credit.notCharged.MODEL_UNKNOWN": "This model isn't offered. Not charged.",
  "credit.notCharged.BODY_INVALID": "The service couldn't read this request. Not charged.",
  "credit.notCharged.PROMPT_TOO_LONG": "This prompt is too long. Shorten it. Not charged.",
  "credit.notCharged.CONTENT_REFUSED": "This was refused. Not charged.",
  "credit.notCharged.MODERATION_UNAVAILABLE":
    "We couldn't check this request yet. Not charged: send it again shortly.",
  "credit.notCharged.IMAGE_NOT_DELIVERED": "The image couldn't be made. Not charged.",
} as const;
