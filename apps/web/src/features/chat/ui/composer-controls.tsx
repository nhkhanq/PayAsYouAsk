import { formatCkb, formatUsdMicrosAsCents } from "@payasyouask/core";
import { Button, Select, Tag } from "antd";
import type { JSX } from "react";
import { documentQuoteOf, type QuoteView } from "#src/shared/api/quote-view.ts";
import { type AttachedFile, splitAttachments } from "#src/features/chat/attach-file.ts";
import { AUTO_MODEL } from "#src/shared/api/service-client.ts";
import { classNames } from "#src/shared/lib/class-names.ts";
import { Icon } from "#src/shared/ui/icon.tsx";
import { Spinner } from "#src/shared/ui/loader.tsx";
import { Popover } from "#src/shared/ui/popover.tsx";
import {
  isAgentPrompt,
  isDocumentPrompt,
  shownPrompt,
} from "#src/shared/documents/document-prompt.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import composer from "#src/shared/ui/composer.module.css";
import styles from "#src/features/chat/ui/chat-screen.module.css";
import type { ResearchSkill } from "#src/features/tools/auto-research.ts";
import type { ToolQuote } from "#src/features/tools/tool-client.ts";
import { SKILL_KEYS } from "#src/features/workspaces/skill-keys.ts";
import { PERSONAL_ID, type Workspace } from "#src/features/workspaces/workspace.ts";
import { useOpenWorkspace } from "#src/features/chat/ui/use-open-workspace.ts";

const QUOTE_KEYS: Readonly<Record<Exclude<QuoteView["kind"], "ready">, MessageKey>> = {
  loading: "chat.priceLoading",
  unavailable: "chat.priceUnavailable",
  "not-configured": "chat.notConfigured",
};

export function PriceChip({
  quote,
  isDocument = false,
}: {
  readonly quote: QuoteView;
  readonly isDocument?: boolean;
}): JSX.Element {
  const { t } = useI18n();
  if (quote.kind !== "ready") {
    return (
      <p
        className={classNames(composer.price, quote.kind !== "loading" && composer.priceOff)}
        data-state={quote.kind}
      >
        {quote.kind === "loading" && <Spinner size={12} />}
        {t(QUOTE_KEYS[quote.kind])}
      </p>
    );
  }
  const isAuto = quote.model === AUTO_MODEL;
  const document = isDocument ? documentQuoteOf(quote) : undefined;
  const shown = document ?? quote.quote;
  const cents = formatUsdMicrosAsCents(shown.priceUsdMicros);
  const short = (): string => {
    if (document !== undefined) {
      return t(isAuto ? "chat.priceAutoDocumentShort" : "chat.priceDocumentShort", { cents });
    }
    return t(isAuto ? "chat.priceAutoShort" : "chat.priceShort", { cents });
  };
  const details = {
    model: quote.model,
    cents,
    ckb: formatCkb(shown.priceShannons),
    fee: formatCkb(shown.feeShannons),
  };
  return (
    <div
      className={composer.price}
      data-state="ready"
      data-document={document === undefined ? undefined : ""}
    >
      <span className={composer.priceValue}>{short()}</span>
      <span className={composer.priceCompact} aria-hidden="true">
        {t("chat.priceCompact", { cents })}
      </span>
      <Popover label={t("chat.priceInfo")} icon="info" isIconOnly placement="up">
        <p>{t(isAuto ? "chat.priceAuto" : "chat.price", details)}</p>
        {document === undefined ? null : <p>{t("chat.priceDocument", details)}</p>}
        {quote.isSimulated ? (
          <span className={composer.tag}>{t("chat.priceSimulated")}</span>
        ) : null}
      </Popover>
    </div>
  );
}

