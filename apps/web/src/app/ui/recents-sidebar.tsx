import { Button } from "antd";
import { useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import { getPageDocumentStore, type SavedDocument } from "#src/features/agent/agent-documents.ts";
import { getPageAgent } from "#src/features/agent/page-agent.ts";
import type { ProjectSummary } from "#src/features/build/builder-store.ts";
import { getPageBuilder, usePageBuilderView } from "#src/features/build/page-builder.ts";
import { getPageImageGallery, type SavedImage } from "#src/features/images/image-gallery.ts";
import { imageAnchor } from "#src/features/images/ui/images-screen.tsx";
import { classNames } from "#src/shared/lib/class-names.ts";
import styles from "#src/app/ui/chat-sidebar.module.css";
import { ChatSidebar } from "#src/app/ui/chat-sidebar.tsx";
import { ConfirmDelete } from "#src/shared/ui/confirm-delete.tsx";
import { Icon } from "#src/shared/ui/icon.tsx";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import { routeHref, type RouteId } from "#src/shared/routing/routes.ts";
import { inWorkspace, useWorkspaces } from "#src/features/workspaces/page-workspaces.ts";

type ListedItem = { readonly id: string; readonly title: string };

const goTo = (route: RouteId): void => {
  if (window.location.hash !== routeHref(route)) window.location.hash = routeHref(route);
};

/** A New button, a heading and the items, each opened by a click and deleted after asking. */
function RecentList(props: {
  readonly newLabel: string;
  readonly onNew: () => void;
  readonly heading: string;
  readonly empty: string;
  readonly items: readonly ListedItem[];
  readonly activeId: string | undefined;
  readonly onOpen: (id: string) => void;
  readonly onRemove: (id: string) => void;
  readonly removeLabel: (title: string) => string;
  readonly removeBody: string;
  readonly itemKey: string;
}): JSX.Element {
  const [toRemove, setToRemove] = useState<ListedItem>();
  const headingId = `sidebar-recents-${props.itemKey}`;
  return (
    <div className={styles.root} data-recents={props.itemKey}>
      <Button
        block
        size="large"
        className={classNames(styles.newChat)}
        data-action={`sidebar-new-${props.itemKey}`}
        icon={<Icon name="plus" size={18} />}
        onClick={props.onNew}
      >
        {props.newLabel}
      </Button>
      <h2 className={styles.heading} id={headingId}>
        {props.heading}
      </h2>
      {props.items.length === 0 ? (
        <p className={styles.empty}>{props.empty}</p>
      ) : (
        <ul className={styles.list} aria-labelledby={headingId}>
          {props.items.map((item) => (
            <li key={item.id} className={styles.recentRow}>
              <span className={styles.item}>
                <button
                  type="button"
                  className={styles.open}
                  aria-current={item.id === props.activeId ? "true" : undefined}
                  onClick={() => {
                    props.onOpen(item.id);
                  }}
                >
                  {item.title}
                </button>
                <button
                  type="button"
                  className={styles.remove}
                  aria-label={props.removeLabel(item.title)}
                  onClick={() => {
                    setToRemove(item);
                  }}
                >
                  <Icon name="trash" size={14} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDelete
        title={toRemove?.title}
        body={props.removeBody}
        onConfirm={() => {
          if (toRemove !== undefined) props.onRemove(toRemove.id);
          setToRemove(undefined);
        }}
        onCancel={() => {
          setToRemove(undefined);
        }}
      />
    </div>
  );
}

function DocumentRecents({ onPick }: { readonly onPick?: (() => void) | undefined }): JSX.Element {
  const { t } = useI18n();
  const documents = getPageDocumentStore();
  const workspaces = useWorkspaces();
  const listed = inWorkspace(
    useSyncExternalStore(documents.subscribe, documents.list, documents.list),
    workspaces.opened,
    workspaces.list,
  );
  const opened = useSyncExternalStore(documents.subscribe, documents.opened, documents.opened);
  return (
    <RecentList
      itemKey="document"
      newLabel={t("agent.newDocument")}
      onNew={() => {
        documents.close();
        getPageAgent().reset();
        goTo("agent");
        onPick?.();
      }}
      heading={t("agent.documents")}
      empty={t("agent.documentsEmpty")}
      items={listed.map((document: SavedDocument) => ({ id: document.id, title: document.title }))}
      activeId={opened?.id}
      onOpen={(id) => {
        documents.open(id);
        goTo("agent");
        onPick?.();
      }}
      onRemove={(id) => {
        documents.remove(id);
      }}
      removeLabel={(title) => t("agent.deleteDocument", { title })}
      removeBody={t("confirmDelete.documentBody")}
    />
  );
}

function AppRecents({ onPick }: { readonly onPick?: (() => void) | undefined }): JSX.Element {
  const { t } = useI18n();
  const builder = getPageBuilder();
  const view = usePageBuilderView(builder);
  const workspaces = useWorkspaces();
  const recent = inWorkspace(view.recent, workspaces.opened, workspaces.list);
  return (
    <RecentList
      itemKey="app"
      newLabel={t("build.newApp")}
      onNew={() => {
        builder.close();
        goTo("build");
        onPick?.();
      }}
      heading={t("build.recent")}
      empty={t("build.recentEmpty")}
      items={recent.map((app: ProjectSummary) => ({ id: app.id, title: app.title }))}
      activeId={view.project?.id}
      onOpen={(id) => {
        void builder.open(id);
        goTo("build");
        onPick?.();
      }}
      onRemove={(id) => {
        void builder.remove(id);
      }}
      removeLabel={(title) => t("build.delete", { title })}
      removeBody={t("confirmDelete.appBody")}
    />
  );
}

function ImageRecents({ onPick }: { readonly onPick?: (() => void) | undefined }): JSX.Element {
  const { t } = useI18n();
  const gallery = getPageImageGallery();
  const workspaces = useWorkspaces();
  const kept = inWorkspace(
    useSyncExternalStore(gallery.subscribe, gallery.list, gallery.list),
    workspaces.opened,
    workspaces.list,
  );
  const [shownId, setShownId] = useState<string>();
  return (
    <RecentList
      itemKey="image"
      newLabel={t("images.newImage")}
      onNew={() => {
        goTo("images");
        onPick?.();
        setTimeout(() => {
          document.querySelector<HTMLTextAreaElement>("#main textarea")?.focus();
        }, 0);
      }}
      heading={t("images.kept")}
      empty={t("images.keptEmpty")}
      items={kept.map((image: SavedImage) => ({ id: image.id, title: image.prompt }))}
      activeId={shownId}
      onOpen={(id) => {
        setShownId(id);
        goTo("images");
        onPick?.();
        setTimeout(() => {
          document
            .getElementById(imageAnchor(id))
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 50);
      }}
      onRemove={(id) => {
        void gallery.remove(id);
      }}
      removeLabel={(title) => t("images.deleteKept", { title })}
      removeBody={t("confirmDelete.imageBody")}
    />
  );
}

export function RecentsSidebar(props: {
  readonly route: RouteId;
  readonly onPick?: (() => void) | undefined;
}): JSX.Element {
  const pick = props.onPick === undefined ? {} : { onPick: props.onPick };
  if (props.route === "agent") return <DocumentRecents {...pick} />;
  if (props.route === "images") return <ImageRecents {...pick} />;
  if (props.route === "build") return <AppRecents {...pick} />;
  return <ChatSidebar {...pick} />;
}
