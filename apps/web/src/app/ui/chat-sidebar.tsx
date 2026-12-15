import { Conversations } from "@ant-design/x";
import { Button } from "antd";
import { useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import { getPageChatHistory, type ChatHistory } from "#src/features/chat/chat-history.ts";
import type { ChatSession } from "#src/features/chat/chat-session.ts";
import { getPageChatSession, useChatSessionState } from "#src/features/chat/use-chat-session.ts";
import { classNames } from "#src/shared/lib/class-names.ts";
import styles from "#src/app/ui/chat-sidebar.module.css";
import { ConfirmDelete } from "#src/shared/ui/confirm-delete.tsx";
import { Icon } from "#src/shared/ui/icon.tsx";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import { routeHref } from "#src/shared/routing/routes.ts";
import { inWorkspace, useWorkspaces } from "#src/features/workspaces/page-workspaces.ts";

const goToChat = (): void => {
  if (window.location.hash !== routeHref("chat")) window.location.hash = routeHref("chat");
};

export function ChatSidebar(props: {
  readonly session?: ChatSession;
  readonly history?: ChatHistory;
  readonly onPick?: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const session = props.session ?? getPageChatSession();
  const history = props.history ?? getPageChatHistory();
  const state = useChatSessionState(session);
  const saved = useSyncExternalStore(history.subscribe, history.list, history.list);
  const workspaces = useWorkspaces();
  const chats = inWorkspace(saved, workspaces.opened, workspaces.list);
  const isBusy = state.hasPending;
  const [toRemove, setToRemove] = useState<{ readonly id: string; readonly title: string }>();

  const open = (id: string): void => {
    if (id !== state.chatId) {
      const messages = history.load(id);
      if (messages === undefined || !session.openChat(id, messages)) return;
    }
    goToChat();
    props.onPick?.();
  };

  return (
    <div className={styles.root}>
      <Button
        block
        size="large"
        className={classNames(styles.newChat)}
        data-action="sidebar-new-chat"
        disabled={isBusy}
        {...(isBusy ? { title: t("chat.waitForMessage") } : {})}
        icon={<Icon name="plus" size={18} />}
        onClick={() => {
          if (state.messages.length > 0 && !session.newChat()) return;
          goToChat();
          props.onPick?.();
        }}
      >
        {t("chat.newChat")}
      </Button>
      <h2 className={styles.heading} id="sidebar-recents">
        {t("chat.recents")}
      </h2>
      {chats.length === 0 ? (
        <p className={styles.empty}>{t("chat.historyEmpty")}</p>
      ) : (
        <Conversations
          className={classNames(styles.list)}
          aria-labelledby="sidebar-recents"
          activeKey={state.chatId}
          items={chats.map((chat) => {
            const isCurrent = chat.id === state.chatId;
            return {
              key: chat.id,
              disabled: isBusy && !isCurrent,
              label: (
                <span className={styles.item}>
                  <button
                    type="button"
                    className={styles.open}
                    disabled={isBusy && !isCurrent}
                    aria-current={isCurrent ? "true" : undefined}
                  >
                    {chat.title}
                  </button>
                  <button
                    type="button"
                    className={styles.remove}
                    aria-label={t("chat.historyDelete", { title: chat.title })}
                    disabled={isCurrent && isBusy}
                    onClick={(event) => {
                      event.stopPropagation();
                      setToRemove({ id: chat.id, title: chat.title });
                    }}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </span>
              ),
            };
          })}
          onActiveChange={(key) => {
            open(key);
          }}
        />
      )}
      <ConfirmDelete
        title={toRemove?.title}
        body={t("confirmDelete.chatBody")}
        onConfirm={() => {
          if (toRemove !== undefined) history.remove(toRemove.id);
          setToRemove(undefined);
        }}
        onCancel={() => {
          setToRemove(undefined);
        }}
      />
    </div>
  );
}
