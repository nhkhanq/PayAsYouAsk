import { Button } from "antd";
import { useMemo, useState } from "react";
import type { JSX } from "react";
import { classNames } from "#src/shared/lib/class-names.ts";
import styles from "#src/features/developers/ui/code-block.module.css";
import { Icon } from "#src/shared/ui/icon.tsx";
import { highlight, type Language } from "#src/features/developers/highlight.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";

const COPIED_MS = 1500;

export function CopyButton({ text }: { readonly text: string }): JSX.Element {
  const { t } = useI18n();
  const [isCopied, setIsCopied] = useState(false);
  return (
    <Button
      type="text"
      size="small"
      className={classNames(styles.copy)}
      icon={<Icon name={isCopied ? "check" : "copy"} size={14} />}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setIsCopied(true);
          setTimeout(() => {
            setIsCopied(false);
          }, COPIED_MS);
        });
      }}
    >
      {t(isCopied ? "api.copied" : "api.copy")}
    </Button>
  );
}

type Sample = { readonly code: string; readonly language: Language };

function Code({ code, language }: Sample): JSX.Element {
  const tokens = useMemo(() => highlight(code, language), [code, language]);
  return (
    // Focusable, so a keyboard can scroll a long line.
    <pre className={styles.code} translate="no" tabIndex={0}>
      <code>
        {tokens.map((token, index) =>
          token.kind === "plain" ? (
            token.text
          ) : (
            <span key={index} className={styles[token.kind]}>
              {token.text}
            </span>
          ),
        )}
      </code>
    </pre>
  );
}

export function CodeBlock(
  props: Sample & {
    readonly label: string;
    readonly result?: Sample;
    readonly isLong?: boolean;
  },
): JSX.Element {
  const { t } = useI18n();
  const [isWhole, setIsWhole] = useState(props.isLong !== true);
  return (
    <figure className={styles.block}>
      <figcaption className={styles.bar}>
        <span className={styles.label} translate="no">
          {props.label}
        </span>
        <CopyButton text={props.code} />
      </figcaption>
      <div className={classNames(!isWhole && styles.start)}>
        <Code code={props.code} language={props.language} />
      </div>
      {isWhole ? null : (
        <div className={styles.more}>
          <Button
            size="small"
            shape="round"
            onClick={() => {
              setIsWhole(true);
            }}
          >
            {t("api.showLines", { count: String(props.code.split("\n").length) })}
          </Button>
        </div>
      )}
      {props.result === undefined ? null : (
        <div className={styles.result}>
          <span className={styles.resultLabel}>{t("api.response")}</span>
          <Code {...props.result} />
        </div>
      )}
    </figure>
  );
}
