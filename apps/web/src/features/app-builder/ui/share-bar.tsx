import { Alert, Button, Flex, Typography } from "antd";
import { type JSX, useState } from "react";
import type { SavedProject } from "#src/features/app-builder/builder-store.ts";
import type { PageBuilder } from "#src/features/app-builder/page-builder.ts";
import type { ShareResult } from "#src/features/app-builder/share-client.ts";
import { classNames } from "#src/shared/lib/class-names.ts";
import { Icon } from "#src/shared/ui/icon.tsx";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import styles from "#src/features/app-builder/ui/build-screen.module.css";

export function ShareBar(props: {
  readonly builder: PageBuilder;
  readonly project: SavedProject;
  readonly isDisabled: boolean;
}): JSX.Element {
  const { t, locale } = useI18n();
  const [isSharing, setIsSharing] = useState(false);
  const [failure, setFailure] = useState<ShareResult | undefined>(undefined);
  const { share } = props.project;

  const run = (): void => {
    setIsSharing(true);
    setFailure(undefined);
    void props.builder
      .share()
      .then((result) => {
        if (!("ok" in result)) setFailure(result);
      })
      .finally(() => {
        setIsSharing(false);
      });
  };

  return (
    <Flex vertical gap={8} className={styles.share}>
      <Flex gap={12} wrap align="center">
        <Button
          type="primary"
          icon={<Icon name="share" size={16} />}
          disabled={props.isDisabled || isSharing}
          onClick={run}
        >
          {t(isSharing ? "build.sharing" : "build.share")}
        </Button>
        {share === undefined ? null : (
          <Typography.Text copyable={{ text: share.url }} className={classNames(styles.link)}>
            <a href={share.url} target="_blank" rel="noopener noreferrer">
              {share.url}
            </a>
          </Typography.Text>
        )}
      </Flex>
      {share === undefined ? null : (
        <Typography.Text type="secondary" data-share-ready="">
          {t("build.shareReady", { date: new Date(share.expiresAtMs).toLocaleString(locale) })}{" "}
          {t("build.shareNote")}
        </Typography.Text>
      )}
      {failure === undefined ? null : (
        <Alert
          type="warning"
          showIcon
          data-share-failed=""
          title={
            "refuse" in failure
              ? t("build.shareFailed", { code: failure.refuse })
              : t("build.shareUnavailable")
          }
        />
      )}
    </Flex>
  );
}
