import { Conversations } from "@ant-design/x";
import { Button } from "antd";
import { useSyncExternalStore } from "react";
import type { JSX } from "react";
import { getPageChatHistory, type ChatHistory } from "#src/chat/chat-history.ts";
import type { ChatSession } from "#src/chat/chat-session.ts";
import { getPageChatSession, useChatSessionState } from "#src/chat/use-chat-session.ts";
import { classNames } from "#src/class-names.ts";
import styles from "#src/components/chat-sidebar.module.css";
import { Icon } from "#src/components/icon.tsx";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import { routeHref } from "#src/routes.ts";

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
  const chats = useSyncExternalStore(history.subscribe, history.list, history.list);
  const isBusy = state.hasPending;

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
                      history.remove(chat.id);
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
    </div>
  );
}

export function NewChatIconButton(props: {
  readonly className?: string;
  readonly session?: ChatSession;
}): JSX.Element {
  const { t } = useI18n();
  const session = props.session ?? getPageChatSession();
  const state = useChatSessionState(session);
  return (
    <Button
      type="text"
      shape="circle"
      size="large"
      className={classNames(props.className)}
      aria-label={t("chat.newChat")}
      title={state.hasPending ? t("chat.waitForMessage") : t("chat.newChat")}
      data-action="new-chat"
      disabled={state.hasPending}
      icon={<Icon name="compose" size={22} />}
      onClick={() => {
        if (state.messages.length > 0 && !session.newChat()) return;
        goToChat();
      }}
    />
  );
}
