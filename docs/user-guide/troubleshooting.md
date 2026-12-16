# Troubleshooting

[← User guide](README.md)

What to do when something waits, stops or looks wrong, where to find quick answers in the app, and how developers pay
per request.

## Contents

1. [Common problems](#1-common-problems)
2. [When setup cannot confirm your channel](#2-when-setup-cannot-confirm-your-channel)
3. [Help in the app](#3-help-in-the-app)
4. [For developers](#4-for-developers)

## 1. Common problems

| Problem                                         | What to do                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **"We can't confirm yet"** stays on screen      | Keep the tab open and in front, then choose **Check again**. A hidden tab pauses the wallet. The same payment is checked; you are never charged twice |
| Setup stopped part way                          | Open **Redeem** again. Saved progress continues from where it stopped. Do not enter a new code for the same voucher |
| Setup says it is **Paused**                     | The tab went to the background. Come back to it and setup continues                                         |
| **Moving your wallet to this window…**          | The app is open in another window too. The wallet runs in the window opened last; close the other one, or continue in the newest |
| The wallet light is dark or pulsing             | The wallet is starting or reconnecting. Wait a few seconds with the tab in front                             |
| A use was refused with **Limit reached**        | Raise the limit in **Wallet → Spending limits**, or the workspace's daily budget                             |
| An answer ends with **The answer stops here**   | The answer reached the length its price covers. Use **Document** in chat, or the Agent, for longer texts     |
| A top-up from JoyID says your coins are held    | Choose **Free my CKB** and sign the transfer, then top up again                                              |
| The JoyID window does not open                  | Allow pop-ups for the site. From the installed app, use the browser instead                                  |
| Your balance shows 0 after a long time away     | If your wallet stayed closed or offline for a long time, the reseller's node may close your channel on its own. What you had not spent goes back on CKB to your wallet's own keys, so keep your key backup. Redeem a voucher or top up to open a new channel. If the amount does not come back, contact your reseller |
| You want to change browser or device            | Back up your keys, withdraw, then restore on the new device and redeem or top up there                       |

## 2. When setup cannot confirm your channel

Sometimes the network does not confirm the new channel in time. Setup then stops at **Channel opening** and says **We
can't confirm yet that your channel is open**. It keeps checking, and no second channel is opened. It also shows how
much is **on its way, not in your channel yet**.

<table>
  <tr>
    <td><img src="images/mobile/cant-confirm-yet.jpg" alt="Setup stopped: We can't confirm yet that your channel is open" width="240"></td>
    <td>

**What to do:**

1. Keep the page open and in front for a few minutes. Most of the time the channel is confirmed and setup goes on.
2. If it stays stopped, choose **Continue the stopped setup** when the app offers it.
3. **Start again with a code** stops this setup. Money already on its way stays with your wallet's keys. If it never
   arrives, contact your reseller.

</td>
  </tr>
</table>

## 3. Help in the app

**Help** answers the common questions in a few lines: how to pay, who holds your money, whether you are charged when
something fails, what "we can't confirm yet" means, what happens if you clear your browser, why setup takes two
minutes, iPhone, and whether this is real money.

<table>
  <tr><th>Computer</th><th>Phone</th></tr>
  <tr>
    <td><img src="images/web/help.jpg" alt="The Help screen: quick answers, no jargon" width="560"></td>
    <td><img src="images/mobile/help.jpg" alt="The Help screen on a phone" width="220"></td>
  </tr>
</table>

## 4. For developers

**API for developers** in the menu walks through one paid request step by step, with the base URL and a quickstart
you can copy. There is no API key: each request is paid from your own Fiber node.

![The API page: base URL and quickstart](images/web/api.jpg)

- The [`payasyouask` command-line client and MCP server](../../apps/agent-cli/README.md) let a script or an AI agent
  pay per call from its own Fiber node.
- To run a reseller, see the [reseller kit](../../apps/reseller/README.md) and the [Resellers](reseller.md) page.
- How it works inside: [architecture](../architecture.md) and [glossary](../glossary.md).

---

← [Wallet and safety](wallet.md) · Back to the [User guide](README.md)
