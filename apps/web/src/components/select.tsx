import { useEffect, useId, useRef, useState } from "react";
import type { JSX, KeyboardEvent } from "react";
import styles from "#src/components/select.module.css";
import { Icon, type IconName } from "#src/components/icon.tsx";
import { classNames } from "#src/class-names.ts";

export type SelectOption = {
  readonly value: string;
  readonly label: string;
  readonly hint?: string;
};

type SelectProps = {
  readonly label: string;
  readonly value: string;
  readonly options: readonly SelectOption[];
  readonly onChange: (value: string) => void;
  readonly icon?: IconName;
  readonly isLabelShown?: boolean;
  readonly placement?: "up" | "down";
  readonly name?: string;
  /** A small chip that fits a toolbar row. */
  readonly isCompact?: boolean;
};

// A listbox of our own instead of the browser's select, keyboard first: arrows, Home, End,
// Enter, Escape and type-ahead.
export function Select(props: SelectProps): JSX.Element {
  const { options, value, onChange } = props;
  const id = useId();
  const labelId = `${id}-label`;
  const buttonId = `${id}-button`;
  const listId = `${id}-list`;
  const [isOpen, setIsOpen] = useState(false);
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const [active, setActive] = useState(selectedIndex);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const selected = options[selectedIndex];

  useEffect(() => {
    if (!isOpen) return;
    listRef.current?.focus();
    const onPointerDown = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [isOpen]);

  function open(): void {
    setActive(selectedIndex);
    setIsOpen(true);
  }

  function close(): void {
    setIsOpen(false);
    buttonRef.current?.focus();
  }

  function choose(index: number): void {
    const option = options[index];
    if (option !== undefined && option.value !== value) onChange(option.value);
    close();
  }

  function onButtonKey(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      open();
    }
  }

  function onListKey(event: KeyboardEvent<HTMLUListElement>): void {
    const last = options.length - 1;
    const move = ((): number | undefined => {
      switch (event.key) {
        case "ArrowDown":
          return Math.min(last, active + 1);
        case "ArrowUp":
          return Math.max(0, active - 1);
        case "Home":
          return 0;
        case "End":
          return last;
        default:
          return undefined;
      }
    })();
    if (move !== undefined) {
      event.preventDefault();
      setActive(move);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(active);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      setIsOpen(false);
    } else if (event.key.length === 1) {
      const typed = event.key.toLowerCase();
      const found = options.findIndex(
        (option, index) => index > active && option.label.toLowerCase().startsWith(typed),
      );
      const wrapped = options.findIndex((option) => option.label.toLowerCase().startsWith(typed));
      const next = found >= 0 ? found : wrapped;
      if (next >= 0) setActive(next);
    }
  }

  return (
    <div className={styles.root} ref={rootRef}>
      <span
        id={labelId}
        className={props.isLabelShown === true ? styles.label : styles.hiddenLabel}
      >
        {props.label}
      </span>
      <button
        ref={buttonRef}
        id={buttonId}
        type="button"
        name={props.name}
        className={classNames(styles.trigger, props.isCompact === true && styles.compact)}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listId}
        aria-labelledby={`${labelId} ${buttonId}`}
        onClick={() => {
          if (isOpen) close();
          else open();
        }}
        onKeyDown={onButtonKey}
      >
        {props.icon !== undefined && (
          <Icon name={props.icon} size={props.isCompact === true ? 14 : 16} />
        )}
        <span className={styles.value}>{selected?.label}</span>
        <Icon name="chevron" size={16} className={styles.chevron} />
      </button>
      <ul
        ref={listRef}
        id={listId}
        role="listbox"
        tabIndex={-1}
        hidden={!isOpen}
        aria-labelledby={labelId}
        aria-activedescendant={isOpen ? `${id}-option-${String(active)}` : undefined}
        className={classNames(styles.list, props.placement === "up" && styles.up)}
        onKeyDown={onListKey}
      >
        {options.map((option, index) => (
          <li
            key={option.value}
            id={`${id}-option-${String(index)}`}
            role="option"
            aria-selected={option.value === value}
            className={classNames(styles.option, index === active && styles.active)}
            onPointerEnter={() => {
              setActive(index);
            }}
            onClick={() => {
              choose(index);
            }}
          >
            <span className={styles.optionText}>
              <span>{option.label}</span>
              {option.hint !== undefined && <span className={styles.hint}>{option.hint}</span>}
            </span>
            {option.value === value && <Icon name="check" size={16} className={styles.check} />}
          </li>
        ))}
      </ul>
    </div>
  );
}
