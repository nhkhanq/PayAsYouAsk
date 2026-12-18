import type { MessageKey } from "#src/shared/i18n/messages.ts";
import type { SkillId } from "#src/features/workspaces/workspace.ts";

export const SKILL_KEYS: Readonly<
  Record<SkillId, { readonly label: MessageKey; readonly hint: MessageKey }>
> = {
  "web-search": { label: "skill.webSearch", hint: "skill.webSearchHint" },
  "summarize-page": { label: "skill.summarizePage", hint: "skill.summarizePageHint" },
  charts: { label: "skill.charts", hint: "skill.chartsHint" },
};
