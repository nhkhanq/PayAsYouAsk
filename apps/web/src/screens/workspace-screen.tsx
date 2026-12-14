import { formatCkb, parseCkb } from "@payasyouask/core";
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Flex,
  Input,
  Progress,
  Select,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import { useEffect, useState } from "react";
import type { JSX } from "react";
import { classNames } from "#src/class-names.ts";
import { ConfirmDelete } from "#src/components/confirm-delete.tsx";
import { Icon } from "#src/components/icon.tsx";
import { PageHeader } from "#src/components/page-header.tsx";
import { AUTO_MODEL } from "#src/chat/service-client.ts";
import { getPageChatSession, useChatSessionState } from "#src/chat/use-chat-session.ts";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import { routeHref } from "#src/routes.ts";
import styles from "#src/screens/workspace-screen.module.css";
import { SKILL_KEYS } from "#src/workspace/skill-keys.ts";
import { getPageWorkspaces, useWorkspaces } from "#src/workspace/page-workspaces.ts";
import { pageSwitchPorts, switchWorkspace } from "#src/workspace/switch-workspace.ts";
import { WORKSPACE_TEMPLATES, type WorkspaceTemplate } from "#src/workspace/templates.ts";
import {
  CONTEXT_MAX_BYTES,
  isPersonal,
  largestContextBytes,
  MAX_AGENTS,
  MAX_STARTERS,
  workspaceProblem,
  SKILLS,
  type AgentOpens,
  type SkillId,
  type Workspace,
  type WorkspaceAgent,
  type WorkspaceDraft,
  type WorkspaceProblem,
} from "#src/workspace/workspace.ts";

const BLANK: WorkspaceDraft = {
  name: "",
  icon: "",
  domain: "",
  instructions: "",
  notes: "",
  agents: [],
  starters: [],
};

const PROBLEM_KEYS: Readonly<Record<WorkspaceProblem, MessageKey>> = {
  NAME_MISSING: "workspace.problem.NAME_MISSING",
  NAME_TOO_LONG: "workspace.problem.NAME_TOO_LONG",
  DOMAIN_TOO_LONG: "workspace.problem.DOMAIN_TOO_LONG",
  TOO_MANY_AGENTS: "workspace.problem.TOO_MANY_AGENTS",
  AGENT_NAME_INVALID: "workspace.problem.AGENT_NAME_INVALID",
  AGENT_NAME_TAKEN: "workspace.problem.AGENT_NAME_TAKEN",
  ROLE_TOO_LONG: "workspace.problem.ROLE_TOO_LONG",
  TOO_MANY_STARTERS: "workspace.problem.TOO_MANY_STARTERS",
  STARTER_TOO_LONG: "workspace.problem.STARTER_TOO_LONG",
  CONTEXT_TOO_LONG: "workspace.problem.CONTEXT_TOO_LONG",
  BUDGET_INVALID: "workspace.problem.BUDGET_INVALID",
};

const OPENS_KEYS: Readonly<Record<AgentOpens, MessageKey>> = {
  chat: "workspace.opens.chat",
  build: "workspace.opens.build",
  images: "workspace.opens.images",
  agent: "workspace.opens.agent",
};

function SkillPicker(props: {
  readonly value: readonly SkillId[];
  readonly onChange: (skills: readonly SkillId[]) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div className={styles.skills} role="group" aria-label={t("workspace.skills")}>
      <span className={styles.skillsLabel}>{t("workspace.skills")}</span>
      <div className={styles.skillList}>
        {SKILLS.map((skill) => (
          <Tooltip key={skill} title={t(SKILL_KEYS[skill].hint)}>
            <Tag.CheckableTag
              className={classNames(styles.skill)}
              checked={props.value.includes(skill)}
              data-skill={skill}
              onChange={(isChecked) => {
                props.onChange(
                  SKILLS.filter((entry) =>
                    entry === skill ? isChecked : props.value.includes(entry),
                  ),
                );
              }}
            >
              {t(SKILL_KEYS[skill].label)}
            </Tag.CheckableTag>
          </Tooltip>
        ))}
      </div>
    </div>
  );
}

const TEMPLATE_KEYS: Readonly<Record<WorkspaceTemplate["id"], MessageKey>> = {
  crypto: "workspace.template.crypto",
  programming: "workspace.template.programming",
  marketing: "workspace.template.marketing",
  selling: "workspace.template.selling",
  research: "workspace.template.research",
};

const isNewRequested = (): boolean => window.location.hash.includes("?new");

const newId = (): string => crypto.randomUUID();

