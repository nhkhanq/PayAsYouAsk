import type { JSX } from "react";
import { classNames } from "#src/shared/lib/class-names.ts";
import styles from "#src/features/chat/ui/mention-list.module.css";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { WorkspaceAgent } from "#src/features/workspaces/workspace.ts";

const MENTION_TAIL = /(?:^|\s)@([^@\n]{0,30})$/u;

/** The agents the text's last "@" may be naming, or undefined when the text does not end in one. */
export function mentionOptions(
  text: string,
  agents: readonly WorkspaceAgent[],
): readonly WorkspaceAgent[] | undefined {
  const query = MENTION_TAIL.exec(text)?.[1];
  if (query === undefined || agents.length === 0) return undefined;
  const typed = query.toLowerCase();
  const matching = agents.filter((agent) => agent.name.toLowerCase().startsWith(typed));
  const isComplete = matching.some((agent) => agent.name.toLowerCase() === typed.trimEnd());
  return matching.length === 0 || isComplete ? undefined : matching;
}

const mentionLabel = (agent: WorkspaceAgent): string => `@${agent.name}`;

/** The text with its last "@..." replaced by the agent's full name and a space. */
export const withMention = (text: string, agent: WorkspaceAgent): string =>
  text.replace(/@[^@\n]*$/u, `@${agent.name} `);

export function MentionList(props: {
  readonly id: string;
  readonly options: readonly WorkspaceAgent[];
  readonly activeIndex: number;
  readonly hint: (agent: WorkspaceAgent) => string | undefined;
  readonly onPick: (agent: WorkspaceAgent) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <ul id={props.id} role="listbox" aria-label={t("chat.mentionList")} className={styles.list}>
      {props.options.map((agent, index) => (
        <li
          key={agent.id}
          id={`${props.id}-${agent.id}`}
          role="option"
          aria-selected={index === props.activeIndex}
          className={classNames(styles.option, index === props.activeIndex && styles.active)}
          onMouseDown={(event) => {
            event.preventDefault();
            props.onPick(agent);
          }}
        >
          <span className={styles.name}>{mentionLabel(agent)}</span>
          <span className={styles.hint}>{props.hint(agent)}</span>
        </li>
      ))}
    </ul>
  );
}
