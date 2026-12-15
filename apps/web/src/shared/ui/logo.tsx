import { useId } from "react";
import type { CSSProperties, JSX } from "react";
import styles from "#src/shared/ui/logo.module.css";
import { classNames } from "#src/shared/lib/class-names.ts";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";

const BUBBLE =
  "M30 10C16.2 10 5 19.6 5 32c0 6.3 2.9 12 7.6 16.1L10.4 58l10.5-4.7c2.8.9 5.9 1.4 9.1 1.4 " +
  "13.8 0 25-9.6 25-22S43.8 10 30 10Z";
const SPARK = "M51 2c1.2 6 4 8.8 10 10-6 1.2-8.8 4-10 10-1.2-6-4-8.8-10-10 6-1.2 8.8-4 10-10Z";

// A four-point glint centred on (x, y): the small flashes around the spark.
function glint(x: number, y: number, r: number): string {
  return `M${String(x)} ${String(y - r)}Q${String(x)} ${String(y)} ${String(x + r)} ${String(y)}Q${String(x)} ${String(y)} ${String(x)} ${String(y + r)}Q${String(x)} ${String(y)} ${String(x - r)} ${String(y)}Q${String(x)} ${String(y)} ${String(x)} ${String(y - r)}Z`;
}

const GLINTS = [glint(61, 25, 3.4), glint(41, 3, 2.6), glint(63, 3.5, 2)];

export type MarkMood = "idle" | "blink" | "think";

/** The spark as a status light: lit while the wallet node runs, dim while it starts, dark when off. */
export type MarkLight = "on" | "busy" | "off";

const LIGHT_CLASSES: Readonly<Record<MarkLight, string | undefined>> = {
  on: undefined,
  busy: styles.lightBusy,
  off: styles.lightOff,
};

const MOOD_CLASSES: Readonly<Record<MarkMood, string | undefined>> = {
  idle: undefined,
  blink: styles.blink,
  think: styles.think,
};

export function LogoMark({
  size,
  mood = "idle",
  light = "on",
  hasSpark = false,
  className,
}: {
  readonly size?: number;
  readonly mood?: MarkMood;
  readonly light?: MarkLight;
  readonly hasSpark?: boolean;
  readonly className?: string | undefined;
}): JSX.Element {
  const gradient = `mark-${useId().replace(/:/g, "")}`;
  return (
    <svg
      className={classNames(styles.mark, MOOD_CLASSES[mood], LIGHT_CLASSES[light], className)}
      viewBox="0 0 64 64"
      width={size}
      height={size}
      style={
        size === undefined ? undefined : ({ "--mark-size": `${String(size)}px` } as CSSProperties)
      }
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradient} x1="8" y1="10" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="hsl(166 85% 64%)" />
          <stop offset="0.5" stopColor="hsl(196 95% 62%)" />
          <stop offset="1" stopColor="hsl(226 100% 70%)" />
        </linearGradient>
      </defs>
      <g className={styles.body}>
        <path fill={`url(#${gradient})`} d={BUBBLE} />
        <g className={styles.gaze}>
          <g className={styles.eyes}>
            <rect className={styles.eye} x="19" y="24" width="6.6" height="13" rx="3.3" />
            <rect className={styles.eye} x="33" y="24" width="6.6" height="13" rx="3.3" />
            <circle className={styles.shine} cx="23.6" cy="27.4" r="1.6" />
            <circle className={styles.shine} cx="37.6" cy="27.4" r="1.6" />
          </g>
        </g>
      </g>
      {hasSpark ? (
        <>
          <path className={styles.spark} strokeWidth="3" strokeLinejoin="round" d={SPARK} />
          {GLINTS.map((d) => (
            <path key={d} className={styles.glint} d={d} />
          ))}
        </>
      ) : null}
    </svg>
  );
}

export function Wordmark(): JSX.Element {
  return (
    <span className={styles.wordmark} translate="no">
      {BRAND_NAME.slice(0, -3)}
      <span className={styles.accent}>{BRAND_NAME.slice(-3)}</span>
    </span>
  );
}