function omitKey<T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> {
  const copy = { ...value };
  Reflect.deleteProperty(copy, key);
  return copy;
}

const draftOf = (workspace: Workspace): WorkspaceDraft =>
  omitKey(omitKey(omitKey(workspace, "id"), "createdAtMs"), "updatedAtMs");

function ModelPicker(props: {
  readonly value: string | undefined;
  readonly onChange: (model: string | undefined) => void;
}): JSX.Element {
  const { t } = useI18n();
  const { quote } = useChatSessionState(getPageChatSession());
  const models = quote.kind === "ready" ? quote.quotes.map((listed) => listed.model) : [];
  const listed =
    props.value === undefined || models.includes(props.value) ? models : [props.value, ...models];
  return (
    <Select
      showSearch
      allowClear
      aria-label={t("workspace.agentModel")}
      placeholder={t("workspace.agentModelPicked")}
      value={props.value}
      options={listed
        .filter((model) => model !== AUTO_MODEL)
        .map((model) => ({ value: model, label: model }))}
      onChange={(model?: string) => {
        props.onChange(model);
      }}
    />
  );
}

function AgentEditor(props: {
  readonly agent: WorkspaceAgent;
  readonly index: number;
  readonly onChange: (agent: WorkspaceAgent) => void;
  readonly onRemove: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const { agent } = props;
  const opens = agent.opens ?? "chat";
  return (
    <Card size="small" className={classNames(styles.agent)} data-agent={agent.name}>
      <div className={styles.agentHead}>
        <Input
          aria-label={t("workspace.agentName", { number: String(props.index + 1) })}
          placeholder={t("workspace.agentNamePlaceholder")}
          value={agent.name}
          maxLength={30}
          onChange={(event) => {
            props.onChange({ ...agent, name: event.target.value });
          }}
        />
        <Button
          type="text"
          aria-label={t("workspace.agentRemove", { name: agent.name })}
          icon={<Icon name="trash" size={16} />}
          onClick={props.onRemove}
        />
      </div>
      <Input.TextArea
        aria-label={t("workspace.agentRole")}
        placeholder={t("workspace.agentRolePlaceholder")}
        value={agent.role}
        autoSize={{ minRows: 2, maxRows: 5 }}
        onChange={(event) => {
          props.onChange({ ...agent, role: event.target.value });
        }}
      />
      {opens === "chat" ? (
        <>
          <ModelPicker
            value={agent.model}
            onChange={(model) => {
              const rest = omitKey(agent, "model");
              props.onChange(model === undefined ? rest : { ...rest, model });
            }}
          />
          <SkillPicker
            value={agent.skills ?? []}
            onChange={(skills) => {
              props.onChange({ ...agent, skills });
            }}
          />
        </>
      ) : (
        <Typography.Text type="secondary" className={classNames(styles.opens)}>
          {t(OPENS_KEYS[opens])}
        </Typography.Text>
      )}
    </Card>
  );
}

function Editor(props: {
  readonly initial: WorkspaceDraft;
  readonly existing: Workspace | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const { message } = AntApp.useApp();
  const [draft, setDraft] = useState<WorkspaceDraft>(props.initial);
  const [budgetText, setBudgetText] = useState(
    props.initial.dailyBudgetShannons === undefined
      ? ""
      : formatCkb(props.initial.dailyBudgetShannons).replace(" CKB", ""),
  );
  const [isRemoving, setIsRemoving] = useState(false);
  const budget = budgetText.trim() === "" ? undefined : parseCkb(budgetText);
  const isBudgetBad = budgetText.trim() !== "" && (budget === undefined || budget === 0n);
  const unbudgeted = omitKey(draft, "dailyBudgetShannons");
  const withBudget: WorkspaceDraft =
    budget === undefined ? unbudgeted : { ...unbudgeted, dailyBudgetShannons: budget };
  const problem = isBudgetBad ? "BUDGET_INVALID" : workspaceProblem(withBudget);
  const usedBytes = largestContextBytes({
    ...withBudget,
    id: "draft",
    createdAtMs: 0,
    updatedAtMs: 0,
  });
  const change = (patch: Partial<WorkspaceDraft>): void => {
    setDraft({ ...draft, ...patch });
  };
  const store = getPageWorkspaces();
  const save = async (): Promise<void> => {
    if (problem !== undefined) return;
    const nowMs = Date.now();
    const workspace: Workspace = {
      ...withBudget,
      name: withBudget.name.trim(),
      agents: withBudget.agents.map((agent) => ({ ...agent, name: agent.name.trim() })),
      starters: withBudget.starters.filter((starter) => starter.trim() !== ""),
      id: props.existing?.id ?? newId(),
      createdAtMs: props.existing?.createdAtMs ?? nowMs,
      updatedAtMs: nowMs,
    };
    try {
      await store.save(workspace);
    } catch {
      void message.error(t("workspace.notSaved"));
      return;
    }
    if (props.existing === undefined && !switchWorkspace(pageSwitchPorts(), workspace.id)) {
      void message.warning(t("workspace.savedNotOpened"));
    } else {
      void message.success(t("workspace.saved", { name: workspace.name }));
    }
    window.location.hash = routeHref("chat");
  };
  return (
    <div className={styles.editor}>
      <Card className={classNames(styles.section)}>
        <div className={styles.row}>
          <label className={styles.iconField}>
            <span>{t("workspace.icon")}</span>
            <Input
              value={draft.icon}
              maxLength={4}
              onChange={(event) => {
                change({ icon: event.target.value });
              }}
            />
          </label>
          <label className={styles.grow}>
            <span>{t("workspace.name")}</span>
            <Input
              value={draft.name}
              maxLength={40}
              placeholder={t("workspace.namePlaceholder")}
              onChange={(event) => {
                change({ name: event.target.value });
              }}
            />
          </label>
        </div>
        <label>
          <span>{t("workspace.domain")}</span>
          <Input
            value={draft.domain}
            maxLength={60}
            placeholder={t("workspace.domainPlaceholder")}
            onChange={(event) => {
              change({ domain: event.target.value });
            }}
          />
        </label>
        <label>
          <span>{t("workspace.instructions")}</span>
          <Input.TextArea
            value={draft.instructions}
            autoSize={{ minRows: 3, maxRows: 10 }}
            placeholder={t("workspace.instructionsPlaceholder")}
            onChange={(event) => {
              change({ instructions: event.target.value });
            }}
          />
        </label>
        <label>
          <span>{t("workspace.notes")}</span>
          <Input.TextArea
            value={draft.notes}
            autoSize={{ minRows: 3, maxRows: 10 }}
            placeholder={t("workspace.notesPlaceholder")}
            onChange={(event) => {
              change({ notes: event.target.value });
            }}
          />
        </label>
        <div className={styles.meter} data-context-bytes={usedBytes}>
          <Progress
            percent={Math.min(100, Math.round((usedBytes / CONTEXT_MAX_BYTES) * 100))}
            showInfo={false}
            size="small"
            status={usedBytes > CONTEXT_MAX_BYTES ? "exception" : "normal"}
          />
          <Typography.Text type="secondary">
            {t("workspace.contextMeter", {
              used: String(usedBytes),
              max: String(CONTEXT_MAX_BYTES),
            })}
          </Typography.Text>
        </div>
        <label>
          <span>{t("workspace.budget")}</span>
          <Input
            inputMode="decimal"
            value={budgetText}
            placeholder={t("workspace.budgetPlaceholder")}
            suffix={t("workspace.ckb")}
            status={isBudgetBad ? "error" : ""}
            onChange={(event) => {
              setBudgetText(event.target.value);
            }}
          />
          <small className={styles.hint}>{t("workspace.budgetHint")}</small>
        </label>
      </Card>
      <Card className={classNames(styles.section)}>
        <Typography.Title level={2} className={classNames(styles.sectionTitle)}>
          {t("workspace.agents")}
        </Typography.Title>
        <Typography.Paragraph type="secondary">{t("workspace.agentsLead")}</Typography.Paragraph>
        {draft.agents.map((agent, index) => (
          <AgentEditor
            key={agent.id}
            agent={agent}
            index={index}
            onChange={(changed) => {
              change({
                agents: draft.agents.map((listed) => (listed.id === agent.id ? changed : listed)),
              });
            }}
            onRemove={() => {
              change({ agents: draft.agents.filter((listed) => listed.id !== agent.id) });
            }}
          />
        ))}
        {draft.agents.length < MAX_AGENTS ? (
          <Button
            icon={<Icon name="plus" size={16} />}
            onClick={() => {
              change({ agents: [...draft.agents, { id: newId(), name: "", role: "" }] });
            }}
          >
            {t("workspace.agentAdd")}
          </Button>
        ) : null}
      </Card>
      <Card className={classNames(styles.section)}>
        <Typography.Title level={2} className={classNames(styles.sectionTitle)}>
          {t("workspace.starters")}
        </Typography.Title>
        {draft.starters.map((starter, index) => (
          <div key={String(index)} className={styles.row}>
            <Input
              aria-label={t("workspace.starter", { number: String(index + 1) })}
              value={starter}
              maxLength={200}
              onChange={(event) => {
                change({
                  starters: draft.starters.map((listed, at) =>
                    at === index ? event.target.value : listed,
                  ),
                });
              }}
            />
            <Button
              type="text"
              aria-label={t("workspace.starterRemove", { number: String(index + 1) })}
              icon={<Icon name="trash" size={16} />}
              onClick={() => {
                change({ starters: draft.starters.filter((_, at) => at !== index) });
              }}
            />
          </div>
        ))}
        {draft.starters.length < MAX_STARTERS ? (
          <Button
            icon={<Icon name="plus" size={16} />}
            onClick={() => {
              change({ starters: [...draft.starters, ""] });
            }}
          >
            {t("workspace.starterAdd")}
          </Button>
        ) : null}
      </Card>
      {problem === undefined ? null : (
        <Alert type="warning" showIcon title={t(PROBLEM_KEYS[problem])} data-problem={problem} />
      )}
      <Flex gap={8} wrap className={classNames(styles.actions)}>
        <Button
          type="primary"
          size="large"
          disabled={problem !== undefined}
          data-action="workspace-save"
          onClick={() => void save()}
        >
          {t(props.existing === undefined ? "workspace.create" : "workspace.save")}
        </Button>
        <Button size="large" href={routeHref("workspaces")}>
          {t("workspace.cancel")}
        </Button>
        {props.existing === undefined ? null : (
          <Button
            size="large"
            danger
            className={classNames(styles.delete)}
            onClick={() => {
              setIsRemoving(true);
            }}
          >
            {t("workspace.delete")}
          </Button>
        )}
      </Flex>
      <ConfirmDelete
        title={isRemoving ? props.existing?.name : undefined}
        body={t("workspace.deleteBody")}
        onConfirm={() => {
          const id = props.existing?.id;
          setIsRemoving(false);
          if (id === undefined) return;
          if (pageSwitchPorts().isBusy()) {
            void message.warning(t("workspace.busy"));
            return;
          }
          pageSwitchPorts().closeOpenItems();
          void store.remove(id).then(() => {
            window.location.hash = routeHref("workspaces");
          });
        }}
        onCancel={() => {
          setIsRemoving(false);
        }}
      />
    </div>
  );
}

function TemplatePicker({
  onPick,
}: {
  readonly onPick: (draft: WorkspaceDraft) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div className={styles.templates}>
      <ul className={styles.templateList}>
        {WORKSPACE_TEMPLATES.map((template) => (
          <li key={template.id}>
            <button
              type="button"
              className={styles.template}
              data-template={template.id}
              onClick={() => {
                onPick(template.draft);
              }}
            >
              <span className={styles.templateName}>
                <span aria-hidden="true">{template.draft.icon}</span>
                {template.draft.name}
              </span>
              <span className={styles.templateText}>{t(TEMPLATE_KEYS[template.id])}</span>
              <span className={styles.templateAgents}>
                {template.draft.agents.map((agent) => agent.name).join(" · ")}
              </span>
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            className={classNames(styles.template, styles.blank)}
            data-template="blank"
            onClick={() => {
              onPick(BLANK);
            }}
          >
            <span className={styles.templateName}>
              <Icon name="plus" size={16} />
              {t("workspace.blank")}
            </span>
            <span className={styles.templateText}>{t("workspace.blankText")}</span>
          </button>
        </li>
      </ul>
    </div>
  );
}

export function WorkspaceScreen(): JSX.Element {
  const { t } = useI18n();
  const { opened } = useWorkspaces();
  const [isNew] = useState(() => isNewRequested() || isPersonal(opened));
  const [picked, setPicked] = useState<WorkspaceDraft>();
  const existing = isNew ? undefined : opened;

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("workspace.title"), brand: BRAND_NAME });
  }, [t]);

  if (existing !== undefined) {
    return (
      <section className={styles.screen}>
        <PageHeader title={t("workspace.editTitle", { name: existing.name })} />
        <Editor key={existing.id} initial={draftOf(existing)} existing={existing} />
      </section>
    );
  }
  return (
    <section className={styles.screen}>
      <PageHeader title={t("workspace.newTitle")} lead={t("workspace.newLead")} />
      {picked === undefined ? (
        <TemplatePicker onPick={setPicked} />
      ) : (
        <Editor initial={picked} existing={undefined} />
      )}
    </section>
  );
}
