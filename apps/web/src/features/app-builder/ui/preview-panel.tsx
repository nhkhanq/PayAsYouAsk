import { Alert, Button, Flex, Segmented, Typography } from "antd";
import { type JSX, useEffect, useMemo, useRef, useState } from "react";
import { SCAFFOLD_PATHS } from "#src/features/app-builder/app-scaffold.ts";
import { bundleProject } from "#src/features/app-builder/bundle.ts";
import {
  attachPreview,
  PREVIEW_PAGE,
  PREVIEW_SANDBOX,
  type PreviewMessage,
} from "#src/features/app-builder/preview-host.ts";
import type { ProjectFiles } from "#src/features/app-builder/project.ts";
import { Icon } from "#src/shared/ui/icon.tsx";
import { LogoMark } from "#src/shared/ui/logo.tsx";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import styles from "#src/features/app-builder/ui/build-screen.module.css";
import { LIVE_ERRORS_MAX } from "#src/features/app-builder/ui/app-workspace.tsx";

type PreviewWidth = "phone" | "desktop";
const PREVIEW_WIDTHS: readonly PreviewWidth[] = ["phone", "desktop"];
const WIDTH_KEYS: Readonly<Record<PreviewWidth, MessageKey>> = {
  phone: "build.phone",
  desktop: "build.desktop",
};

// Then the preview is shown anyway: an app may never say it loaded.
const LOAD_WAIT_MS = 4000;

export function PreviewPanel(props: {
  readonly files: ProjectFiles;
  readonly isRunning: boolean;
  readonly runningStep: string | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const { files, isRunning, runningStep } = props;
  const [width, setWidth] = useState<PreviewWidth>("desktop");
  const [runCount, setRunCount] = useState(0);
  const [liveErrors, setLiveErrors] = useState<readonly string[]>([]);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const html = useMemo(() => bundleProject(files, { isPreview: true }).html, [files]);
  const hasFiles = Object.keys(files).some((path) => !SCAFFOLD_PATHS.includes(path));
  const frameKey = `${String(runCount)}-${String(html.length)}-${html.slice(-64)}`;
  const [loadedKey, setLoadedKey] = useState<string | undefined>(undefined);
  const isLoaded = loadedKey === frameKey;

  useEffect(() => {
    const frame = frameRef.current;
    if (frame === null || !hasFiles) return undefined;
    setLiveErrors([]);
    const timer = setTimeout(() => {
      setLoadedKey(frameKey);
    }, LOAD_WAIT_MS);
    const detach = attachPreview(window, frame, html, (message: PreviewMessage) => {
      if (message.kind === "loaded") setLoadedKey(frameKey);
      if (message.kind !== "error" || message.message === "") return;
      setLiveErrors((current) =>
        current.includes(message.message) || current.length >= LIVE_ERRORS_MAX
          ? current
          : [...current, message.message],
      );
    });
    return () => {
      clearTimeout(timer);
      detach();
    };
  }, [html, runCount, hasFiles, frameKey]);

  return (
    <Flex vertical gap={12} className={styles.previewPanel}>
      <Flex gap={8} wrap align="center" justify="space-between">
        <Segmented<PreviewWidth>
          value={width}
          onChange={setWidth}
          options={PREVIEW_WIDTHS.map((value) => ({
            value,
            label: t(WIDTH_KEYS[value]),
            icon: <Icon name={value === "phone" ? "phone" : "monitor"} size={16} />,
          }))}
        />
        <Button
          icon={<Icon name="refresh" size={16} />}
          disabled={!hasFiles}
          onClick={() => {
            setRunCount((count) => count + 1);
          }}
        >
          {t("build.reload")}
        </Button>
      </Flex>
      {liveErrors.length === 0 || isRunning ? null : (
        <Alert
          type="warning"
          showIcon
          data-live-errors=""
          title={t("build.livePreviewErrors")}
          description={
            <ul className={styles.problems}>
              {liveErrors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          }
        />
      )}
      <div className={styles.stage} data-width={width}>
        {runningStep === undefined && (!hasFiles || isLoaded) ? null : (
          <div className={styles.building} role="status" data-building="">
            <LogoMark size={48} mood="think" />
            <Typography.Text strong>{runningStep ?? t("build.starting")}</Typography.Text>
            <Typography.Text type="secondary">
              {t(runningStep === undefined ? "build.startingHint" : "build.buildingHint")}
            </Typography.Text>
            <div className={styles.buildingBar} aria-hidden="true" />
          </div>
        )}
        {hasFiles ? (
          <iframe
            // A new frame for each new page: the preview page writes one app per load.
            key={frameKey}
            ref={frameRef}
            className={styles.frame}
            data-loaded={isLoaded ? "" : undefined}
            src={PREVIEW_PAGE}
            sandbox={PREVIEW_SANDBOX}
            title={t("build.previewTitle")}
          />
        ) : (
          <Flex vertical align="center" justify="center" gap={12} className={styles.empty}>
            <LogoMark size={40} mood={isRunning ? "think" : "idle"} />
            <Typography.Text type="secondary">
              {t(isRunning ? "build.writing" : "build.noFiles")}
            </Typography.Text>
          </Flex>
        )}
      </div>
    </Flex>
  );
}
