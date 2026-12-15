import { Button } from "antd";
import { useMemo, useState } from "react";
import type { JSX } from "react";
import { classNames } from "#src/class-names.ts";
import styles from "#src/components/code-block.module.css";
import { Icon } from "#src/components/icon.tsx";
import { highlight, type Language } from "#src/developers/highlight.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";

const COPIED_MS = 1500;

export function CopyButton({ text }: { readonly text: string }): JSX.Element {
  const { t } = useI18n();
  const [isCopied, setIsCopied] = useState(false);
  return (
    <Button
      type="text"
      size="small"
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

export function CodeBlock(props: {
  readonly code: string;
  readonly language: Language;
  readonly label: string;
  readonly isResult?: boolean;
}): JSX.Element {
  const tokens = useMemo(() => highlight(props.code, props.language), [props.code, props.language]);
  return (
    <figure className={classNames(styles.block, props.isResult === true && styles.result)}>
      <figcaption className={styles.bar}>
        <span className={styles.label}>{props.label}</span>
        {props.isResult === true ? null : <CopyButton text={props.code} />}
      </figcaption>
      <pre className={styles.code} translate="no">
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
    </figure>
  );
}
