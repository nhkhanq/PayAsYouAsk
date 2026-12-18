import { Typography } from "antd";
import { type JSX, useState } from "react";
import { fileTree, type TreeNode } from "#src/features/app-builder/file-tree.ts";
import { orderedPaths, type ProjectFiles } from "#src/features/app-builder/project.ts";
import { classNames } from "#src/shared/lib/class-names.ts";
import { Icon } from "#src/shared/ui/icon.tsx";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import styles from "#src/features/app-builder/ui/build-screen.module.css";

export function CodePanel({ files }: { readonly files: ProjectFiles }): JSX.Element {
  const { t } = useI18n();
  const paths = orderedPaths(files);
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const tree = fileTree(paths);
  const shown = picked !== undefined && paths.includes(picked) ? picked : paths[0];
  if (shown === undefined) {
    return <Typography.Text type="secondary">{t("build.noFiles")}</Typography.Text>;
  }
  const toggle = (path: string): void => {
    setClosed((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };
  const renderNodes = (nodes: readonly TreeNode[], depth: number): JSX.Element => (
    <ul className={styles.tree} role={depth === 0 ? "tree" : "group"}>
      {nodes.map((node) => {
        const indent = {
          paddingInlineStart: `calc(${String(depth)} * var(--space-4) + var(--space-2))`,
        };
        if (node.kind === "file") {
          return (
            <li key={node.path} role="treeitem" aria-selected={node.path === shown}>
              <button
                type="button"
                className={styles.fileButton}
                style={indent}
                aria-current={node.path === shown ? "true" : undefined}
                title={node.path}
                onClick={() => {
                  setPicked(node.path);
                }}
              >
                <Icon name="file" size={14} />
                <span className={styles.treeName}>{node.name}</span>
              </button>
            </li>
          );
        }
        const isOpen = !closed.has(node.path);
        return (
          <li key={node.path} role="treeitem" aria-expanded={isOpen} aria-selected={false}>
            <button
              type="button"
              className={classNames(styles.fileButton, styles.folderButton)}
              style={indent}
              title={node.path}
              onClick={() => {
                toggle(node.path);
              }}
            >
              <span className={styles.chevron} data-open={isOpen ? "" : undefined}>
                <Icon name="chevron" size={12} />
              </span>
              <Icon name="folder" size={14} />
              <span className={styles.treeName}>{node.name}</span>
            </button>
            {isOpen ? renderNodes(node.children, depth + 1) : null}
          </li>
        );
      })}
    </ul>
  );
  return (
    <div className={styles.code}>
      <nav aria-label={t("build.files")} className={styles.fileList}>
        {renderNodes(tree, 0)}
      </nav>
      <div className={styles.sourcePane}>
        <p className={styles.breadcrumb} translate="no">
          {shown.split("/").join(" / ")}
        </p>
        <pre className={styles.source} tabIndex={0} aria-label={shown}>
          <code>{files[shown]}</code>
        </pre>
      </div>
    </div>
  );
}
