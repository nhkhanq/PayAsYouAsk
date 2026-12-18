import { Button, Flex, Segmented } from "antd";
import { type JSX, useState } from "react";
import type { BuildVersion, SavedProject } from "#src/features/app-builder/builder-store.ts";
import { bundleProject } from "#src/features/app-builder/bundle.ts";
import {
  type BuilderView,
  defaultAppModel,
  type PageBuilder,
} from "#src/features/app-builder/page-builder.ts";
import type { ProjectFiles } from "#src/features/app-builder/project.ts";
import type { QuoteView } from "#src/shared/api/quote-view.ts";
import { classNames } from "#src/shared/lib/class-names.ts";
import { Icon } from "#src/shared/ui/icon.tsx";
import { PageHeader } from "#src/shared/ui/page-header.tsx";
import { MenuSelect } from "#src/shared/ui/menu-select.tsx";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import styles from "#src/features/app-builder/ui/build-screen.module.css";
import { CodePanel } from "#src/features/app-builder/ui/code-panel.tsx";
import { PreviewPanel } from "#src/features/app-builder/ui/preview-panel.tsx";
import { runningStepTitle, RunPanel, totalOf } from "#src/features/app-builder/ui/run-panel.tsx";
import { ShareBar } from "#src/features/app-builder/ui/share-bar.tsx";

export const PROBLEMS_PANEL = "problems";
export const LIVE_ERRORS_MAX = 5;
type PanelView = "preview" | "code";
const PANEL_VIEWS: readonly PanelView[] = ["preview", "code"];
const PANEL_KEYS: Readonly<Record<PanelView, MessageKey>> = {
  preview: "build.preview",
  code: "build.code",
};

const fileNameOf = (title: string): string => {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `${slug === "" ? "app" : slug}.html`;
};

function downloadHtml(title: string, files: ProjectFiles): void {
  const { html } = bundleProject(files, { isPreview: false });
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileNameOf(title);
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

export function AppWorkspace(props: {
  readonly builder: PageBuilder;
  readonly view: BuilderView;
  readonly project: SavedProject;
  readonly quote: QuoteView;
}): JSX.Element {
  const { t } = useI18n();
  const { builder, view, project, quote } = props;
  const appModel = defaultAppModel(quote, view.appModel);
  const appQuote =
    quote.kind === "ready"
      ? quote.appQuotes?.find((listed) => listed.model === appModel)
      : undefined;
  const codeCeiling = appQuote === undefined ? undefined : totalOf(appQuote);
  const { state } = project;
  const isRunning = state.phase === "running";
  const hasFiles = Object.keys(state.files).length > 0;
  const [panel, setPanel] = useState<PanelView>("preview");

  return (
    <section className={classNames(styles.screen, styles.workspace)}>
      <div className={styles.toolbar}>
        <Button
          type="text"
          icon={<Icon name="back" size={16} />}
          disabled={isRunning}
          onClick={builder.close}
        >
          {t("build.allApps")}
        </Button>
        <PageHeader title={project.title} />
        <Flex gap={8} wrap align="center">
          <VersionPicker builder={builder} project={project} isDisabled={isRunning} />
          <Button
            icon={<Icon name="withdraw" size={16} />}
            disabled={!hasFiles}
            onClick={() => {
              downloadHtml(project.title, state.files);
            }}
          >
            {t("build.download")}
          </Button>
        </Flex>
      </div>
      <ShareBar builder={builder} project={project} isDisabled={isRunning || !hasFiles} />
      <div className={styles.split}>
        <div className={styles.side}>
          <RunPanel builder={builder} view={view} state={state} codeCeiling={codeCeiling} />
        </div>
        <div className={styles.main}>
          <Segmented<PanelView>
            value={panel}
            onChange={setPanel}
            options={PANEL_VIEWS.map((value) => ({ value, label: t(PANEL_KEYS[value]) }))}
          />
          {panel === "preview" ? (
            <PreviewPanel
              files={state.files}
              isRunning={isRunning}
              runningStep={runningStepTitle(t, state)}
            />
          ) : (
            <CodePanel files={state.files} />
          )}
        </div>
      </div>
    </section>
  );
}

function versionLabel(t: ReturnType<typeof useI18n>["t"], version: BuildVersion): string {
  switch (version.kind) {
    case "plan":
      return t("build.versionKind.plan");
    case "write":
      return t("build.versionKind.write", { label: version.label });
    case "continue":
      return t("build.versionKind.continue", { label: version.label });
    case "fix":
      return t("build.versionKind.fix");
    case "edit":
      return t("build.versionKind.edit", { label: version.label });
    case "restore":
      return t("build.versionKind.restore", { label: version.label });
  }
}

function VersionPicker(props: {
  readonly builder: PageBuilder;
  readonly project: SavedProject;
  readonly isDisabled: boolean;
}): JSX.Element | null {
  const { t } = useI18n();
  const { versions } = props.project;
  if (versions.length < 2) return null;
  return (
    <MenuSelect
      className={classNames(styles.version)}
      aria-label={t("build.version")}
      value={versions.length - 1}
      disabled={props.isDisabled}
      onChange={(index: number) => {
        if (index !== versions.length - 1) props.builder.restore(index);
      }}
      options={versions.map((version, index) => ({
        value: index,
        label: t("build.versionOption", {
          number: String(index + 1),
          label: versionLabel(t, version),
        }),
      }))}
    />
  );
}
