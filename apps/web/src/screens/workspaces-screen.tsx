import { App as AntApp, Button, Tag } from "antd";
import { useEffect, useState } from "react";
import type { JSX } from "react";
import { classNames } from "#src/class-names.ts";
import { ConfirmDelete } from "#src/components/confirm-delete.tsx";
import { Icon } from "#src/components/icon.tsx";
import { PageHeader } from "#src/components/page-header.tsx";
import { WorkspaceMark } from "#src/components/workspace-switcher.tsx";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import { routeHref, type RouteId } from "#src/routes.ts";
import styles from "#src/screens/workspaces-screen.module.css";
import { getPageWorkspaces, useWorkspaces } from "#src/workspace/page-workspaces.ts";
import { pageSwitchPorts, switchWorkspace } from "#src/workspace/switch-workspace.ts";
import { isPersonal, type Workspace } from "#src/workspace/workspace.ts";

function go(route: RouteId): void {
  window.location.hash = routeHref(route);
}

export function WorkspacesScreen(): JSX.Element {
  const { t } = useI18n();
  const { message } = AntApp.useApp();
  const { list, opened } = useWorkspaces();
  const own = list.filter((workspace) => !isPersonal(workspace));
  const [removing, setRemoving] = useState<Workspace>();

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("workspaces.title"), brand: BRAND_NAME });
  }, [t]);

  const enter = (id: string, route: RouteId): void => {
    if (id !== opened.id && !switchWorkspace(pageSwitchPorts(), id)) {
      void message.warning(t("workspace.busy"));
      return;
    }
    go(route);
  };

  return (
    <section className={styles.screen}>
      <PageHeader title={t("workspaces.title")} lead={t("workspaces.lead")} />
      <ul className={styles.grid}>
        {own.map((workspace) => (
          <li key={workspace.id} className={styles.cell}>
            <button
              type="button"
              className={styles.card}
              data-workspace={workspace.id}
              onClick={() => {
                enter(workspace.id, "chat");
              }}
            >
              <span className={styles.name}>
                <WorkspaceMark workspace={workspace} />
                <span className={styles.nameText}>{workspace.name}</span>
              </span>
              {workspace.domain.trim() === "" ? null : (
                <span className={styles.domain}>{workspace.domain}</span>
              )}
              {workspace.agents.length === 0 ? null : (
                <span className={styles.agents}>
                  {workspace.agents.map((agent) => agent.name).join(" · ")}
                </span>
              )}
              {workspace.id === opened.id ? (
                <Tag className={classNames(styles.openTag)}>{t("workspaces.openNow")}</Tag>
              ) : null}
            </button>
            <Button
              type="text"
              shape="circle"
              className={classNames(styles.edit)}
              aria-label={t("workspace.edit", { name: workspace.name })}
              icon={<Icon name="sliders" size={16} />}
              onClick={() => {
                enter(workspace.id, "workspace");
              }}
            />
            <Button
              type="text"
              shape="circle"
              className={classNames(styles.remove)}
              aria-label={t("workspaces.delete", { name: workspace.name })}
              data-action="workspace-delete"
              icon={<Icon name="trash" size={16} />}
              onClick={() => {
                setRemoving(workspace);
              }}
            />
          </li>
        ))}
        <li className={styles.cell}>
          <a
            className={classNames(styles.card, styles.new)}
            href={`${routeHref("workspace")}?new`}
            data-action="workspace-new"
          >
            <span className={styles.name}>{t("workspace.new")}</span>
            <span className={styles.domain}>{t("workspaces.newText")}</span>
          </a>
        </li>
      </ul>
      <ConfirmDelete
        title={removing?.name}
        body={t("workspace.deleteBody")}
        onConfirm={() => {
          const id = removing?.id;
          setRemoving(undefined);
          if (id === undefined) return;
          const ports = pageSwitchPorts();
          if (id === opened.id) {
            if (ports.isBusy()) {
              void message.warning(t("workspace.busy"));
              return;
            }
            ports.closeOpenItems();
          }
          void getPageWorkspaces().remove(id);
        }}
        onCancel={() => {
          setRemoving(undefined);
        }}
      />
    </section>
  );
}
