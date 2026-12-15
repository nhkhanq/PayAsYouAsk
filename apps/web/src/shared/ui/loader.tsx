import type { JSX } from "react";
import styles from "#src/shared/ui/loader.module.css";
import { classNames } from "#src/shared/lib/class-names.ts";

export function TypingDots({ className }: { readonly className?: string }): JSX.Element {
  return (
    <span className={classNames(styles.dots, className)} aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  );
}

export function Spinner({ size = 16 }: { readonly size?: number }): JSX.Element {
  return (
    <span className={styles.spinner} style={{ width: size, height: size }} aria-hidden="true" />
  );
}
