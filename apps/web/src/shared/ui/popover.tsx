import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { JSX, ReactNode } from "react";
import styles from "#src/shared/ui/popover.module.css";
import { Icon, type IconName } from "#src/shared/ui/icon.tsx";
import { classNames } from "#src/shared/lib/class-names.ts";

type PopoverProps = {
  readonly label: string;
  readonly icon?: IconName;
  readonly isIconOnly?: boolean;
  readonly placement?: "up" | "down";
  readonly align?: "start" | "end";
  readonly children: ReactNode;
  readonly "data-receipt"?: string;
  /** Closes once a button inside is pressed, as a menu does. */
  readonly closesOnPick?: boolean;
};

const EDGE_PX = 12;

// A small card that opens from a button. Its content stays in the page while closed.
export function Popover(props: PopoverProps): JSX.Element {
  const panelId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!isOpen || panel === null) return;
    panel.style.translate = "";
    const box = panel.getBoundingClientRect();
    const right = document.documentElement.clientWidth - EDGE_PX;
    const shift = box.right > right ? right - box.right : 0;
    const offset = box.left + shift < EDGE_PX ? EDGE_PX - box.left : shift;
    if (offset !== 0) panel.style.translate = `${offset.toString()}px 0`;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      setIsOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [isOpen]);

  return (
    <div className={styles.root} ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className={classNames(styles.trigger, props.isIconOnly === true && styles.iconOnly)}
        aria-expanded={isOpen}
        aria-controls={panelId}
        aria-label={props.isIconOnly === true ? props.label : undefined}
        onClick={() => {
          setIsOpen((isShown) => !isShown);
        }}
      >
        {props.icon !== undefined && <Icon name={props.icon} size={15} />}
        {props.isIconOnly === true ? null : <span>{props.label}</span>}
      </button>
      <div
        ref={panelRef}
        id={panelId}
        className={classNames(
          styles.panel,
          props.placement === "up" && styles.up,
          props.align === "end" && styles.end,
        )}
        hidden={!isOpen}
        data-receipt={props["data-receipt"]}
        onClick={(event) => {
          if (props.closesOnPick === true && (event.target as Element).closest("button") !== null) {
            setIsOpen(false);
          }
        }}
      >
        {props.children}
      </div>
    </div>
  );
}
