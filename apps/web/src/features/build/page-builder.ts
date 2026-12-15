// One app builder per page, kept outside React so leaving the screen never stops a step being
// paid. Each step goes through the page's chat session: the same quote check, spending limits,
// saved record and recovery as a message typed by hand, paid by the user's own node.
import { useSyncExternalStore } from "react";
import { askSession, type WhenWalletReady } from "#src/features/agent/page-agent.ts";
import {
  buildApp,
  changeApp,
  estimateBuild,
  filesLeft,
  resumeBuild,
  type BuildInput,
  type BuildKind,
  type BuildPorts,
  type BuildState,
  type ChangeInput,
} from "#src/features/build/build-agent.ts";
import {
  createIndexedDbBuilderStore,
  createMemoryBuilderStore,
  withVersion,
  type BuilderStore,
  type ProjectSummary,
  type SavedProject,
} from "#src/features/build/builder-store.ts";
import { bundleProject } from "#src/features/build/bundle.ts";
import { checkInPagePreview } from "#src/features/build/preview-host.ts";
import type { ProjectFiles } from "#src/features/build/project.ts";
import { shareApp, type ShareResult } from "#src/features/build/share-client.ts";
import type { ChatSession } from "#src/features/chat/chat-session.ts";
import type { QuoteView } from "#src/shared/api/quote-view.ts";
import { AUTO_MODEL, baseModelOf, type ChatQuote } from "#src/shared/api/service-client.ts";
import { getPageChatSession } from "#src/features/chat/use-chat-session.ts";
import { getNodeRuntime } from "#src/shared/node/node-runtime.ts";
import { whenNodeReady } from "#src/shared/node/when-ready.ts";
import { openWorkspaceTag } from "#src/features/workspaces/page-workspaces.ts";

export type BuilderView = {
  /** The app on screen, if one is open. */
  readonly project?: SavedProject;
  readonly recent: readonly ProjectSummary[];
  /** The app model the user picked for code steps. */
  readonly appModel?: string;
  readonly isStopping: boolean;
  /** While the run waits for the user: what saying yes allows it to spend. */
  readonly offeredShannons?: bigint;
};

