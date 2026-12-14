// One app builder per page, kept outside React so leaving the screen never stops a step being
// paid. Each step goes through the page's chat session: the same quote check, spending limits,
// saved record and recovery as a message typed by hand, paid by the user's own node.
import { useSyncExternalStore } from "react";
import { askSession, type WhenWalletReady } from "#src/agent/page-agent.ts";
import {
  buildApp,
  changeApp,
  type BuildInput,
  type BuildKind,
  type BuildPorts,
  type BuildState,
  type ChangeInput,
} from "#src/builder/build-agent.ts";
import {
  createIndexedDbBuilderStore,
  createMemoryBuilderStore,
  withVersion,
  type BuilderStore,
  type ProjectSummary,
  type SavedProject,
} from "#src/builder/builder-store.ts";
import { bundleProject } from "#src/builder/bundle.ts";
import { checkInPagePreview } from "#src/builder/preview-host.ts";
import type { ProjectFiles } from "#src/builder/project.ts";
import { shareApp, type ShareResult } from "#src/builder/share-client.ts";
import type { ChatSession, QuoteView } from "#src/chat/chat-session.ts";
import { AUTO_MODEL, baseModelOf, type ChatQuote } from "#src/chat/service-client.ts";
import { getPageChatSession } from "#src/chat/use-chat-session.ts";
import { getNodeRuntime } from "#src/node/node-runtime.ts";
import { whenNodeReady } from "#src/node/when-ready.ts";

export type BuilderView = {
  /** The app on screen, if one is open. */
  readonly project?: SavedProject;
  readonly recent: readonly ProjectSummary[];
  /** The app model the user picked for code steps. */
  readonly appModel?: string;
  readonly isStopping: boolean;
};

export type PageBuilder = {
  readonly getView: () => BuilderView;
  readonly subscribe: (listener: () => void) => () => void;
  readonly selectModel: (model: string) => void;
  /** Refused (false) while a run or another paid message is under way. */
  readonly start: (input: BuildInput) => boolean;
  readonly change: (input: ChangeInput) => boolean;
  /** The step being paid finishes; no later step starts. */
  readonly stop: () => void;
  readonly open: (id: string) => Promise<void>;
  readonly close: () => void;
  readonly remove: (id: string) => Promise<void>;
  /** Makes an earlier version the current files again, kept as a version of its own. */
  readonly restore: (versionIndex: number) => void;
  readonly share: () => Promise<ShareResult>;
};

export type PageBuilderDeps = {
  readonly session: ChatSession;
  readonly store: BuilderStore;
  readonly check: (files: ProjectFiles) => Promise<readonly string[]>;
  readonly share: (html: string) => Promise<ShareResult>;
  readonly nowMs: () => number;
  readonly newId: () => string;
  readonly logger?: (line: string) => void;
  /** Waits for the wallet before a payment that never left it is sent again. */
  readonly whenReady?: WhenWalletReady;
};

// Cheapest first among what writes code well; the user can pick any app model offered.
const PREFERRED_APP_MODELS = [
  "gemini-3.5-flash-lite:app",
  "claude-haiku-5.5:app",
  "gemini-3.8-flash:app",
  "deepseek-v4-pro:app",
  "test-model:app",
];

const totalOf = (quote: ChatQuote): bigint => quote.priceShannons + quote.feeShannons;

/** The app model a new run uses: the one picked if still sold, else a good cheap one. */
export function defaultAppModel(quote: QuoteView, picked: string | undefined): string | undefined {
  if (quote.kind !== "ready") return picked;
  const offered = quote.appQuotes ?? [];
  if (picked !== undefined && offered.some((listed) => listed.model === picked)) return picked;
  const preferred = PREFERRED_APP_MODELS.find((name) =>
    offered.some((listed) => listed.model === name),
  );
  return preferred ?? offered[0]?.model;
}

/**
 * A plan is a short message, sent to the chat model behind the app model picked, so one provider
 * answers the whole run; else Auto when sold, else the cheapest model listed.
 */
