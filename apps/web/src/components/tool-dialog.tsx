import { formatCkb, formatUsdMicrosAsCents } from "@payasyouask/core";
import { Alert, Button, Flex, Input, Modal, Typography } from "antd";
import { useState } from "react";
import type { JSX } from "react";
import { classNames } from "#src/class-names.ts";
import { Icon } from "#src/components/icon.tsx";
import { MarkdownView } from "#src/components/markdown-view.tsx";
import { ReceiptButton } from "#src/components/receipt.tsx";
import styles from "#src/components/tool-dialog.module.css";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import { toolAttachment } from "#src/tools/tool-attachment.ts";
import type { ToolName, ToolQuote } from "#src/tools/tool-client.ts";
import { useToolRunState } from "#src/tools/page-tools.ts";
import type { ToolRunner, ToolStatus } from "#src/tools/tool-run.ts";

export const TOOL_KEYS: Readonly<Record<ToolName, { title: MessageKey; hint: MessageKey }>> = {
  "web-search": { title: "tools.search.title", hint: "tools.search.hint" },
  "fetch-page": { title: "tools.fetch.title", hint: "tools.fetch.hint" },
  "summarize-page": { title: "tools.summarize.title", hint: "tools.summarize.hint" },
  "ckb-price": { title: "tools.price.title", hint: "tools.price.hint" },
};

const STATUS_KEYS: Readonly<Record<Exclude<ToolStatus, "idle">, MessageKey>> = {
  asking: "tools.state.asking",
  paying: "tools.state.paying",
  unknown: "tools.state.unknown",
  "not-paid": "tools.state.notPaid",
  refused: "tools.state.refused",
  "price-changed": "tools.state.priceChanged",
  "limit-reached": "tools.state.limitReached",
  "no-funds": "tools.state.noFunds",
  running: "tools.state.running",
  "run-again": "tools.state.runAgain",
  "paid-refused": "tools.state.paidRefused",
  done: "tools.state.done",
};

const TONES: Readonly<
  Record<Exclude<ToolStatus, "idle">, "info" | "success" | "warning" | "error">
> = {
  asking: "info",
  paying: "info",
  running: "info",
  unknown: "warning",
  "run-again": "warning",
  "not-paid": "error",
  refused: "error",
  "price-changed": "error",
  "limit-reached": "error",
  "no-funds": "error",
  "paid-refused": "error",
  done: "success",
};

