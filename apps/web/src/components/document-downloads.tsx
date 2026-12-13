import { useState } from "react";
import type { JSX } from "react";
import { buildDocx } from "#src/documents/docx-export.ts";
import { fileNameOf, parseMarkdown } from "#src/documents/markdown-blocks.ts";
import { printDocument } from "#src/documents/print-export.ts";
import { classNames } from "#src/class-names.ts";
import styles from "#src/components/document-downloads.module.css";
import { Icon } from "#src/components/icon.tsx";
import { useI18n } from "#src/i18n/i18n-context.tsx";

function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

/** Turns an answer that was already paid for into a Word or PDF file, on this device, for free. */
export function DocumentDownloads(props: {
  readonly title: string;
  readonly markdown: string;
  /** Without borders, for the row of small actions under an answer. */
  readonly isQuiet?: boolean;
}): JSX.Element {
  const { t, locale } = useI18n();
  const [state, setState] = useState<"idle" | "building" | "failed">("idle");
  const input = () => ({
    title: props.title,
    subtitle: new Date().toLocaleDateString(locale),
    blocks: parseMarkdown(props.markdown),
  });
  return (
    <span className={styles.root} data-document-downloads="">
      <button
        type="button"
        className={classNames(styles.button, props.isQuiet === true && styles.quiet)}
        disabled={state === "building"}
        onClick={() => {
          setState("building");
          buildDocx(input()).then(
            (blob) => {
              saveBlob(blob, fileNameOf(props.title, "docx"));
              setState("idle");
            },
            () => {
              // Converted to a message: the answer itself is still on screen.
              setState("failed");
            },
          );
        }}
      >
        <Icon name="file" size={14} />
        {t(state === "building" ? "document.building" : "document.word")}
      </button>
      <button
        type="button"
        className={classNames(styles.button, props.isQuiet === true && styles.quiet)}
        onClick={() => {
          printDocument(input());
        }}
      >
        <Icon name="file" size={14} />
        {t("document.pdf")}
      </button>
      {state === "failed" ? (
        <span className={styles.failed} role="alert">
          {t("document.failed")}
        </span>
      ) : null}
    </span>
  );
}
