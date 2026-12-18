# Agent, Build and workspaces

[← User guide](README.md)

For work longer than one message: documents written part by part, small web apps written and run for you, and
workspaces that keep one field of work apart.

## Contents

1. [Agent: documents written step by step](#1-agent-documents-written-step-by-step)
2. [Build: small web apps](#2-build-small-web-apps)
3. [Workspaces](#3-workspaces)

## 1. Agent: documents written step by step

The Agent writes a document longer than one message can hold. Each part is its own paid message, and the whole run
stays within a budget you approve.

### Start with a goal

1. Open **Agent** and describe what the document should be about.
2. Choose **↑** (**Suggest what to cover**). Planning is one paid message.

<table>
  <tr><th>Computer</th><th>Phone</th></tr>
  <tr>
    <td><img src="images/web/agent-goal.jpg" alt="The Agent screen with a goal typed in" width="560"></td>
    <td><img src="images/mobile/agent.jpg" alt="The Agent screen on a phone" width="220"></td>
  </tr>
</table>

### Pick what to cover

The agent suggests up to 10 parts. Tick the ones you want (up to 8), or add your own with **Add your own**. Under the
list, the app shows what the document will cost: the number of paid messages (one per part, plus one for the title
and introduction), about how much that is, and the most it can cost if parts need to continue.

![Pick what to cover: suggested sections, the estimate and Write it, up to 102 CKB](images/web/agent-pick.jpg)

_The sections in this example were suggested in German. You can untick any suggestion and add your own._

Choose **Write it, up to …** to approve that maximum, or **Start over**. Nothing more is spent without a new run.

### Watch it write

Each part shows **Paying and working…**, then **Paid** with its price and the model that wrote it. The bar at the top
shows what was paid so far out of the budget. **Stop after this step** ends the run cleanly; what was written is kept.

When it is done, the app says **Done. Every step above was paid separately.** Save the document with **Word** or
**PDF**. Making the file is free: it is built on your device.

![The finished document: Done, the file ready as Word or PDF, and each paid step](images/web/agent-done.jpg)

**Need more for the next part?** The agent stops and asks you first. You can allow more or stop there. A run that stops
keeps what it wrote, and you can continue it later with the parts that are left.

Finished documents are kept in this browser, up to 30, and listed under **Your documents**.

## 2. Build: small web apps

Build makes a small web app (React and TypeScript) from a description, runs it in a preview, and fixes it if it
breaks. Every plan, file and fix is a paid step.

### Describe the app

1. Open **Build**. Describe the app, or pick one of the **Ideas to start from** to fill in a description.
2. Check the model and its price per step. Planning is one short message.
3. Choose **↑** (**Build it**).

<table>
  <tr><th>Computer</th><th>Phone</th></tr>
  <tr>
    <td><img src="images/web/build-request.jpg" alt="Build your ideas: a focus timer described, the model and its price" width="560"></td>
    <td><img src="images/mobile/build-request.jpg" alt="Build on a phone with a snake game described" width="220"></td>
  </tr>
</table>

### Approve the estimate

The agent plans the files, then asks before it spends more: **Ready to build** shows how many files it planned, about
what they cost, and the most the build can cost if files continue or need fixes. Choose **Build it, up to …**, or
**Not now**.

![Ready to build: 3 files planned, Build it up to 288 CKB, or Not now](images/web/build-approve.jpg)

### Watch it build

Each file is written as its own paid step, then the app runs it in the preview to check it.

<table>
  <tr>
    <td align="center"><b>Writing a file</b></td>
    <td align="center"><b>Done: the app runs</b></td>
  </tr>
  <tr>
    <td><img src="images/web/build-writing.jpg" alt="Write src/App.tsx: Paying and working" width="420"></td>
    <td><img src="images/web/build-done.jpg" alt="Done: it ran without errors, with the timer app in the preview" width="420"></td>
  </tr>
</table>

When it is done, the app says **Done: it ran without errors. Every step above was paid separately.** and shows the
total paid for the app.

| Control              | What it does                                                                       |
| -------------------- | ---------------------------------------------------------------------------------- |
| **Preview** / **Code** | Try the app, or read its files                                                   |
| **Phone** / **Desktop** | Preview the app at phone or desktop width                                       |
| **Run again**        | Restart the app in the preview                                                     |
| **Download**         | Save the app's files                                                               |
| **Share**            | Get a link that anyone can open for 7 days. A shared app runs sandboxed, apart from this site and your wallet |
| Box under the steps  | Ask for a change. Each change is a paid step, with its price shown first           |
| **All apps**         | Back to the list of apps you built                                                 |

![The Code tab: the app's files and index.html](images/web/build-code.jpg)

Every paid step saves a version, and you can go back to an earlier one. Apps run only in the preview frame and can
read nothing of your wallet. They are kept in this browser and listed under **Your apps**.

## 3. Workspaces

A workspace keeps one field of work apart: its own instructions, notes, specialist agents, starting prompts and daily
budget. **Chat**, **Images**, **Agent** and **Build** in the menu stay general.

### Create a workspace

1. Open **Workspaces** and choose **New workspace**.
2. Start from a template (**Crypto & DeFi**, **Programming**, **Marketing & Content**, **Online selling**, **Research &
   News**) or from **Blank workspace**.

<table>
  <tr><th>Computer</th><th>Phone</th></tr>
  <tr>
    <td><img src="images/web/workspace-templates.jpg" alt="New workspace: six templates to start from" width="560"></td>
    <td><img src="images/mobile/workspace-templates.jpg" alt="Workspace templates on a phone" width="220"></td>
  </tr>
</table>

3. Adjust what the template filled in:

| Field                     | What it is                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------- |
| **Name**, **Field**       | What the workspace is called and what it is about                                              |
| **Expert instructions**   | How the AI should answer in this workspace                                                     |
| **Notes**                 | Facts it should keep in mind, such as topics you follow or how long answers should be          |
| **Daily budget (optional)** | The most this workspace's messages and tools may cost in one day, price plus fee. Your wallet's limits still apply |

Instructions and notes go with every message in the workspace and do not change its price. The meter under them shows
how much of the 2,048 bytes they use.

<table>
  <tr>
    <td><img src="images/web/workspace-form.jpg" alt="The workspace form: name, field, instructions, notes and daily budget" width="560"></td>
    <td><img src="images/mobile/workspace-form.jpg" alt="The workspace form on a phone" width="220"></td>
  </tr>
</table>

4. Set up the **Agents**, up to five specialists. Each has a name (used after `@`), a role, a preferred model and its
   **Skills**: **Search the web**, **Summarize a page** and **Charts**. An agent can also hand a request over to
   Images, Agent or Build, for example **Starts an Agent document with your request**.

![Agents: Researcher, Summarizer and Report Writer with their roles, models and skills](images/web/workspace-agents.jpg)

5. Edit the **Starting prompts**, then choose **Create workspace**.

### Work inside a workspace

The workspace opens at once. Its starting prompts are ready to pick, and the skills of the agents appear as buttons
above the message box, each with its price.

<table>
  <tr><th>Computer</th><th>Phone</th></tr>
  <tr>
    <td><img src="images/web/workspace-open.jpg" alt="The Research and News workspace with its starting prompts and skill buttons" width="560"></td>
    <td><img src="images/mobile/workspace-open.jpg" alt="The Programming workspace on a phone: Programming is ready" width="220"></td>
  </tr>
</table>

Type `@` to ask one of its agents. The list shows each agent with its model or what it does.

![Typing @ lists the workspace's agents](images/web/workspace-mention.jpg)

- **Chats, pictures, documents and apps** made in a workspace are listed only inside it.
- **Switch** between spaces from the **Workspaces** page, or with the picker beside the model in the message box. The
  app does not switch while a payment is not yet settled.
- **Leave** a workspace with **×** next to its name in the menu.

### Manage your workspaces

The **Workspaces** page lists your workspaces. On each card, the sliders icon edits it and the bin icon deletes it,
after asking you to confirm. Deleting keeps its chats, documents, apps and pictures; they move back to the general
space. You can keep up to 20 workspaces.

![The Workspaces page with the Research and News card, Open now](images/web/workspace-list.jpg)

---

← [Chat and images](chat-and-images.md) · Next: [Wallet and safety](wallet.md) →
