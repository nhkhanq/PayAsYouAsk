import { Alert, Button, Flex } from "antd";
import { useState } from "react";
import type { JSX } from "react";
import type { ChatSession } from "#src/features/chat/chat-session.ts";
import { useHasPending } from "#src/features/chat/use-chat-session.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import { routeHref } from "#src/shared/routing/routes.ts";

/**
 * Shown where a new message would start while an earlier one is not settled: the session sends
 * nothing new until it is. Checking again tries the same payment, never a second one.
 */
export function PendingNotice({ session }: { readonly session: ChatSession }): JSX.Element | null {
  const { t } = useI18n();
  const hasPending = useHasPending(session);
  const [isChecking, setIsChecking] = useState(false);
  if (!hasPending) return null;
  const check = (): void => {
    setIsChecking(true);
    void session.checkAgain().finally(() => {
      setIsChecking(false);
    });
  };
  return (
    <Alert
      type="warning"
      showIcon
      data-pending=""
      title={t("pending.title")}
      description={t("pending.body")}
      action={
        <Flex vertical gap={8}>
          <Button size="small" loading={isChecking} onClick={check}>
            {t("chat.checkAgain")}
          </Button>
          <Button size="small" type="link" href={routeHref("chat")}>
            {t("pending.openChat")}
          </Button>
        </Flex>
      }
    />
  );
}
