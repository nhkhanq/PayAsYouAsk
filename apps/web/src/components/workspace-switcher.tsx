import { App as AntApp, Button } from "antd";
import type { JSX } from "react";
import { classNames } from "#src/class-names.ts";
import styles from "#src/components/workspace-switcher.module.css";
import { Icon } from "#src/components/icon.tsx";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import { routeHref } from "#src/routes.ts";
import { useWorkspaces } from "#src/workspace/page-workspaces.ts";
import { pageSwitchPorts, switchWorkspace } from "#src/workspace/switch-workspace.ts";
import { isPersonal, PERSONAL_ID, type Workspace } from "#src/workspace/workspace.ts";

export function WorkspaceMark({ workspace }: { readonly workspace: Workspace }): JSX.Element {
  return workspace.icon === "" ? (
    <Icon name="folder" size={16} />
  ) : (
    <span className={styles.emoji} aria-hidden="true">
      {workspace.icon}
    </span>
  );
}

export function useLeaveWorkspace(): () => boolean {
  const { t } = useI18n();
  const { message } = AntApp.useApp();
  return () => {
    if (switchWorkspace(pageSwitchPorts(), PERSONAL_ID)) return true;
    void message.warning(t("workspace.busy"));
    return false;
  };
}

export function OpenWorkspace({
  isCurrent,
  onPick,
}: {
  readonly isCurrent: boolean;
  readonly onPick?: () => void;
}): JSX.Element | null {
  const { t } = useI18n();
  const { opened } = useWorkspaces();
  const leave = useLeaveWorkspace();
  if (isPersonal(opened)) return null;
  return (
    <div className={styles.open} data-open-workspace={opened.id}>
      <a
        className={classNames(styles.openLink, isCurrent && styles.current)}
        href={routeHref("chat")}
        aria-current={isCurrent ? "true" : undefined}
        onClick={onPick}
      >
        <WorkspaceMark workspace={opened} />
        <span className={styles.name}>{opened.name}</span>
      </a>
      <Button
        type="text"
        shape="circle"
        size="small"
        className={classNames(styles.leave)}
        aria-label={t("workspace.leave", { name: opened.name })}
        title={t("workspace.leave", { name: opened.name })}
        data-action="workspace-leave"
        icon={<Icon name="close" size={14} />}
        onClick={() => {
          if (!leave()) return;
          window.location.hash = routeHref("chat");
          onPick?.();
        }}
      />
    </div>
  );
}
