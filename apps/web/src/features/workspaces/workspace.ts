// Instructions and notes travel inside every prompt, so the user pays for them.
import { PROMPT_MAX_BYTES, promptByteLength } from "@payasyouask/core";

export const PERSONAL_ID = "personal";
export const MAX_AGENTS = 5;
export const MAX_STARTERS = 6;
export const NAME_MAX_CHARS = 40;
export const DOMAIN_MAX_CHARS = 60;
export const AGENT_NAME_MAX_CHARS = 30;
export const ROLE_MAX_CHARS = 400;
export const STARTER_MAX_CHARS = 200;
/** So the user always has the other half of a message. */
export const CONTEXT_MAX_BYTES = PROMPT_MAX_BYTES / 2;

export const SKILLS = ["web-search", "summarize-page", "charts"] as const;
export type SkillId = (typeof SKILLS)[number];

/** The app shows any ```chart block it cannot read as plain text. */
export const CHART_INSTRUCTION =
  'When numbers are compared or change over time, add one ```chart block of JSON: {"type":"bar" or ' +
  '"line","title":"...","labels":["..."],"series":[{"name":"...","values":[1,2]}]}, one value per label.';

export type AgentOpens = "chat" | "build" | "images" | "agent";

export type WorkspaceAgent = {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  /** Used when the service sells it; otherwise the model picked in chat. */
  readonly model?: string;
  readonly opens?: AgentOpens;
  readonly aspectRatio?: string;
  readonly skills?: readonly SkillId[];
};

export type Workspace = {
  readonly id: string;
  readonly name: string;
  /** From earlier versions; synced as it is, shown on no screen. */
  readonly icon: string;
  readonly domain: string;
  readonly instructions: string;
  readonly notes: string;
  readonly agents: readonly WorkspaceAgent[];
  readonly starters: readonly string[];
  /** Price plus fee, per local day. */
  readonly dailyBudgetShannons?: bigint;
  readonly isFinance?: boolean;
  readonly templateId?: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
};

export const PERSONAL: Workspace = {
  id: PERSONAL_ID,
  name: "Personal",
  icon: "",
  domain: "",
  instructions: "",
  notes: "",
  agents: [],
  starters: [],
  createdAtMs: 0,
  updatedAtMs: 0,
};

export const isPersonal = (workspace: Pick<Workspace, "id">): boolean =>
  workspace.id === PERSONAL_ID;

export function workspaceIdOf(
  itemWorkspaceId: string | undefined,
  known: readonly Pick<Workspace, "id">[],
): string {
  if (itemWorkspaceId === undefined) return PERSONAL_ID;
  return known.some((workspace) => workspace.id === itemWorkspaceId)
    ? itemWorkspaceId
    : PERSONAL_ID;
}

export const CONTEXT_START = "[Workspace: ";
export const CONTEXT_END = "\n[/Workspace]\n\n";

const line = (label: string, text: string): string =>
  text.trim() === "" ? "" : `\n${label}: ${text.trim()}`;

/** Empty in Personal and for a workspace with nothing to say. */
export function workspaceContext(workspace: Workspace, agent?: WorkspaceAgent): string {
  if (isPersonal(workspace)) return "";
  const hasCharts = skillsOf(workspace, agent).includes("charts");
  const body =
    line("Field", workspace.domain) +
    line("Instructions", workspace.instructions) +
    line("Notes", workspace.notes) +
    (agent === undefined ? "" : line(`You are ${agent.name}`, agent.role)) +
    (hasCharts ? line("Charts", CHART_INSTRUCTION) : "");
  if (body === "") return "";
  return `${CONTEXT_START}${workspace.name}]${body}${CONTEXT_END}`;
}

export function skillsOf(workspace: Workspace, agent?: WorkspaceAgent): readonly SkillId[] {
  const owned = agent === undefined ? workspace.agents : [agent];
  return SKILLS.filter((skill) => owned.some((entry) => entry.skills?.includes(skill) === true));
}

export const contextBytes = (workspace: Workspace, agent?: WorkspaceAgent): number =>
  promptByteLength(workspaceContext(workspace, agent));

export function largestContextBytes(workspace: Workspace): number {
  const sizes = [undefined, ...workspace.agents].map((agent) => contextBytes(workspace, agent));
  return Math.max(...sizes);
}

export function withContext(context: string, prompt: string, maxBytes: number): string {
  if (context === "") return prompt;
  const room = maxBytes - promptByteLength(prompt) - promptByteLength(CONTEXT_END);
  if (room <= 0) return prompt;
  if (promptByteLength(context) <= room) return `${context}${prompt}`;
  let cut = "";
  let bytes = 0;
  for (const char of context.slice(0, -CONTEXT_END.length)) {
    bytes += promptByteLength(char);
    if (bytes > room) break;
    cut += char;
  }
  return `${cut}${CONTEXT_END}${prompt}`;
}

export function withoutContext(prompt: string): string {
  if (!prompt.startsWith(CONTEXT_START)) return prompt;
  const end = prompt.indexOf(CONTEXT_END);
  return end < 0 ? prompt : prompt.slice(end + CONTEXT_END.length);
}

