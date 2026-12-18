import { Sender } from "@ant-design/x";
import {
  formatUsdMicrosAsCents,
  isPromptWithinCap,
  PROMPT_MAX_BYTES,
  promptByteLength,
} from "@payasyouask/core";
import { Button, Dropdown, type GetRef, type MenuProps, Tag } from "antd";
import { type JSX, type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { ChatMessage } from "#src/features/chat/chat-session.ts";
import { documentQuoteOf } from "#src/shared/api/quote-view.ts";
import {
  ATTACH_ACCEPT,
  ATTACH_MAX_BYTES,
  type AttachRefusal,
  attachRefusalOf,
  withAttachedFile,
} from "#src/features/chat/attach-file.ts";
import { useChatSessionState } from "#src/features/chat/use-chat-session.ts";
import { navigate } from "#src/shared/address.ts";
import { classNames } from "#src/shared/lib/class-names.ts";
import { Icon } from "#src/shared/ui/icon.tsx";
import { PromptLabel, SENDER_COMPONENTS, submitTypeOf } from "#src/shared/ui/prompt-input.tsx";
import { documentPrompt } from "#src/shared/documents/document-prompt.ts";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import { routeHref } from "#src/shared/routes.ts";
import { BalanceLine } from "#src/shared/ui/balance-line.tsx";
import { Spinner } from "#src/shared/ui/loader.tsx";
import composer from "#src/shared/ui/composer.module.css";
import styles from "#src/features/chat/ui/chat-screen.module.css";
import { MentionList, mentionOptions, withMention } from "#src/features/chat/ui/mention-list.tsx";
import { TOOL_KEYS, ToolDialog } from "#src/features/tools/ui/tool-dialog.tsx";
import { useToolQuotes } from "#src/features/tools/page-tools.ts";
import { withdrawalOf } from "#src/features/redeem/setup-state.ts";
import { getPageRedeemSetup, useRedeemSetupState } from "#src/features/redeem/use-redeem-setup.ts";
import {
  research,
  type ResearchSkill,
  type ResearchStep,
} from "#src/features/tools/auto-research.ts";
import type { ToolName, ToolQuote } from "#src/features/tools/tool-client.ts";
import { isToolBusy, type ToolRunner } from "#src/features/tools/tool-run.ts";
import { handOff } from "#src/features/workspaces/handoff.ts";
import { useWorkspaces } from "#src/features/workspaces/page-workspaces.ts";
import {
  isPersonal,
  mentionedAgent,
  skillsOf,
  type Workspace,
  type WorkspaceAgent,
  workspaceContext,
} from "#src/features/workspaces/workspace.ts";
import {
  type ChatServices,
  getPageChatServices,
  useToolState,
} from "#src/features/chat/chat-services.ts";
import { Hero, OPENS_HINTS } from "#src/features/chat/ui/chat-hero.tsx";
import {
  FileChip,
  hostOfUrl,
  ModelSelect,
  ModeSelect,
  PriceChip,
  SkillBar,
} from "#src/features/chat/ui/composer-controls.tsx";
import { MessageItem } from "#src/features/chat/ui/message-item.tsx";

const MENU_TOOLS: ReadonlySet<ToolName> = new Set<ToolName>(["web-search", "summarize-page"]);

const escapeRegExp = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function ChatScreen({
  services = getPageChatServices(),
}: { readonly services?: ChatServices } = {}): JSX.Element {
  const { t } = useI18n();
  const { session } = services;
  const state = useChatSessionState(session);
  const [prompt, setPrompt] = useState("");
  const [isDocumentMode, setIsDocumentMode] = useState(false);
  const senderRef = useRef<GetRef<typeof Sender>>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<
    readonly { readonly name: string; readonly content: string }[]
  >([]);
  const [attachRefusal, setAttachRefusal] = useState<AttachRefusal | "ATTACH_UNREADABLE">();
  const attach = (file: File | undefined): void => {
    if (file === undefined) return;
    const refusal = attachRefusalOf(file);
    setAttachRefusal(refusal);
    if (refusal !== undefined) return;
    file.text().then(
      (content) => {
        setFiles((current) => [
          ...current.filter((listed) => listed.name !== file.name),
          { name: file.name, content },
        ]);
        senderRef.current?.focus();
      },
      () => {
        setAttachRefusal("ATTACH_UNREADABLE");
      },
    );
  };
  const endRef = useRef<HTMLDivElement>(null);
  const { quote } = state;
  const workspaces = useWorkspaces();
  const { opened } = workspaces;
  const workspaceOf = (id: string | undefined): Workspace | undefined =>
    id === undefined ? undefined : workspaces.list.find((listed) => listed.id === id);
  const outgoing = files.reduce(
    (text, file) => withAttachedFile(text, file.name, file.content),
    prompt,
  );
  const mention = mentionedAgent(prompt, opened.agents);
  const isHandedOff = mention?.opens !== undefined && mention.opens !== "chat";
  const counted = isHandedOff ? outgoing : workspaceContext(opened, mention) + outgoing;
  const isTooLong = !isPromptWithinCap(counted);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [isMentionDismissed, setIsMentionDismissed] = useState(false);
  const mentions = isMentionDismissed ? undefined : mentionOptions(prompt, opened.agents);
  const pickMention = (agent: WorkspaceAgent): void => {
    setPrompt(withMention(prompt, agent));
    setMentionIndex(0);
    senderRef.current?.focus();
  };
  const onMentionKey = (event: KeyboardEvent): false | undefined => {
    if (mentions === undefined) return undefined;
    const count = mentions.length;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setMentionIndex((mentionIndex + (event.key === "ArrowDown" ? 1 : count - 1)) % count);
      return false;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      const agent = mentions[mentionIndex] ?? mentions[0];
      if (agent !== undefined) pickMention(agent);
      return false;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setIsMentionDismissed(true);
      return false;
    }
    return undefined;
  };
  const own = workspaces.list.filter((listed) => !isPersonal(listed));
  const toolSkills = skillsOf(opened, mention).filter(
    (skill): skill is ResearchSkill => skill !== "charts",
  );
  const [researchOn, setResearchOn] = useState<ReadonlySet<ResearchSkill>>(new Set());
  const [researching, setResearching] = useState<
    { readonly step: ResearchStep | "start"; readonly url?: string } | undefined
  >(undefined);
  const isResearchOn = (skill: ResearchSkill): boolean =>
    researchOn.has(skill) && toolSkills.includes(skill);
  const toggleResearch = (skill: ResearchSkill): void => {
    const next = new Set(researchOn);
    if (next.has(skill)) next.delete(skill);
    else next.add(skill);
    setResearchOn(next);
  };
  const hasSkillBar =
    !isPersonal(opened) && !isHandedOff && toolSkills.length > 0 && services.tools !== undefined;
  const [isToolsWanted, setIsToolsWanted] = useState(false);
  const toolQuotes = useToolQuotes((isToolsWanted || hasSkillBar) && services.tools !== undefined);
  const menuTools = (toolQuotes ?? []).filter((listed) => MENU_TOOLS.has(listed.name));
  const [pickedTool, setPickedTool] = useState<ToolQuote>();
  const toolText =
    mention === undefined
      ? prompt
      : prompt.replace(new RegExp(`@${escapeRegExp(mention.name)}`, "i"), "");
  const toolState = useToolState(services.tools);
  const isToolPaying = isToolBusy(toolState) || researching !== undefined;
  // While part of the channel is withdrawn, no channel can pay: the send waits for the new one.
  const setupState = useRedeemSetupState(getPageRedeemSetup());
  const isWithdrawing =
    withdrawalOf(setupState) !== undefined &&
    (setupState.kind === "working" || setupState.kind === "unknown");
  const canSend =
    quote.kind === "ready" &&
    !state.hasPending &&
    !isToolPaying &&
    !isWithdrawing &&
    outgoing.trim() !== "" &&
    !isTooLong;
  const canHandOff = isHandedOff && !state.hasPending && !isToolPaying && prompt.trim() !== "";
  const lastMessage = state.messages.at(-1);
  const priceOf = (model: string): bigint | undefined => {
    if (quote.kind !== "ready") return undefined;
    const listed = [...quote.quotes, ...(quote.documentQuotes ?? [])].find(
      (entry) => entry.model === model,
    );
    return listed === undefined ? undefined : listed.priceShannons + listed.feeShannons;
  };

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("chat.title"), brand: BRAND_NAME });
  }, [t]);

  useEffect(() => {
    const end = endRef.current;
    if (end !== null && "scrollIntoView" in end) end.scrollIntoView({ block: "end" });
  }, [state.messages.length, lastMessage?.answer, lastMessage?.status]);

  const handOver = (agent: WorkspaceAgent): void => {
    const route = agent.opens;
    if (route === undefined || route === "chat") return;
    const text = prompt.replace(new RegExp(`@${escapeRegExp(agent.name)}`, "i"), "").trim();
    const role = agent.role.trim() === "" ? "" : `\n\n${agent.role.trim()}`;
    handOff({
      route,
      text: route === "agent" ? `${text}${role}` : text,
      ...(agent.aspectRatio === undefined ? {} : { aspectRatio: agent.aspectRatio }),
    });
    setPrompt("");
    setFiles([]);
    navigate(routeHref(route));
  };

  const send = (): void => {
    if (canHandOff) {
      handOver(mention);
      return;
    }
    if (!canSend) return;
    setPrompt("");
    setFiles([]);
    setAttachRefusal(undefined);
    const agent = mention === undefined ? {} : { agent: mention };
    const isLong = isDocumentMode && documentQuoteOf(quote) !== undefined;
    const deliver = (text: string): void => {
      void (isDocumentMode
        ? session.send(documentPrompt(text, isLong), { isDocument: true, ...agent })
        : session.send(text, agent));
    };
    const skills = new Set(toolSkills.filter(isResearchOn));
    if (skills.size === 0 || services.tools === undefined || toolQuotes === undefined) {
      deliver(outgoing);
      return;
    }
    void researchThenSend(services.tools, toolQuotes, skills, deliver);
  };

  // The question goes only after the paid use is done; an unconfirmed one is checked, never repaid.
  const researchThenSend = async (
    runner: ToolRunner,
    quotes: readonly ToolQuote[],
    skills: ReadonlySet<ResearchSkill>,
    deliver: (text: string) => void,
  ): Promise<void> => {
    const asked = { prompt, files, outgoing };
    setResearching({ step: "start" });
    const result = await research({
      runner,
      text: toolText,
      skills,
      quotes,
      onStep: (step, url) => {
        setResearching({ step, ...(url === undefined ? {} : { url }) });
      },
    });
    setResearching(undefined);
    if ("stopped" in result) {
      setPrompt(asked.prompt);
      setFiles(asked.files);
      return;
    }
    // The question always goes; the findings go as far as the message's size allows.
    let found = [...result.files];
    const withFound = (): string =>
      found.reduce((text, file) => withAttachedFile(text, file.name, file.content), asked.outgoing);
    const context = isHandedOff ? "" : workspaceContext(opened, mention);
    while (found.length > 0 && !isPromptWithinCap(context + withFound()))
      found = found.slice(0, -1);
    deliver(withFound());
  };

  const sendAgain = (message: ChatMessage): void => {
    if (state.hasPending) return;
    const agent = opened.agents.find((listed) => listed.name === message.agentName);
    void session.send(message.prompt, {
      ...(agent === undefined ? {} : { agent }),
      ...(message.limit === "WORKSPACE_BUDGET_REACHED" ? { isBudgetWaived: true } : {}),
    });
  };

  const tools: MenuProps["items"] = [
    {
      key: "attach",
      icon: <Icon name="upload" size={18} />,
      label: (
        <span className={styles.toolLabel}>
          <strong>{t("chat.attach")}</strong>
          <small>{t("chat.attachHint", { size: String(PROMPT_MAX_BYTES / 1024) })}</small>
        </span>
      ),
      onClick: () => {
        fileRef.current?.click();
      },
    },
    {
      key: "document",
      icon: <Icon name="file" size={18} />,
      label: (
        <span className={styles.toolLabel}>
          <strong>{t("chat.documentMode")}</strong>
          <small>{t("chat.documentModeHint")}</small>
        </span>
      ),
      className: classNames(isDocumentMode && styles.toolOn),
      onClick: () => {
        setIsDocumentMode(!isDocumentMode);
      },
    },
    ...(menuTools.length === 0
      ? []
      : [
          { type: "divider" as const },
          {
            type: "group" as const,
            label: t("tools.menu"),
            children: menuTools.map((listed) => ({
              key: `tool-${listed.name}`,
              disabled: state.hasPending || isToolPaying,
              label: (
                <span className={styles.toolLabel}>
                  <strong>{t(TOOL_KEYS[listed.name].title)}</strong>
                  <small>
                    {t("tools.menuHint", { cents: formatUsdMicrosAsCents(listed.priceUsdMicros) })}
                  </small>
                </span>
              ),
              onClick: () => {
                setPickedTool(listed);
              },
            })),
          },
        ]),
  ];

  return (
    <section className={composer.screen}>
      <h1 className={composer.srTitle} tabIndex={-1}>
        {t("chat.title")}
      </h1>
      {state.messages.length === 0 ? (
        <Hero
          workspace={opened}
          own={own}
          onPick={(text) => {
            setPrompt(text);
            senderRef.current?.focus();
          }}
        />
      ) : (
        <ol className={styles.turns} aria-label={t("chat.messages")}>
          {state.messages.map((message) => (
            <MessageItem
              key={message.id}
              message={message}
              onCheckAgain={() => void session.checkAgain()}
              workspace={workspaceOf(message.workspaceId)}
              {...(message.status === "limit-reached"
                ? {
                    priceShannons: priceOf(message.model),
                    onSendAgain: () => {
                      sendAgain(message);
                    },
                  }
                : {})}
            />
          ))}
        </ol>
      )}
      <div ref={endRef} />
      <div className={composer.dock}>
        {hasSkillBar ? (
          <SkillBar
            skills={toolSkills}
            quotes={toolQuotes}
            isOn={isResearchOn}
            isDisabled={state.hasPending || isToolPaying}
            onToggle={toggleResearch}
          />
        ) : null}
        {researching === undefined ? null : (
          <p className={styles.researching} role="status" data-researching={researching.step}>
            <span className={styles.researchDot} aria-hidden="true" />
            {researching.step === "read"
              ? t("chat.research.reading", { host: hostOfUrl(researching.url ?? "") })
              : t("chat.research.searching")}
          </p>
        )}
        {files.length === 0 ? null : (
          <ul className={styles.attachments} aria-label={t("chat.attachedFiles")}>
            {files.map((file) => (
              <li key={file.name}>
                <FileChip
                  file={{ name: file.name, bytes: promptByteLength(file.content) }}
                  onRemove={() => {
                    setFiles((current) => current.filter((listed) => listed.name !== file.name));
                  }}
                />
              </li>
            ))}
          </ul>
        )}
        <PromptLabel
          value={{
            label: t("chat.prompt"),
            ...(isTooLong ? { describedBy: "composer-too-long" } : {}),
          }}
        >
          {mentions === undefined ? null : (
            <MentionList
              id="mention-list"
              options={mentions}
              activeIndex={mentionIndex}
              hint={(agent) =>
                agent.opens === undefined ? agent.model : t(OPENS_HINTS[agent.opens])
              }
              onPick={pickMention}
            />
          )}
          <Sender
            ref={senderRef}
            className={classNames(composer.sender)}
            components={SENDER_COMPONENTS}
            value={prompt}
            placeholder={t(isPersonal(opened) ? "chat.placeholder" : "chat.placeholderWorkspace")}
            submitType={submitTypeOf()}
            autoSize={{ minRows: 1, maxRows: 8 }}
            onKeyDown={onMentionKey}
            onChange={(value) => {
              setPrompt(value);
              setMentionIndex(0);
              setIsMentionDismissed(false);
            }}
            onSubmit={send}
            suffix={false}
            footer={(_, { components }) => (
              <div className={composer.senderFoot}>
                <div className={composer.senderTools}>
                  <Dropdown
                    menu={{ items: tools }}
                    trigger={["click"]}
                    placement="topLeft"
                    onOpenChange={(isOpen) => {
                      if (isOpen) setIsToolsWanted(true);
                    }}
                  >
                    <Button
                      shape="circle"
                      aria-label={t("chat.tools")}
                      icon={<Icon name="plus" size={18} />}
                    />
                  </Dropdown>
                  <div className={composer.senderPickers}>
                    <ModeSelect opened={opened} own={own} />
                    {quote.kind === "loading" ? (
                      <span className={composer.modelLoading}>
                        <Spinner size={18} />
                      </span>
                    ) : null}
                    {quote.kind === "ready" && quote.quotes.length > 1 ? (
                      <ModelSelect
                        quote={quote}
                        onChange={(model) => {
                          session.selectModel(model);
                        }}
                      />
                    ) : null}
                    {isDocumentMode ? (
                      <Tag
                        closable
                        color="cyan"
                        icon={<Icon name="file" size={12} />}
                        className={classNames(styles.docChip)}
                        closeIcon={
                          <span role="img" aria-label={t("chat.documentModeOff")}>
                            <Icon name="close" size={12} />
                          </span>
                        }
                        onClose={() => {
                          setIsDocumentMode(false);
                        }}
                      >
                        {t("chat.documentMode")}
                      </Tag>
                    ) : null}
                  </div>
                </div>
                <components.SendButton
                  aria-label={t("chat.send")}
                  data-action="send"
                  disabled={!canSend && !canHandOff}
                  icon={<Icon name="send" size={18} />}
                />
              </div>
            )}
          />
        </PromptLabel>
        {services.tools === undefined ? null : (
          <ToolDialog
            key={pickedTool?.name ?? "closed"}
            runner={services.tools}
            isHidden={researching !== undefined}
            quote={pickedTool}
            initialText={toolText}
            onAttach={(file) => {
              setFiles((current) => [
                ...current.filter((listed) => listed.name !== file.name),
                file,
              ]);
              senderRef.current?.focus();
            }}
            onClose={() => {
              setPickedTool(undefined);
              setIsToolsWanted(false);
            }}
          />
        )}
        <input
          ref={fileRef}
          type="file"
          accept={ATTACH_ACCEPT}
          hidden
          data-action="attach-file"
          onChange={(event) => {
            attach(event.target.files?.[0]);
            // The same file can be picked again after an edit.
            event.target.value = "";
          }}
        />
        {attachRefusal === undefined ? null : (
          <p className={composer.tooLong} role="status" data-attach-refused={attachRefusal}>
            {t(`chat.${attachRefusal}`, { size: String(ATTACH_MAX_BYTES / 1024) })}
          </p>
        )}
        {isTooLong ? (
          <p id="composer-too-long" className={composer.tooLong} role="status">
            {t("composer.tooLong", {
              over: String(promptByteLength(counted) - PROMPT_MAX_BYTES),
            })}
          </p>
        ) : null}
        {isWithdrawing ? (
          <p className={styles.hint} role="status" data-withdrawing="">
            {t("chat.withdrawing")}
          </p>
        ) : null}
        <div className={composer.info}>
          <PriceChip quote={quote} isDocument={isDocumentMode} />
          {state.balanceShannons === undefined ? null : (
            <BalanceLine shannons={state.balanceShannons} />
          )}
        </div>
      </div>
    </section>
  );
}
