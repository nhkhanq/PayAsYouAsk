import { Sender } from "@ant-design/x";
import { formatCkb } from "@payasyouask/core";
import { Button, Flex, Typography } from "antd";
import { type JSX, useState } from "react";
import { BUILD_REQUEST_MAX_LENGTH } from "#src/features/app-builder/build-prompts.ts";
import {
  type BuilderView,
  defaultAppModel,
  type PageBuilder,
  planQuoteOf,
} from "#src/features/app-builder/page-builder.ts";
import type { ChatSession } from "#src/features/chat/chat-session.ts";
import type { QuoteView } from "#src/shared/api/quote-view.ts";
import { baseModelOf } from "#src/shared/api/service-client.ts";
import { useHasPending } from "#src/features/chat/use-chat-session.ts";
import { classNames } from "#src/shared/lib/class-names.ts";
import { Icon } from "#src/shared/ui/icon.tsx";
import { LogoMark } from "#src/shared/ui/logo.tsx";
import { ConfirmDelete } from "#src/shared/ui/confirm-delete.tsx";
import { PageHeader } from "#src/shared/ui/page-header.tsx";
import { MenuSelect } from "#src/shared/ui/menu-select.tsx";
import { PendingNotice } from "#src/features/chat/ui/pending-notice.tsx";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import styles from "#src/features/app-builder/ui/build-screen.module.css";
import { inWorkspace, useWorkspaces } from "#src/features/workspaces/page-workspaces.ts";
import { takeHandoff } from "#src/features/workspaces/handoff.ts";
import { totalOf } from "#src/features/app-builder/ui/run-panel.tsx";

const IDEAS = [
  { key: "snake", label: "build.idea.snake", prompt: "build.idea.snakePrompt" },
  { key: "pomodoro", label: "build.idea.pomodoro", prompt: "build.idea.pomodoroPrompt" },
  { key: "expenses", label: "build.idea.expenses", prompt: "build.idea.expensesPrompt" },
  { key: "quiz", label: "build.idea.quiz", prompt: "build.idea.quizPrompt" },
  { key: "landing", label: "build.idea.landing", prompt: "build.idea.landingPrompt" },
  { key: "drawing", label: "build.idea.drawing", prompt: "build.idea.drawingPrompt" },
] as const satisfies readonly {
  readonly key: string;
  readonly label: MessageKey;
  readonly prompt: MessageKey;
}[];

export type BuilderProps = {
  readonly builder: PageBuilder;
  readonly isReady: boolean;
  readonly quote: QuoteView;
  readonly session: ChatSession | undefined;
};

export function StartView(props: BuilderProps & { readonly view: BuilderView }): JSX.Element {
  const { t, locale } = useI18n();
  const { builder, isReady, quote, view, session } = props;
  const hasPending = useHasPending(session);
  const [toRemove, setToRemove] = useState<{ readonly id: string; readonly title: string }>();
  const [request, setRequest] = useState(
    () => takeHandoff("build")?.text.slice(0, BUILD_REQUEST_MAX_LENGTH) ?? "",
  );
  const workspaces = useWorkspaces();
  const recent = inWorkspace(view.recent, workspaces.opened, workspaces.list);
  const appQuotes = quote.kind === "ready" ? (quote.appQuotes ?? []) : [];
  const appModel = defaultAppModel(quote, view.appModel);
  const appQuote = appQuotes.find((listed) => listed.model === appModel);
  const planQuote = planQuoteOf(quote, appModel);
  const planCeiling = planQuote === undefined ? undefined : totalOf(planQuote);
  const isOffered = appQuote !== undefined;
  const canStart = isReady && isOffered && !hasPending && request.trim() !== "";

  const start = (): void => {
    if (!canStart) return;
    if (builder.start({ request: request.trim() })) setRequest("");
  };

  const note = !isReady
    ? t("build.waitingForWallet")
    : quote.kind === "ready" && !isOffered
      ? t("build.notOffered")
      : planCeiling === undefined
        ? undefined
        : t("build.planNote", { price: formatCkb(planCeiling) });

  return (
    <section className={classNames(styles.screen, styles.start)}>
      <div className={styles.hero}>
        <LogoMark size={56} mood="idle" />
        <PageHeader title={t("build.heroTitle")} lead={t("build.lead")} />
      </div>
      {session === undefined ? null : <PendingNotice session={session} />}
      <Sender
        className={classNames(styles.sender)}
        value={request}
        placeholder={t("build.placeholder")}
        autoSize={{ minRows: 3, maxRows: 8 }}
        onChange={(value) => {
          setRequest(value.slice(0, BUILD_REQUEST_MAX_LENGTH));
        }}
        onSubmit={start}
        suffix={(_, { components }) => (
          <components.SendButton aria-label={t("build.start")} disabled={!canStart} />
        )}
      />
      <Flex gap={12} wrap align="center" className={styles.options}>
        {appQuotes.length === 0 ? null : (
          <MenuSelect
            className={classNames(styles.model)}
            aria-label={t("build.model")}
            value={appModel ?? null}
            onChange={(model: string) => {
              builder.selectModel(model);
            }}
            options={appQuotes.map((listed) => ({
              value: listed.model,
              label: t("build.modelOption", {
                model: baseModelOf(listed.model),
                price: formatCkb(totalOf(listed)),
              }),
            }))}
          />
        )}
        {note === undefined ? null : (
          <Typography.Text type="secondary" data-build-note="">
            {note}
          </Typography.Text>
        )}
      </Flex>
      <div className={styles.block}>
        <Typography.Title level={2} className={classNames(styles.blockTitle)}>
          {t("build.suggestions")}
        </Typography.Title>
        <Flex gap={8} wrap>
          {IDEAS.map((idea) => (
            <Button
              key={idea.key}
              shape="round"
              onClick={() => {
                setRequest(t(idea.prompt));
              }}
            >
              {t(idea.label)}
            </Button>
          ))}
        </Flex>
      </div>
      {recent.length === 0 ? null : (
        <div className={styles.block}>
          <Typography.Title level={2} className={classNames(styles.blockTitle)}>
            {t("build.recent")}
          </Typography.Title>
          <ul className={styles.recent}>
            {recent.map((summary) => (
              <li key={summary.id} className={styles.recentItem}>
                <button
                  type="button"
                  className={styles.recentOpen}
                  aria-label={t("build.open", { title: summary.title })}
                  onClick={() => {
                    void builder.open(summary.id);
                  }}
                >
                  <span className={styles.recentTitle}>{summary.title}</span>
                  <span className={styles.recentMeta}>
                    {t("build.recentMeta", {
                      count: String(summary.fileCount),
                      date: new Date(summary.updatedAtMs).toLocaleDateString(locale),
                    })}
                  </span>
                </button>
                <Button
                  type="text"
                  aria-label={t("build.delete", { title: summary.title })}
                  icon={<Icon name="trash" size={16} />}
                  onClick={() => {
                    setToRemove({ id: summary.id, title: summary.title });
                  }}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      <ConfirmDelete
        title={toRemove?.title}
        body={t("confirmDelete.appBody")}
        onConfirm={() => {
          if (toRemove !== undefined) void builder.remove(toRemove.id);
          setToRemove(undefined);
        }}
        onCancel={() => {
          setToRemove(undefined);
        }}
      />
    </section>
  );
}
