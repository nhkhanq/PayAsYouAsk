import { App as AntApp, Button, Dropdown } from "antd";
import type { MenuProps } from "antd";
import type { JSX } from "react";
import { classNames } from "#src/class-names.ts";
import styles from "#src/components/workspace-switcher.module.css";
import { Icon } from "#src/components/icon.tsx";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import { routeHref } from "#src/routes.ts";
import { useWorkspaces } from "#src/workspace/page-workspaces.ts";
import { pageSwitchPorts, switchWorkspace } from "#src/workspace/switch-workspace.ts";
import { isPersonal, type Workspace } from "#src/workspace/workspace.ts";

const NEW_KEY = "workspace:new";
const EDIT_KEY = "workspace:edit";

export function WorkspaceMark({ workspace }: { readonly workspace: Workspace }): JSX.Element {
  return workspace.icon === "" ? (
    <Icon name="folder" size={16} />
  ) : (
    <span className={styles.emoji} aria-hidden="true">
      {workspace.icon}
    </span>
  );
}

export function useWorkspaceName(): (workspace: Workspace) => string {
  const { t } = useI18n();
  return (workspace) => (isPersonal(workspace) ? t("workspace.personal") : workspace.name);
}

export function WorkspaceSwitcher({ onPick }: { readonly onPick?: () => void }): JSX.Element {
  const { t } = useI18n();
  const { message } = AntApp.useApp();
  const { list, opened } = useWorkspaces();
  const nameOf = useWorkspaceName();
  const go = (hash: string): void => {
    window.location.hash = hash;
    onPick?.();
  };
  const items: MenuProps["items"] = [
    ...list.map((workspace) => ({
      key: workspace.id,
      label: (
        <span className={styles.item}>
          <WorkspaceMark workspace={workspace} />
          {nameOf(workspace)}
        </span>
      ),
      ...(workspace.id === opened.id ? { className: classNames(styles.current) } : {}),
    })),
    { type: "divider" as const },
    { key: NEW_KEY, icon: <Icon name="plus" size={16} />, label: t("workspace.new") },
    ...(isPersonal(opened)
      ? []
      : [
          {
            key: EDIT_KEY,
            icon: <Icon name="sliders" size={16} />,
            label: t("workspace.edit", { name: opened.name }),
          },
        ]),
  ];
  return (
    <Dropdown
      trigger={["click"]}
      menu={{
        items,
        selectable: true,
        selectedKeys: [opened.id],
        onClick: ({ key }) => {
          if (key === NEW_KEY) {
            go(`${routeHref("workspace")}?new`);
            return;
          }
          if (key === EDIT_KEY) {
            go(routeHref("workspace"));
            return;
          }
          if (key === opened.id) return;
          if (!switchWorkspace(pageSwitchPorts(), key)) {
            void message.warning(t("workspace.busy"));
            return;
          }
          onPick?.();
        },
      }}
    >
      <Button
        block
        className={classNames(styles.trigger)}
        aria-label={t("workspace.switch", { name: nameOf(opened) })}
        data-action="workspace-switcher"
      >
        <WorkspaceMark workspace={opened} />
        <span className={styles.name}>{nameOf(opened)}</span>
        <Icon name="chevron" size={14} className={styles.chevron} />
      </Button>
    </Dropdown>
  );
}