/** The longest name wins; undefined when no agent is named. */
export function mentionedAgent(
  text: string,
  agents: readonly WorkspaceAgent[],
): WorkspaceAgent | undefined {
  const lower = text.toLowerCase();
  const byLength = [...agents].sort((a, b) => b.name.length - a.name.length);
  return byLength.find((agent) => {
    const at = lower.indexOf(`@${agent.name.toLowerCase()}`);
    if (at < 0) return false;
    const after = lower.charAt(at + agent.name.length + 1);
    return after === "" || !/[\p{L}\p{N}_]/u.test(after);
  });
}

export type WorkspaceDraft = Omit<Workspace, "id" | "createdAtMs" | "updatedAtMs">;

export type WorkspaceProblem =
  | "NAME_MISSING"
  | "NAME_TOO_LONG"
  | "DOMAIN_TOO_LONG"
  | "TOO_MANY_AGENTS"
  | "AGENT_NAME_INVALID"
  | "AGENT_NAME_TAKEN"
  | "ROLE_TOO_LONG"
  | "TOO_MANY_STARTERS"
  | "STARTER_TOO_LONG"
  | "CONTEXT_TOO_LONG"
  | "BUDGET_INVALID";

const AGENT_NAME = /^[\p{L}\p{N}][\p{L}\p{N} &'.-]*$/u;

export function workspaceProblem(draft: WorkspaceDraft): WorkspaceProblem | undefined {
  const name = draft.name.trim();
  if (name === "") return "NAME_MISSING";
  if (name.length > NAME_MAX_CHARS) return "NAME_TOO_LONG";
  if (draft.domain.length > DOMAIN_MAX_CHARS) return "DOMAIN_TOO_LONG";
  if (draft.agents.length > MAX_AGENTS) return "TOO_MANY_AGENTS";
  const names = new Set<string>();
  for (const agent of draft.agents) {
    const agentName = agent.name.trim();
    if (agentName.length > AGENT_NAME_MAX_CHARS || !AGENT_NAME.test(agentName)) {
      return "AGENT_NAME_INVALID";
    }
    if (names.has(agentName.toLowerCase())) return "AGENT_NAME_TAKEN";
    names.add(agentName.toLowerCase());
    if (agent.role.length > ROLE_MAX_CHARS) return "ROLE_TOO_LONG";
  }
  if (draft.starters.length > MAX_STARTERS) return "TOO_MANY_STARTERS";
  if (draft.starters.some((starter) => starter.length > STARTER_MAX_CHARS)) {
    return "STARTER_TOO_LONG";
  }
  const budget = draft.dailyBudgetShannons;
  if (budget !== undefined && budget <= 0n) return "BUDGET_INVALID";
  const probe: Workspace = { ...draft, id: "probe", createdAtMs: 0, updatedAtMs: 0 };
  if (largestContextBytes(probe) > CONTEXT_MAX_BYTES) return "CONTEXT_TOO_LONG";
  return undefined;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const OPENS: ReadonlySet<string> = new Set<AgentOpens>(["chat", "build", "images", "agent"]);

function readAgent(value: unknown): WorkspaceAgent | undefined {
  if (!isRecord(value)) return undefined;
  const { id, name, role, model, opens, aspectRatio, skills } = value;
  if (typeof id !== "string" || typeof name !== "string" || typeof role !== "string") {
    return undefined;
  }
  return {
    id,
    name,
    role,
    ...(typeof model === "string" && model !== "" ? { model } : {}),
    ...(typeof opens === "string" && OPENS.has(opens) ? { opens: opens as AgentOpens } : {}),
    ...(typeof aspectRatio === "string" ? { aspectRatio } : {}),
    ...(Array.isArray(skills)
      ? {
          skills: SKILLS.filter((skill) =>
            (skills as readonly unknown[]).some(
              (listed) =>
                listed === skill || (listed === "fetch-page" && skill === "summarize-page"),
            ),
          ),
        }
      : {}),
  };
}

const strings = (value: unknown): readonly string[] | undefined =>
  Array.isArray(value) && value.every((item) => typeof item === "string") ? value : undefined;

export function readWorkspace(value: unknown): Workspace | undefined {
  if (!isRecord(value)) return undefined;
  const { id, name, icon, domain, instructions, notes, createdAtMs, updatedAtMs } = value;
  if (
    typeof id !== "string" ||
    id === PERSONAL_ID ||
    typeof name !== "string" ||
    typeof icon !== "string" ||
    typeof domain !== "string" ||
    typeof instructions !== "string" ||
    typeof notes !== "string" ||
    typeof createdAtMs !== "number" ||
    typeof updatedAtMs !== "number" ||
    !Array.isArray(value.agents)
  ) {
    return undefined;
  }
  const agents = (value.agents as readonly unknown[]).map(readAgent);
  const starters = strings(value.starters);
  if (agents.some((agent) => agent === undefined) || starters === undefined) return undefined;
  const budget = value.dailyBudgetShannons;
  if (budget !== undefined && (typeof budget !== "bigint" || budget <= 0n)) return undefined;
  return {
    id,
    name,
    icon,
    domain,
    instructions,
    notes,
    agents: agents.filter((agent) => agent !== undefined),
    starters,
    ...(budget === undefined ? {} : { dailyBudgetShannons: budget }),
    ...(value.isFinance === true ? { isFinance: true } : {}),
    ...(typeof value.templateId === "string" ? { templateId: value.templateId } : {}),
    createdAtMs,
    updatedAtMs,
  };
}