export function PromptTags({
  prompt,
  workspace,
}: {
  readonly prompt: string;
  readonly workspace: Workspace | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const attached = splitAttachments(shownPrompt(prompt));
  return (
    <>
      {workspace === undefined ? null : (
        <Tag className={classNames(styles.bubbleTag)} data-workspace-tag={workspace.id}>
          {workspace.name}
        </Tag>
      )}
      {isDocumentPrompt(prompt) ? (
        <Tag className={classNames(styles.bubbleTag)} icon={<Icon name="file" size={12} />}>
          {t("chat.documentTag")}
        </Tag>
      ) : null}
      {isAgentPrompt(prompt) ? (
        <Tag className={classNames(styles.bubbleTag)} icon={<Icon name="bolt" size={12} />}>
          {t("chat.agentTag")}
        </Tag>
      ) : null}
      {attached.text}
      {attached.files.length === 0 ? null : (
        <span className={styles.bubbleFiles}>
          {attached.files.map((file) => (
            <FileChip key={file.name} file={file} />
          ))}
        </span>
      )}
    </>
  );
}

/** An attached file as a chip: its name and size; removable while still in the composer. */
export function FileChip(props: {
  readonly file: AttachedFile;
  readonly onRemove?: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const { file, onRemove } = props;
  const size =
    file.bytes < 1024 ? `${String(file.bytes)} B` : `${(file.bytes / 1024).toFixed(1)} KB`;
  return (
    <span className={styles.fileChip} data-file-chip="">
      <Icon name="file" size={16} />
      <span className={styles.fileName}>{file.name}</span>
      <span className={styles.fileSize}>{size}</span>
      {onRemove === undefined ? null : (
        <button
          type="button"
          className={styles.fileRemove}
          aria-label={t("chat.removeFile", { name: file.name })}
          onClick={onRemove}
        >
          <Icon name="close" size={12} />
        </button>
      )}
    </span>
  );
}

export function ModeSelect({
  opened,
  own,
}: {
  readonly opened: Workspace;
  readonly own: readonly Workspace[];
}): JSX.Element | null {
  const { t } = useI18n();
  const open = useOpenWorkspace();
  if (own.length === 0) return null;
  return (
    <Select
      variant="borderless"
      size="small"
      className={classNames(styles.mode)}
      aria-label={t("chat.mode")}
      data-action="chat-mode"
      value={opened.id}
      popupMatchSelectWidth={false}
      suffix={<Icon name="chevron" size={14} />}
      options={[
        {
          value: PERSONAL_ID,
          label: (
            <span className={styles.modeOption}>
              <Icon name="chat" size={14} />
              {t("chat.modeGeneral")}
            </span>
          ),
        },
        ...own.map((workspace) => ({
          value: workspace.id,
          label: <span className={styles.modeOption}>{workspace.name}</span>,
        })),
      ]}
      onChange={(id: string) => {
        if (id !== opened.id) open(id);
      }}
    />
  );
}

export const hostOfUrl = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    // Converted to an outcome: shown as "the page" when the link does not parse.
    return "the page";
  }
};

/** The skills a question can be researched with before it is sent; each is switched on or off. */
export function SkillBar({
  skills,
  quotes,
  isOn,
  isDisabled,
  onToggle,
}: {
  readonly skills: readonly ResearchSkill[];
  readonly quotes: readonly ToolQuote[] | undefined;
  readonly isOn: (skill: ResearchSkill) => boolean;
  readonly isDisabled: boolean;
  readonly onToggle: (skill: ResearchSkill) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <ul className={styles.skillBar} aria-label={t("chat.skills")} data-skill-bar="">
      {skills.map((skill) => {
        const listed = quotes?.find((entry) => entry.name === skill);
        const isMissing = quotes !== undefined && listed === undefined;
        return (
          <li key={skill}>
            <Button
              size="small"
              shape="round"
              className={classNames(styles.skillButton, isOn(skill) && styles.skillOn)}
              data-skill={skill}
              aria-pressed={isOn(skill)}
              disabled={isDisabled || isMissing}
              title={t(isMissing ? "chat.skillMissing" : SKILL_KEYS[skill].hint)}
              onClick={() => {
                onToggle(skill);
              }}
            >
              {isOn(skill) ? <Icon name="check" size={14} /> : null}
              {t(SKILL_KEYS[skill].label)}
              {listed === undefined ? null : (
                <span className={styles.skillPrice}>
                  {t("chat.priceShort", { cents: formatUsdMicrosAsCents(listed.priceUsdMicros) })}
                </span>
              )}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

export function ModelSelect({
  quote,
  onChange,
}: {
  readonly quote: Extract<QuoteView, { kind: "ready" }>;
  readonly onChange: (model: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <Select
      variant="borderless"
      size="small"
      className={classNames(composer.model)}
      aria-label={t("chat.model")}
      value={quote.model}
      popupMatchSelectWidth={false}
      suffix={<Icon name="chevron" size={14} />}
      options={quote.quotes.map((listed) => ({
        value: listed.model,
        label: listed.model === AUTO_MODEL ? t("chat.auto") : listed.model,
        hint:
          listed.model === AUTO_MODEL
            ? t("chat.autoHint", { cents: formatUsdMicrosAsCents(listed.priceUsdMicros) })
            : t("chat.priceShort", { cents: formatUsdMicrosAsCents(listed.priceUsdMicros) }),
      }))}
      optionRender={(option) => (
        <span className={composer.modelOption}>
          <span>{option.data.label}</span>
          <small>{option.data.hint}</small>
        </span>
      )}
      onChange={onChange}
    />
  );
}