export function planQuoteOf(quote: QuoteView, appModel: string | undefined): ChatQuote | undefined {
  if (quote.kind !== "ready") return undefined;
  const base = appModel === undefined ? undefined : baseModelOf(appModel);
  const same = quote.quotes.find((listed) => listed.model === base);
  if (same !== undefined) return same;
  const auto = quote.quotes.find((listed) => listed.model === AUTO_MODEL);
  if (auto !== undefined) return auto;
  return [...quote.quotes].sort((a, b) => (totalOf(a) < totalOf(b) ? -1 : 1))[0];
}

export function sessionBuildPorts(
  session: ChatSession,
  appModel: () => string | undefined,
  check: (files: ProjectFiles) => Promise<readonly string[]>,
  whenReady?: WhenWalletReady,
): BuildPorts {
  const quoteFor = (kind: BuildKind): ChatQuote | undefined => {
    const { quote } = session.getState();
    if (kind === "plan") return planQuoteOf(quote, appModel());
    if (quote.kind !== "ready") return undefined;
    const model = appModel();
    return quote.appQuotes?.find((listed) => listed.model === model);
  };
  return {
    ceilingShannons: (kind) => {
      const quote = quoteFor(kind);
      return quote === undefined ? undefined : totalOf(quote);
    },
    ask: (prompt, kind) => {
      const quote = quoteFor(kind);
      const send = async (): Promise<void> => {
        if (quote === undefined) return;
        if (kind === "plan") {
          session.selectModel(quote.model);
          await session.send(prompt);
        } else {
          await session.send(prompt, { appModel: quote.model });
        }
      };
      return askSession(session, send, whenReady);
    },
    check,
  };
}

const titleOf = (request: string): string => {
  const line = request.trim().split("\n")[0] ?? "";
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
};

const withoutProject = ({ recent, appModel, isStopping }: BuilderView): BuilderView => ({
  recent,
  isStopping,
  ...(appModel === undefined ? {} : { appModel }),
});

