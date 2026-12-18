import { Prompts, Welcome } from "@ant-design/x";
import { Button } from "antd";
import type { JSX } from "react";
import { classNames } from "#src/shared/lib/class-names.ts";
import { LogoMark } from "#src/shared/ui/logo.tsx";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import composer from "#src/shared/ui/composer.module.css";
import styles from "#src/features/chat/ui/chat-screen.module.css";
import {
  isPersonal,
  type Workspace,
  type WorkspaceAgent,
} from "#src/features/workspaces/workspace.ts";
import { useOpenWorkspace } from "#src/features/chat/ui/use-open-workspace.ts";

export const OPENS_HINTS: Readonly<Record<NonNullable<WorkspaceAgent["opens"]>, MessageKey>> = {
  chat: "workspace.opens.chat",
  build: "workspace.opens.build",
  images: "workspace.opens.images",
  agent: "workspace.opens.agent",
};

const SUGGESTIONS: readonly MessageKey[] = [
  "chat.suggestion.trip",
  "chat.suggestion.explain",
  "chat.suggestion.caption",
  "chat.suggestion.email",
];

function HeroModes({ own }: { readonly own: readonly Workspace[] }): JSX.Element | null {
  const { t } = useI18n();
  const open = useOpenWorkspace();
  if (own.length === 0) return null;
  return (
    <div className={styles.heroModes} data-hero-modes="">
      <span className={styles.heroModesLabel}>{t("chat.yourModes")}</span>
      <ul className={styles.heroModeList}>
        {own.map((workspace) => (
          <li key={workspace.id}>
            <Button
              shape="round"
              className={classNames(styles.heroMode)}
              data-mode={workspace.id}
              onClick={() => {
                open(workspace.id);
              }}
            >
              {workspace.name}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Hero({
  onPick,
  workspace,
  own,
}: {
  readonly onPick: (text: string) => void;
  readonly workspace: Workspace;
  readonly own: readonly Workspace[];
}): JSX.Element {
  const { t } = useI18n();
  const isOwn = !isPersonal(workspace);
  const starters = isOwn && workspace.starters.length > 0 ? workspace.starters : undefined;
  return (
    <div className={composer.welcome} data-workspace={workspace.id}>
      <Welcome
        variant="borderless"
        className={classNames(composer.welcomeCard)}
        icon={<LogoMark size={56} mood="blink" />}
        title={isOwn ? workspace.name : t("chat.hero")}
        description={
          isOwn
            ? t("chat.workspaceLead", { field: workspace.domain || workspace.name })
            : t("chat.empty")
        }
      />
      {isOwn && workspace.agents.length > 0 ? (
        <p className={styles.heroAgents}>
          {t("chat.workspaceAgents", {
            agents: workspace.agents.map((agent) => `@${agent.name}`).join(", "),
          })}
        </p>
      ) : null}
      <Prompts
        wrap
        className={classNames(styles.prompts)}
        aria-label={t("chat.suggestionsLabel")}
        items={
          starters === undefined
            ? SUGGESTIONS.map((key) => ({ key, label: t(key) }))
            : starters.map((starter, index) => ({
                key: `starter-${String(index)}`,
                label: starter,
              }))
        }
        onItemClick={({ data }) => {
          const key = data.key;
          onPick(
            starters === undefined
              ? t(key as MessageKey)
              : (starters[Number(key.replace("starter-", ""))] ?? ""),
          );
        }}
      />
      {isOwn ? null : <HeroModes own={own} />}
    </div>
  );
}
