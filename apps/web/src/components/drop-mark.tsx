import type { JSX } from "react";
import styles from "#src/components/drop-mark.module.css";

export function DropMark(): JSX.Element {
  return (
    <svg className={styles.mark} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path
        className={styles.drop}
        d="M32 5C26 14 13 28 13 40a19 19 0 0 0 38 0C51 28 38 14 32 5Z"
      />
      <path className={styles.highlight} d="M22 41a10 10 0 0 0 8 9" />
    </svg>
  );
}