export function createPageBuilder(deps: PageBuilderDeps): PageBuilder {
  const { session, store, nowMs } = deps;
  let view: BuilderView = { recent: [], isStopping: false };
  let isRunning = false;
  let isStopRequested = false;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of listeners) listener();
  };
  const setView = (next: BuilderView): void => {
    view = next;
    notify();
  };

  let saving: Promise<void> = Promise.resolve();
  // Saved in order, the newest last: a slow write never overwrites a newer one.
  const persist = (project: SavedProject): void => {
    saving = saving
      .then(() => store.save(project))
      .then(() => store.list())
      .then((recent) => {
        setView({ ...view, recent });
      })
      .catch((error: unknown) => {
        deps.logger?.(`builder project not saved ${error instanceof Error ? error.name : "?"}`);
      });
  };

  const refreshRecent = (): void => {
    void store
      .list()
      .then((recent) => {
        setView({ ...view, recent });
      })
      .catch(() => undefined);
  };
  refreshRecent();

  // Each new set of files becomes a version, named after the step that wrote it.
  const onState = (id: string) => (state: BuildState) => {
    const current = view.project;
    if (current?.id !== id) return;
    const step = [...state.steps].reverse().find((listed) => (listed.changed ?? []).length > 0);
    const made = { kind: step?.kind ?? ("write" as const), label: step?.title ?? "" };
    const project = withVersion(
      { ...current, state, updatedAtMs: nowMs() },
      made,
      state.files,
      nowMs(),
    );
    setView({ ...view, project });
    if (state.phase === "finished" || state.isChecking === true) persist(project);
  };

  const pickedModel = (): string | undefined => {
    const appModel = defaultAppModel(session.getState().quote, view.appModel);
    if (appModel !== view.appModel)
      setView({ ...view, ...(appModel === undefined ? {} : { appModel }) });
    return appModel;
  };

  // The chat screen keeps the model the user had picked.
  const run = (work: (ports: BuildPorts) => Promise<BuildState>): void => {
    const { quote } = session.getState();
    const shownModel = quote.kind === "ready" ? quote.model : undefined;
    isRunning = true;
    isStopRequested = false;
    setView({ ...view, isStopping: false });
    const ports = sessionBuildPorts(session, pickedModel, deps.check, deps.whenReady);
    void work(ports)
      .catch((error: unknown) => {
        deps.logger?.(`builder run stopped ${error instanceof Error ? error.name : "?"}`);
      })
      .finally(() => {
        isRunning = false;
        if (shownModel !== undefined) session.selectModel(shownModel);
        setView({ ...view, isStopping: false });
      });
  };

  const canRun = (): boolean => {
    if (isRunning || session.getState().hasPending) return false;
    // A run gets a chat of its own: the one on screen stays saved, apart from these steps.
    return session.getState().messages.length === 0 || session.newChat();
  };

  return {
    getView: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    selectModel(model) {
      setView({ ...view, appModel: model });
    },
    start(input) {
      if (!canRun()) return false;
      const id = deps.newId();
      const project: SavedProject = {
        id,
        title: titleOf(input.request),
        updatedAtMs: nowMs(),
        versions: [],
        state: {
          phase: "running",
          request: input.request,
          files: {},
          packages: [],
          steps: [],
          spentShannons: 0n,
          budgetShannons: input.budgetShannons,
          stepCapShannons: input.stepCapShannons,
          problems: [],
        },
      };
      setView({ ...view, project });
      run((ports) => buildApp(input, ports, onState(id), () => isStopRequested));
      return true;
    },
    change(input) {
      const current = view.project;
      if (current === undefined || !canRun()) return false;
      run((ports) =>
        changeApp(current.state, input, ports, onState(current.id), () => isStopRequested),
      );
      return true;
    },
    stop() {
      if (!isRunning) return;
      isStopRequested = true;
      setView({ ...view, isStopping: true });
    },
    async open(id) {
      if (isRunning) return;
      const project = await store.load(id);
      if (project !== undefined) setView({ ...view, project });
    },
    close() {
      if (isRunning) return;
      setView(withoutProject(view));
    },
    async remove(id) {
      if (isRunning && view.project?.id === id) return;
      await store.remove(id);
      if (view.project?.id === id) {
        view = withoutProject(view);
      }
      setView({ ...view, recent: await store.list() });
    },
    restore(versionIndex) {
      const current = view.project;
      const version = current?.versions[versionIndex];
      if (isRunning || current === undefined || version === undefined) return;
      const state: BuildState = { ...current.state, files: version.files, problems: [] };
      const made = { kind: "restore" as const, label: String(versionIndex + 1) };
      const project = withVersion(
        { ...current, state, updatedAtMs: nowMs() },
        made,
        version.files,
        nowMs(),
      );
      setView({ ...view, project });
      persist(project);
    },
    async share() {
      const current = view.project;
      if (current === undefined) return { unavailable: true };
      const { html } = bundleProject(current.state.files, { isPreview: false });
      const result = await deps.share(html);
      if ("ok" in result && view.project?.id === current.id) {
        const project = { ...view.project, share: result.ok };
        setView({ ...view, project });
        persist(project);
      }
      return result;
    },
  };
}

let pageBuilder: PageBuilder | undefined;

export function getPageBuilder(): PageBuilder {
  pageBuilder ??= createPageBuilder({
    session: getPageChatSession(),
    store:
      typeof indexedDB === "undefined"
        ? createMemoryBuilderStore()
        : createIndexedDbBuilderStore(indexedDB),
    check: (files) => {
      const { html, problems } = bundleProject(files, { isPreview: true });
      return checkInPagePreview(html).then((errors) => [...problems, ...errors]);
    },
    share: (html) => shareApp((input, init) => fetch(input, init), window.location.origin, html),
    nowMs: Date.now,
    newId: () => crypto.randomUUID(),
    whenReady: () => whenNodeReady(getNodeRuntime()),
  });
  return pageBuilder;
}

export function usePageBuilderView(builder: PageBuilder): BuilderView {
  return useSyncExternalStore(builder.subscribe, builder.getView, builder.getView);
}
