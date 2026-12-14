import type { MessageKey } from "#src/i18n/messages.ts";
import type { SkillId } from "#src/workspace/workspace.ts";

export const SKILL_KEYS: Readonly<
  Record<SkillId, { readonly label: MessageKey; readonly hint: MessageKey }>
> = {
  "web-search": { label: "skill.webSearch", hint: "skill.webSearchHint" },
  "fetch-page": { label: "skill.fetchPage", hint: "skill.fetchPageHint" },
  "summarize-page": { label: "skill.summarizePage", hint: "skill.summarizePageHint" },
  "ckb-price": { label: "skill.ckbPrice", hint: "skill.ckbPriceHint" },
  charts: { label: "skill.charts", hint: "skill.chartsHint" },
};