export type PageBuilder = {
  readonly getView: () => BuilderView;
  readonly subscribe: (listener: () => void) => () => void;
  readonly selectModel: (model: string) => void;
  /**
   * Plans the app, then waits for the user to approve the estimate. Refused (false) while a run or
   * another paid message is under way.
   */
  readonly start: (input: { readonly request: string }) => boolean;
  /** One edit step, within the most an edit with its fixes may cost. */
  readonly change: (input: { readonly instruction: string }) => boolean;
  /** Answers what the run waits for: the estimate, or more for the next step. */
  readonly answer: (isApproved: boolean) => void;
  /** The step being paid finishes; no later step starts. */
  readonly stop: () => void;
  readonly open: (id: string) => Promise<void>;
  readonly close: () => void;
  readonly remove: (id: string) => Promise<void>;
  /** Makes an earlier version the current files again, kept as a version of its own. */
  readonly restore: (versionIndex: number) => void;
  /** Continues a stopped build with the files it has not written, within their estimate. */
  readonly resume: () => boolean;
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
  /** The workspace a new app is made in; undefined in Personal. */
  readonly workspaceTag?: () => string | undefined;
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
    // Only what a paid step wrote is a version: the scaffold alone is not one to go back to.
    const updated = { ...current, state, updatedAtMs: nowMs() };
    const project =
      step === undefined
        ? updated
        : withVersion(updated, { kind: step.kind, label: step.title }, state.files, nowMs());
    setView({ ...view, project });
    if (state.phase === "finished" || state.isChecking === true) persist(project);
  };

  const pickedModel = (): string | undefined => {
    const appModel = defaultAppModel(session.getState().quote, view.appModel);
    if (appModel !== view.appModel)
      setView({ ...view, ...(appModel === undefined ? {} : { appModel }) });
    return appModel;
  };

  // What the run waits for, answered by the user through answer().
  let waiting: ((approvedShannons: bigint | undefined) => void) | undefined;
  const waitFor = (offeredShannons: bigint): Promise<bigint | undefined> =>
    new Promise((resolve) => {
      waiting = resolve;
      setView({ ...view, offeredShannons });
    });
  const answerWaiting = (approvedShannons: bigint | undefined): void => {
    const resolve = waiting;
    waiting = undefined;
    const { offeredShannons: answered, ...rest } = view;
    if (answered !== undefined) setView(rest);
    resolve?.(approvedShannons);
  };

  const basePorts = (): BuildPorts =>
    sessionBuildPorts(session, pickedModel, deps.check, deps.whenReady);

  // The chat screen keeps the model the user had picked.
  const run = (work: (ports: BuildPorts) => Promise<BuildState>): void => {
    const { quote } = session.getState();
    const shownModel = quote.kind === "ready" ? quote.model : undefined;
    isRunning = true;
    isStopRequested = false;
    setView({ ...view, isStopping: false });
    const base = basePorts();
    const ports: BuildPorts = {
      ...base,
      approve: (estimate) => waitFor(estimate.maxShannons),
      // Enough for the step that did not fit and two more, for its continue or fix steps.
      askMore: (neededShannons) =>
        waitFor(neededShannons + 2n * (base.ceilingShannons("code") ?? 0n)),
    };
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
    start({ request }) {
      if (!canRun()) return false;
      // Only the plan is paid before the user approves the estimate.
      const planCeiling = basePorts().ceilingShannons("plan");
      if (planCeiling === undefined) return false;
      const input: BuildInput = { request, budgetShannons: planCeiling };
      const id = deps.newId();
      const workspaceId = deps.workspaceTag?.();
      const project: SavedProject = {
        id,
        ...(workspaceId === undefined ? {} : { workspaceId }),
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
          problems: [],
        },
      };
      setView({ ...view, project });
      run((ports) => buildApp(input, ports, onState(id), () => isStopRequested));
      return true;
    },
    change({ instruction }) {
      const current = view.project;
      if (current === undefined || !canRun()) return false;
      const codeCeiling = basePorts().ceilingShannons("code");
      if (codeCeiling === undefined) return false;
      const input: ChangeInput = {
        instruction,
        budgetShannons: estimateBuild(1, codeCeiling).maxShannons,
      };
      run((ports) =>
        changeApp(current.state, input, ports, onState(current.id), () => isStopRequested),
      );
      return true;
    },
    stop() {
      if (!isRunning) return;
      isStopRequested = true;
      setView({ ...view, isStopping: true });
      answerWaiting(undefined);
    },
    answer(isApproved) {
      answerWaiting(isApproved ? view.offeredShannons : undefined);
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
    resume() {
      const current = view.project;
      if (current?.state.phase !== "finished") return false;
      const left = filesLeft(current.state);
      const codeCeiling = basePorts().ceilingShannons("code");
      if (left.length === 0 || codeCeiling === undefined || !canRun()) return false;
      const budget = estimateBuild(left.length, codeCeiling).maxShannons;
      run((ports) =>
        resumeBuild(current.state, budget, ports, onState(current.id), () => isStopRequested),
      );
      return true;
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
let pageBuilderStore: BuilderStore | undefined;

export function getPageBuilderStore(): BuilderStore {
  pageBuilderStore ??=
    typeof indexedDB === "undefined"
      ? createMemoryBuilderStore()
      : createIndexedDbBuilderStore(indexedDB);
  return pageBuilderStore;
}

export function getPageBuilder(): PageBuilder {
  pageBuilder ??= createPageBuilder({
    session: getPageChatSession(),
    store: getPageBuilderStore(),
    check: (files) => {
      const { html, problems } = bundleProject(files, { isPreview: true });
      return checkInPagePreview(html).then((errors) => [...problems, ...errors]);
    },
    share: (html) => shareApp((input, init) => fetch(input, init), window.location.origin, html),
    nowMs: Date.now,
    newId: () => crypto.randomUUID(),
    whenReady: () => whenNodeReady(getNodeRuntime()),
    workspaceTag: openWorkspaceTag,
  });
  return pageBuilder;
}

export function usePageBuilderView(builder: PageBuilder): BuilderView {
  return useSyncExternalStore(builder.subscribe, builder.getView, builder.getView);
}
