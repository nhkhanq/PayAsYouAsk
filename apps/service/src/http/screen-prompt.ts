import { type Moderation, ModerationUnavailableError } from "#src/chat/moderation.ts";
import { moderationUnavailableReply, type Reply } from "#src/http/replies.ts";
import type { Logger } from "#src/logging/logger.ts";

export type ScreenPrompt = (prompt: string, logger: Logger) => Promise<Reply | undefined>;

// Before any invoice, hold, free try or credit: a refused or unchecked prompt is never charged.
export function createScreenPrompt(moderation: Moderation | undefined): ScreenPrompt {
  return async (prompt, logger) => {
    if (moderation === undefined) return undefined;
    let verdict;
    try {
      verdict = await moderation(prompt);
    } catch (error) {
      if (!(error instanceof ModerationUnavailableError)) throw error;
      logger.warn("moderation unavailable", { error });
      return moderationUnavailableReply;
    }
    if ("allow" in verdict) return undefined;
    const { refuse, category } = verdict;
    logger.info("prompt refused", { code: refuse, category });
    return {
      status: 422,
      body: {
        error: refuse,
        category,
        message: `This request was refused by moderation (${category}). Not charged.`,
      },
    };
  };
}
