import { Alert } from "antd";
import { type JSX, useEffect } from "react";
import {
  getPageBuilder,
  type PageBuilder,
  usePageBuilderView,
} from "#src/features/app-builder/page-builder.ts";
import type { ChatSession } from "#src/features/chat/chat-session.ts";
import type { QuoteView } from "#src/shared/api/quote-view.ts";
import { getPageChatSession, useChatSessionState } from "#src/features/chat/use-chat-session.ts";
import { PageHeader } from "#src/shared/ui/page-header.tsx";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import { useNodeStatus } from "#src/shared/node/use-node-status.ts";
import styles from "#src/features/app-builder/ui/build-screen.module.css";
import { hasHandoff } from "#src/features/workspaces/handoff.ts";
import { AppWorkspace } from "#src/features/app-builder/ui/app-workspace.tsx";
import { type BuilderProps, StartView } from "#src/features/app-builder/ui/start-view.tsx";

type BuildScreenProps = {
  readonly builder?: PageBuilder;
  readonly quote?: QuoteView;
  readonly session?: ChatSession;
};

export function BuildScreen(props: BuildScreenProps = {}): JSX.Element {
  const { t } = useI18n();
  const status = useNodeStatus();

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("build.title"), brand: BRAND_NAME });
  }, [t]);

  if ("unsupported" in status) {
    return (
      <section className={styles.screen}>
        <PageHeader title={t("build.heroTitle")} lead={t("build.lead")} />
        <Alert type="info" showIcon data-state="unsupported" title={t("build.needsWallet")} />
      </section>
    );
  }
  const isReady = "phase" in status && status.phase === "ready";
  const builder = props.builder ?? getPageBuilder();
  const session = props.session ?? (props.builder === undefined ? getPageChatSession() : undefined);
  return props.quote === undefined ? (
    <SessionQuote builder={builder} isReady={isReady} session={session} />
  ) : (
    <Builder builder={builder} isReady={isReady} quote={props.quote} session={session} />
  );
}

function SessionQuote(props: {
  readonly builder: PageBuilder;
  readonly isReady: boolean;
  readonly session: ChatSession | undefined;
}): JSX.Element {
  const { quote } = useChatSessionState(getPageChatSession());
  return <Builder {...props} quote={quote} />;
}

function Builder(props: BuilderProps): JSX.Element {
  const view = usePageBuilderView(props.builder);
  const isOpenIdle = view.project !== undefined && view.project.state.phase !== "running";
  useEffect(() => {
    if (isOpenIdle && hasHandoff("build")) props.builder.close();
  }, [isOpenIdle, props.builder]);
  return view.project === undefined ? (
    <StartView {...props} view={view} />
  ) : (
    <AppWorkspace builder={props.builder} view={view} project={view.project} quote={props.quote} />
  );
}
