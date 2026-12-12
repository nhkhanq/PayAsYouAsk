import { useEffect, useRef } from "react";
import type { JSX, KeyboardEvent, ReactNode, RefObject, SubmitEvent } from "react";
import styles from "#src/components/composer.module.css";
import { Icon, type IconName } from "#src/components/icon.tsx";

type ComposerProps = {
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly canSend: boolean;
  readonly sendLabel: string;
  readonly sendIcon?: IconName;
  readonly children?: ReactNode;
  readonly textareaRef?: RefObject<HTMLTextAreaElement | null>;
};

const MAX_HEIGHT_PX = 220;

// Enter sends where there is a keyboard and a mouse; on touch screens Enter is a new line.
function sendsOnEnter(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
}

export function Composer(props: ComposerProps): JSX.Element {
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const ref = props.textareaRef ?? ownRef;

  useEffect(() => {
    const area = ref.current;
    if (area === null) return;
    area.style.height = "auto";
    area.style.height = `${String(Math.min(area.scrollHeight, MAX_HEIGHT_PX))}px`;
  }, [props.value, ref]);

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    if (!sendsOnEnter()) return;
    event.preventDefault();
    if (props.canSend) props.onSubmit();
  }

  return (
    <form
      className={styles.composer}
      onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (props.canSend) props.onSubmit();
      }}
    >
      <textarea
        ref={ref}
        className={styles.input}
        name="prompt"
        rows={1}
        aria-label={props.label}
        placeholder={props.placeholder}
        value={props.value}
        onChange={(event) => {
          props.onChange(event.target.value);
        }}
        onKeyDown={onKeyDown}
      />
      <div className={styles.toolbar}>
        <div className={styles.tools}>{props.children}</div>
        <button
          type="submit"
          className={styles.send}
          aria-label={props.sendLabel}
          disabled={!props.canSend}
        >
          <Icon name={props.sendIcon ?? "send"} size={20} />
        </button>
      </div>
    </form>
  );
}
