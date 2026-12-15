import type { JSX } from "react";
import { Icon } from "#src/components/icon.tsx";
import styles from "#src/components/step-icon.module.css";

export type StepIconStatus = "wait" | "process" | "finish" | "error";

/**
 * The app's own mark for a step in a run: a check when paid, a cross when not, a pulsing dot while
 * it works, an empty ring while it waits. Drawn here so it sits centred on the line in every theme.
 */
export function StepIcon({ status }: { readonly status: StepIconStatus }): JSX.Element {
  return (
    <span className={styles.icon} data-status={status} aria-hidden="true">
      {status === "finish" ? <Icon name="check" size={14} /> : null}
      {status === "error" ? <Icon name="close" size={14} /> : null}
      {status === "process" ? <span className={styles.dot} /> : null}
    </span>
  );
}
