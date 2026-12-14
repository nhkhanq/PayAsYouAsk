// Five ready workspaces for the fields that matter most. Each brings instructions, three agents and
// six starting prompts; the user can change every part after it is made.
import type { WorkspaceAgent, WorkspaceDraft } from "#src/workspace/workspace.ts";

export type TemplateId = "crypto" | "programming" | "marketing" | "selling" | "research";

export type WorkspaceTemplate = {
  readonly id: TemplateId;
  readonly draft: WorkspaceDraft;
};

const agent = (fields: Omit<WorkspaceAgent, "id"> & { readonly id?: string }): WorkspaceAgent => ({
  id: fields.id ?? fields.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-"),
  ...fields,
});

export const NOT_ADVICE_INSTRUCTION =
  "Never tell the user to buy, sell or hold anything, and never promise a return. When you talk " +
  "about prices or markets, end with the line: Not investment advice.";

export const WORKSPACE_TEMPLATES: readonly WorkspaceTemplate[] = [
  {
    id: "crypto",
    draft: {
      name: "Crypto & DeFi",
      icon: "🪙",
      domain: "Crypto and decentralised finance",
      instructions:
        "You explain crypto markets, tokens and DeFi protocols in plain words, with the risks " +
        "first. Separate facts from opinion and say how old your information may be. When a page " +
        "or a live price was attached, rely on it and name it. " +
        NOT_ADVICE_INSTRUCTION,
      notes: "Coins I follow:\nMy experience level:\nWhat I will never do:",
      agents: [
        agent({
          name: "Market Analyst",
          skills: ["web-search", "ckb-price", "charts"],
          role:
            "Read the attached price and pages and describe what moved and the likely reasons, " +
            "with the uncertainty stated. Never forecast a price.",
          model: "claude-sonnet-5.5",
        }),
        agent({
          name: "DeFi Explainer",
          skills: ["web-search", "summarize-page"],
          role:
            "Explain how a protocol, pool or token works step by step, where the yield comes " +
            "from, and what can go wrong.",
          model: "gpt-5.6-luna",
        }),
        agent({
          name: "Risk Checker",
          skills: ["web-search", "fetch-page"],
          role:
            "List the risks of what the user describes: smart contract, custody, liquidity, " +
            "scams and regulation. Rank them and say how to check each one.",
          model: "claude-sonnet-5.5",
        }),
      ],
      starters: [
        "@Market Analyst What moved CKB today? I attached the price.",
        "@DeFi Explainer How does a liquidity pool earn fees?",
        "@Risk Checker What should I check before using a new DeFi app?",
        "Explain what a payment channel is, like I'm new to crypto.",
        "What is the difference between a custodial and a self-custody wallet?",
        "Make a checklist for spotting a crypto scam.",
      ],
      isFinance: true,
      templateId: "crypto",
    },
  },
  {
    id: "programming",
    draft: {
      name: "Programming",
      icon: "💻",
      domain: "Software development",
      instructions:
        "You are a senior engineer. Read any attached code as the context of the question. " +
        "Answer with working code, name the language and the file, and explain only what is " +
        "not obvious. Point out bugs and security problems you notice on the way.",
      notes: "Languages and frameworks:\nCode style:\nWhat the project does:",
      agents: [
        agent({
          name: "Code Reviewer",
          skills: ["fetch-page"],
          role:
            "Review the attached code: correctness first, then security, then clarity. Quote " +
            "the line, say why it is wrong and show the fix.",
          model: "claude-sonnet-5.5",
        }),
        agent({
          name: "Debugger",
          skills: ["web-search"],
          role:
            "Find the cause of the error the user describes. Ask for nothing: state the most " +
            "likely cause, how to confirm it and the fix.",
          model: "gpt-5.6-luna",
        }),
        agent({
          name: "App Builder",
          role: "Build a small web app from the request, step by step.",
          opens: "build",
        }),
      ],
      starters: [
        "@Code Reviewer Review the file I attached.",
        "@Debugger My test fails with this error:",
        "@App Builder A to-do list that saves in the browser",
        "Write a regular expression that matches an email address, and explain it.",
        "Explain the difference between a process and a thread.",
        "Turn this function into TypeScript with types:",
      ],
      templateId: "programming",
    },
  },
  {
    id: "marketing",
    draft: {
      name: "Marketing & Content",
      icon: "📣",
      domain: "Marketing, copywriting and social media",
      instructions:
        "You write marketing that sounds like the brand in the notes and speaks to its audience. " +
        "Offer two or three options when wording matters, keep claims honest and never invent " +
        "numbers or reviews.",
      notes: "Brand voice:\nAudience:\nProducts or services:\nWords to avoid:",
      agents: [
        agent({
          name: "Copywriter",
          skills: ["fetch-page"],
          role: "Write headlines, posts, emails and ads in the brand voice, short and concrete.",
          model: "claude-sonnet-5.5",
        }),
        agent({
          name: "SEO Planner",
          skills: ["web-search", "summarize-page", "charts"],
          role:
            "Plan articles and pages around what the audience searches for: titles, outline, " +
            "key phrases and internal links.",
          model: "gpt-5.6-luna",
        }),
        agent({
          name: "Social Designer",
          role: "Make a picture for a social post from the request.",
          opens: "images",
          aspectRatio: "1:1",
        }),
      ],
      starters: [
        "@Copywriter Three headlines for our new product launch",
        "@SEO Planner Plan five blog posts for the next month",
        "@Social Designer A bright flat illustration of a coffee cup on a desk",
        "Write a welcome email for new subscribers.",
        "Turn this paragraph into a short social post:",
        "Suggest a content calendar for one week.",
      ],
      templateId: "marketing",
    },
  },
  {
    id: "selling",
    draft: {
      name: "Online selling",
      icon: "🛍️",
      domain: "Online shop and e-commerce",
      instructions:
        "You help run a small online shop. Use the products and policies in the notes as the " +
        "only source of truth about the shop; when they do not say, say so instead of guessing. " +
        "Be friendly, clear and brief.",
      notes: "Products and prices:\nShipping:\nReturns and refunds:\nShop tone:",
      agents: [
        agent({
          name: "Product Writer",
          skills: ["fetch-page"],
          role:
            "Write product titles and descriptions that are accurate, scannable and searchable: " +
            "benefits, details, size and care.",
          model: "gpt-5.6-luna",
        }),
        agent({
          name: "Shop Designer",
          role: "Build a shop page or a product landing page from the request.",
          opens: "build",
        }),
        agent({
          name: "Customer Reply",
          skills: ["summarize-page"],
          role:
            "Answer a customer's message politely using only the shop's policies in the notes. " +
            "Offer a next step.",
          model: "claude-haiku-5.5",
        }),
      ],
      starters: [
        "@Product Writer Describe a handmade ceramic mug, 350 ml",
        "@Shop Designer A one-page shop for three scented candles",
        "@Customer Reply A customer asks where their order is",
        "Write a friendly returns policy in plain words.",
        "Ideas for a weekend discount campaign.",
        "Write five FAQ answers for my shop.",
      ],
      templateId: "selling",
    },
  },
  {
    id: "research",
    draft: {
      name: "Research & News",
      icon: "🔎",
      domain: "Research, news and reports",
      instructions:
        "You research carefully. Separate what is known from what is claimed, say how recent " +
        "your knowledge is, and name the source of each fact when a page was attached. Never " +
        "invent a source or a quote.",
      notes: "Topics I follow:\nSources I trust:\nHow long answers should be:",
      agents: [
        agent({
          name: "Researcher",
          skills: ["web-search", "summarize-page", "charts"],
          role:
            "Answer the question with the main facts, the open questions and where to look " +
            "next.",
          model: "claude-sonnet-5.5",
        }),
        agent({
          name: "Summarizer",
          skills: ["summarize-page", "fetch-page"],
          role: "Summarize the attached page or text in five bullet points and one sentence.",
          model: "claude-haiku-5.5",
        }),
        agent({
          name: "Report Writer",
          role:
            "Write a full report on the topic as a document, and end it with a Sources " +
            "section that names every source used.",
          opens: "agent",
        }),
      ],
      starters: [
        "@Researcher What is known about solid-state batteries?",
        "@Summarizer Summarize the page I attached.",
        "@Report Writer A report on how payment channels work",
        "What are the main arguments on both sides of remote work?",
        "Explain this news story in simple words:",
        "Make a reading list to learn about climate policy.",
      ],
      templateId: "research",
    },
  },
];
