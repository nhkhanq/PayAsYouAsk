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

/**
 * New chat and the saved chats, always in reach beside the page, as in other chat apps: a long
 * conversation never pushes them out of sight.
 */
export function ChatSidebar(props: {
  readonly session?: ChatSession;
  readonly history?: ChatHistory;
  /** Called once a chat is opened or started, so a menu holding the list can close. */
  readonly onPick?: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const session = props.session ?? getPageChatSession();
  const history = props.history ?? getPageChatHistory();
  const state = useChatSessionState(session);
  const chats = useSyncExternalStore(history.subscribe, history.list, history.list);
  const isBusy = state.hasPending;

  return (
    <div className={styles.root}>
      <button
        type="button"
        className={styles.newChat}
        data-action="sidebar-new-chat"
        disabled={isBusy}
        title={isBusy ? t("chat.waitForMessage") : undefined}
        onClick={() => {
          if (state.messages.length > 0 && !session.newChat()) return;
          goToChat();
          props.onPick?.();
        }}
      >
        <Icon name="plus" size={18} />
        {t("chat.newChat")}
      </button>
      <h2 className={styles.heading} id="sidebar-recents">
        {t("chat.recents")}
      </h2>
      {chats.length === 0 ? (
        <p className={styles.empty}>{t("chat.historyEmpty")}</p>
      ) : (
        <ul className={styles.list} aria-labelledby="sidebar-recents">
          {chats.map((chat) => {
            const isCurrent = chat.id === state.chatId;
            return (
              <li key={chat.id} className={classNames(styles.item, isCurrent && styles.current)}>
                <button
                  type="button"
                  className={styles.open}
                  disabled={isBusy && !isCurrent}
                  aria-current={isCurrent ? "true" : undefined}
                  onClick={() => {
                    if (!isCurrent) {
                      const messages = history.load(chat.id);
                      if (messages === undefined || !session.openChat(chat.id, messages)) return;
                    }
                    goToChat();
                    props.onPick?.();
                  }}
                >
                  {chat.title}
                </button>
                <button
                  type="button"
                  className={styles.remove}
                  aria-label={t("chat.historyDelete", { title: chat.title })}
                  disabled={isCurrent && isBusy}
                  onClick={() => {
                    history.remove(chat.id);
                  }}
                >
                  <Icon name="trash" size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** New chat as one icon, for the phone's top bar, as in other chat apps. */
export function NewChatIconButton(props: {
  readonly className?: string;
  readonly session?: ChatSession;
}): JSX.Element {
  const { t } = useI18n();
  const session = props.session ?? getPageChatSession();
  const state = useChatSessionState(session);
  return (
    <button
      type="button"
      className={props.className}
      aria-label={t("chat.newChat")}
      title={state.hasPending ? t("chat.waitForMessage") : t("chat.newChat")}
      data-action="new-chat"
      disabled={state.hasPending}
      onClick={() => {
        if (state.messages.length > 0 && !session.newChat()) return;
        goToChat();
      }}
    >
      <Icon name="compose" size={22} />
    </button>
  );
}
