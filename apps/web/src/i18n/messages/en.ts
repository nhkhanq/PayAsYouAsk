export const en = {
  "app.skipToContent": "Skip to content",
  "app.notice":
    "Preview build for the Fiber Network Product Hackathon. This page does not move money.",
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
  "gift.title": "Gift",
  "gift.receive.lead": "You opened a gift link for AI uses.",
  "gift.receive.ready":
    "Gift link received. The reseller checks it only when you redeem it: it may have expired, or it may already have been redeemed.",
  "gift.receive.redeem": "Go to redeem",
  "gift.receive.note":
    "Redeeming is coming soon. The gift stays on this page until you reload it; the link still holds it.",
  "gift.invalid.VOUCHER_FORMAT_INVALID":
    "This gift link is broken. Ask the person who sent it to send it again.",
  "gift.invalid.VOUCHER_CHECKSUM_INVALID":
    "A character in this gift link is wrong. Ask the person who sent it to send it again.",
  "gift.give.lead":
    "Turn a voucher you have not redeemed into a link for one friend. The link works once and expires after a set time.",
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
    "Until it is redeemed, anyone with the link can redeem it. Your own code still works, and whichever is redeemed first uses the voucher.",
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
    "redeemed voucher would become credit with {brand} instead: bought explicitly, shown as " +
    "credit, and capped at one large voucher.",
  "node.credit.howTo":
    "For a balance in your own channel, open this page in Chrome or Edge on Android or a computer.",
  "node.credit.notYet": "Credit mode is not available yet.",
} as const;
