import { Button } from "antd";
import { useState } from "react";
import type { JSX } from "react";
import { buildDocx } from "#src/shared/documents/docx-export.ts";
import { fileNameOf, parseMarkdown } from "#src/shared/documents/markdown-blocks.ts";
import { printDocument } from "#src/shared/documents/print-export.ts";
import styles from "#src/shared/ui/document-downloads.module.css";
import { Icon } from "#src/shared/ui/icon.tsx";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";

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

export function DocumentDownloads(props: {
  readonly title: string;
  readonly markdown: string;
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
      <Button
        shape="round"
        icon={<Icon name="file" size={14} />}
        loading={state === "building"}
        onClick={() => {
          setState("building");
          buildDocx(input()).then(
            (blob) => {
              saveBlob(blob, fileNameOf(props.title, "docx"));
              setState("idle");
            },
            () => {
              setState("failed");
            },
          );
        }}
      >
        {t(state === "building" ? "document.building" : "document.word")}
      </Button>
      <Button
        shape="round"
        icon={<Icon name="file" size={14} />}
        onClick={() => {
          printDocument(input());
        }}
      >
        {t("document.pdf")}
      </Button>
      {state === "failed" ? (
        <span className={styles.failed} role="alert">
          {t("document.failed")}
        </span>
      ) : null}
    </span>
  );
}