const NEEDS_URL: ReadonlySet<ToolName> = new Set<ToolName>(["fetch-page", "summarize-page"]);
const QUERY_MAX_CHARS = 500;
const URL_IN_TEXT = /https?:\/\/[^\s<>()"']+/i;

/** The first link in a message, for a tool that reads a page. */
export const urlIn = (text: string): string => URL_IN_TEXT.exec(text)?.[0] ?? "";

/** A message as a search: without its links. */
export function queryIn(text: string): string {
  return text.replace(URL_IN_TEXT, "").replace(/\s+/g, " ").trim().slice(0, QUERY_MAX_CHARS);
}

export function ToolDialog(props: {
  readonly runner: ToolRunner;
  readonly quote: ToolQuote | undefined;
  /** The message being written, read for a link or a search. */
  readonly initialText?: string;
  readonly onAttach: (file: { readonly name: string; readonly content: string }) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const state = useToolRunState(props.runner);
  const [url, setUrl] = useState(() => urlIn(props.initialText ?? ""));
  const [focus, setFocus] = useState("");
  const [query, setQuery] = useState(() => queryIn(props.initialText ?? ""));
  const { quote } = props;
  const tool = state.status === "idle" ? quote?.name : (state.tool ?? quote?.name);
  const keys = tool === undefined ? undefined : TOOL_KEYS[tool];
  const isBusy =
    state.status === "asking" || state.status === "paying" || state.status === "running";
  const isUnsettled = state.status === "unknown" || state.status === "run-again";
  const hasUrlInput = quote !== undefined && NEEDS_URL.has(quote.name);
  const hasQueryInput = quote?.name === "web-search";
  const canRun =
    quote !== undefined &&
    state.status === "idle" &&
    (!hasUrlInput || url.trim() !== "") &&
    (!hasQueryInput || query.trim() !== "");
  const preview =
    state.status === "done" && state.output !== undefined && state.tool !== undefined
      ? toolAttachment(state.tool, state.output).content
      : undefined;
  const close = (): void => {
    if (!isBusy) props.runner.reset();
    setUrl("");
    setFocus("");
    setQuery("");
    props.onClose();
  };
  const run = (): void => {
    if (quote === undefined || !canRun) return;
    const input: Record<string, string> = {};
    if (hasUrlInput) input.url = url.trim();
    if (hasQueryInput) input.query = query.trim();
    if (quote.name === "summarize-page" && focus.trim() !== "") input.focus = focus.trim();
    void props.runner.run(quote, input);
  };
  return (
    <Modal
      open={quote !== undefined || state.status !== "idle"}
      title={keys === undefined ? "" : t(keys.title)}
      footer={null}
      centered
      destroyOnHidden
      onCancel={close}
    >
      <div className={styles.body} data-tool={tool} data-state={state.status}>
        {keys === undefined ? null : (
          <Typography.Paragraph type="secondary">{t(keys.hint)}</Typography.Paragraph>
        )}
        {state.status === "idle" && hasUrlInput ? (
          <>
            <Input
              aria-label={t("tools.url")}
              placeholder={t("tools.urlPlaceholder")}
              inputMode="url"
              value={url}
              onChange={(event) => {
                setUrl(event.target.value);
              }}
              onPressEnter={run}
            />
            {quote.name === "summarize-page" ? (
              <Input
                aria-label={t("tools.focus")}
                placeholder={t("tools.focusPlaceholder")}
                maxLength={300}
                value={focus}
                onChange={(event) => {
                  setFocus(event.target.value);
                }}
              />
            ) : null}
          </>
        ) : null}
        {state.status === "idle" && hasQueryInput ? (
          <Input.TextArea
            aria-label={t("tools.query")}
            placeholder={t("tools.queryPlaceholder")}
            maxLength={QUERY_MAX_CHARS}
            autoSize={{ minRows: 2, maxRows: 5 }}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
        ) : null}
        {state.status === "idle" && quote !== undefined ? (
          <p className={styles.price} data-tool-price="">
            {t("tools.priceLine", {
              cents: formatUsdMicrosAsCents(quote.priceUsdMicros),
              ckb: formatCkb(quote.priceShannons),
              fee: formatCkb(quote.feeShannons),
            })}
          </p>
        ) : null}
        {state.status === "idle" ? null : (
          <Alert
            type={TONES[state.status]}
            showIcon
            title={t(STATUS_KEYS[state.status], {
              code: state.refusal ?? state.limit ?? "",
            })}
          />
        )}
        {preview === undefined ? null : (
          <div className={styles.preview} data-tool-preview="">
            <MarkdownView markdown={preview} />
          </div>
        )}
        <Flex gap={8} wrap align="center">
          {state.status === "idle" && quote !== undefined ? (
            <Button
              type="primary"
              disabled={!canRun}
              data-action="tool-run"
              icon={<Icon name="bolt" size={16} />}
              onClick={run}
            >
              {t("tools.run", { cents: formatUsdMicrosAsCents(quote.priceUsdMicros) })}
            </Button>
          ) : null}
          {isUnsettled ? (
            <Button
              icon={<Icon name="refresh" size={16} />}
              onClick={() => void props.runner.checkAgain()}
            >
              {t("chat.checkAgain")}
            </Button>
          ) : null}
          {state.status === "done" && state.output !== undefined && state.tool !== undefined ? (
            <Button
              type="primary"
              data-action="tool-attach"
              icon={<Icon name="upload" size={16} />}
              onClick={() => {
                if (state.output === undefined || state.tool === undefined) return;
                const made = toolAttachment(state.tool, state.output);
                props.onAttach({ name: made.fileName, content: made.content });
                close();
              }}
            >
              {t("tools.attach")}
            </Button>
          ) : null}
          {state.receipt === undefined ? null : <ReceiptButton receipt={state.receipt} />}
          <Button className={classNames(styles.close)} disabled={isBusy} onClick={close}>
            {t(isUnsettled ? "tools.closeLater" : "tools.close")}
          </Button>
        </Flex>
      </div>
    </Modal>
  );
}
