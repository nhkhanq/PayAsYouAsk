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
  "images.title": "Images",
  "images.empty": "Images are charged only when they are delivered.",
  "wallet.title": "Wallet",
  "wallet.empty": "Your balance will show here, in your channel.",
  "wallet.giftLink": "Give a voucher as a gift",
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
  "sweep.lead": "Money held on chain by this device's keys, outside your channel: {amount} CKB.",
  "sweep.submit": "Send it to this address",
  "sweep.reached": "Sent in transaction {txHash}.",
  "sweep.failed": "The network refused this transaction. Nothing was sent.",
  "sweep.timeout":
    "We can't confirm yet that it was sent (transaction {txHash}). We keep checking.",
  "sweep.SWEEP_NOTHING_TO_SEND": "There is nothing on chain to send.",
  "sweep.SWEEP_TOO_SMALL":
    "The amount on chain is too small to send: a CKB cell needs at least 61 CKB.",
  "sweep.SWEEP_CHANNEL_OPENING":
    "A channel is being opened with this money. Wait until it is ready.",
  "clear.title": "Remove this node from this browser",
  "clear.lead": "This deletes your node's keys and channel data from this browser.",
  "clear.CLEAR_CHANNEL_OPEN":
    "You have an open channel. Withdraw first: once this browser's data is gone, the balance in " +
    "your channel cannot be recovered, not even from a backup.",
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
  "gift.receive.note":
    "Redeeming is coming soon. The gift stays on this page until you reload it; the link still " +
    "holds it.",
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
    "redeemed voucher would become credit held by {brand} instead: bought explicitly, shown as " +
    "credit, and capped at one large voucher.",
  "node.credit.howTo":
    "For a balance in your own channel, open this page in Chrome or Edge on Android or a computer.",
  "node.credit.notYet": "Credit mode is not available yet.",
} as const;
