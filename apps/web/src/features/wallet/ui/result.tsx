import type { JSX, ReactNode } from "react";
import { classNames } from "#src/shared/lib/class-names.ts";
import styles from "#src/features/wallet/ui/wallet-screen.module.css";

export function formField(form: HTMLFormElement, name: string): string {
  const value = new FormData(form).get(name);
  return typeof value === "string" ? value : "";
}

export type Tone = "paid" | "refused" | "unknown" | "pending";

const TONE_CLASSES: Readonly<Record<Tone, string | undefined>> = {
  paid: styles.made,
  refused: styles.refused,
  unknown: styles.unknown,
  pending: styles.pending,
};

export function Result(props: {
  readonly tone: Tone;
  readonly "data-state": string;
  readonly "data-code"?: string;
  /** The transaction the result is about, kept out of the text so the message stays short. */
  readonly "data-tx"?: string;
  readonly children: ReactNode;
}): JSX.Element {
  const isAlert = props.tone === "refused" || props.tone === "unknown";
  return (
    <div
      className={classNames(styles.result, TONE_CLASSES[props.tone])}
      data-state={props["data-state"]}
      data-code={props["data-code"]}
      data-tx={props["data-tx"]}
      role={isAlert ? "alert" : "status"}
    >
      <p className={styles.resultText}>{props.children}</p>
    </div>
  );
}

const ADDRESS_HEAD_CHARS = 8;
const ADDRESS_TAIL_CHARS = 6;

// Enough to recognise the address the user typed, short enough for one line.
export function shortAddress(address: string): string {
  if (address.length <= ADDRESS_HEAD_CHARS + ADDRESS_TAIL_CHARS + 1) return address;
  return `${address.slice(0, ADDRESS_HEAD_CHARS)}…${address.slice(-ADDRESS_TAIL_CHARS)}`;
}
