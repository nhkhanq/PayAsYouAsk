import type { JSX } from "react";
import { classNames } from "#src/shared/lib/class-names.ts";
import { ChartView } from "#src/shared/ui/chart-view.tsx";
import styles from "#src/shared/ui/markdown-view.module.css";
import { readChartSpec } from "#src/shared/documents/chart-spec.ts";
import { parseMarkdown, type Block, type Inline } from "#src/shared/documents/markdown-blocks.ts";

function Inlines({ inlines }: { readonly inlines: readonly Inline[] }): JSX.Element {
  return (
    <>
      {inlines.map((inline, at) => {
        let node: JSX.Element | string = inline.text;
        if (inline.code === true) node = <code className={styles.code}>{node}</code>;
        if (inline.italic === true) node = <em>{node}</em>;
        if (inline.bold === true) node = <strong>{node}</strong>;
        return <span key={at}>{node}</span>;
      })}
    </>
  );
}

function BlockView({ block }: { readonly block: Block }): JSX.Element {
  switch (block.kind) {
    case "heading": {
      const Tag = block.level === 1 ? "h3" : block.level === 2 ? "h4" : "h5";
      return (
        <Tag className={styles.heading} data-level={block.level}>
          <Inlines inlines={block.inlines} />
        </Tag>
      );
    }
    case "paragraph":
      return (
        <p>
          <Inlines inlines={block.inlines} />
        </p>
      );
    case "list": {
      const Tag = block.isOrdered ? "ol" : "ul";
      return (
        <Tag className={styles.list}>
          {block.items.map((item, at) => (
            <li key={at}>
              <Inlines inlines={item} />
            </li>
          ))}
        </Tag>
      );
    }
    case "table":
      return (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                {block.header.map((cell, at) => (
                  <th key={at}>
                    <Inlines inlines={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowAt) => (
                <tr key={rowAt}>
                  {row.map((cell, at) => (
                    <td key={at}>
                      <Inlines inlines={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "code": {
      const chart = block.language === "chart" ? readChartSpec(block.text) : undefined;
      return chart === undefined ? (
        <pre className={styles.pre}>{block.text}</pre>
      ) : (
        <ChartView spec={chart} />
      );
    }
    case "rule":
      return <hr className={styles.rule} />;
  }
}

/** An answer's Markdown as text on the page: React escapes every word, so it never adds markup. */
export function MarkdownView({
  markdown,
  className,
}: {
  readonly markdown: string;
  readonly className?: string | undefined;
}): JSX.Element {
  return (
    <div className={classNames(styles.root, className)}>
      {parseMarkdown(markdown).map((block, at) => (
        <BlockView key={at} block={block} />
      ))}
    </div>
  );
}
