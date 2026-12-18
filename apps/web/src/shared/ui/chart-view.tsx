import type { JSX } from "react";
import styles from "#src/shared/ui/chart-view.module.css";
import { chartRange, type ChartSpec } from "#src/shared/documents/chart-spec.ts";

const WIDTH = 640;
const HEIGHT = 280;
const PAD = { top: 16, right: 16, bottom: 36, left: 56 } as const;
const TICKS = 4;
const MAX_X_LABELS = 8;

const plotWidth = WIDTH - PAD.left - PAD.right;
const plotHeight = HEIGHT - PAD.top - PAD.bottom;

const number = new Intl.NumberFormat("en", { maximumSignificantDigits: 4, notation: "compact" });

const format = (value: number): string => number.format(value);

const ANCHOR_END = "end";
const ANCHOR_MIDDLE = "middle";
const BASELINE_SHIFT = "0.32em";

const shortLabel = (label: string): string =>
  label.length > 12 ? `${label.slice(0, 11)}…` : label;

const pointLabel = (series: string, label: string | undefined, value: number): string =>
  `${series === "" ? "" : `${series}, `}${label ?? ""}: ${format(value)}`;

function seriesClass(at: number): string {
  return styles[`s${String(at % 6)}`] ?? "";
}

export function ChartView({ spec }: { readonly spec: ChartSpec }): JSX.Element {
  const { min, max } = chartRange(spec);
  const y = (value: number): number => PAD.top + plotHeight * (1 - (value - min) / (max - min));
  const count = spec.labels.length;
  const slot = plotWidth / count;
  const xCenter = (at: number): number =>
    spec.kind === "line" && count > 1
      ? PAD.left + (plotWidth * at) / (count - 1)
      : PAD.left + slot * (at + 0.5);
  const every = Math.ceil(count / MAX_X_LABELS);
  const ticks = Array.from({ length: TICKS + 1 }, (_, at) => min + ((max - min) * at) / TICKS);
  const groupWidth = slot * 0.72;
  const barWidth = groupWidth / spec.series.length;
  const zero = y(Math.max(min, Math.min(0, max)));
  const hasLegend = spec.series.length > 1 || spec.series[0]?.name !== "";
  return (
    <figure className={styles.chart} data-chart={spec.kind}>
      {spec.title === "" ? null : <figcaption className={styles.title}>{spec.title}</figcaption>}
      <svg
        className={styles.svg}
        viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
        role="img"
        aria-label={spec.title}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              className={styles.grid}
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={y(tick)}
              y2={y(tick)}
            />
            <text
              className={styles.axis}
              x={PAD.left - 8}
              y={y(tick)}
              textAnchor={ANCHOR_END}
              dy={BASELINE_SHIFT}
            >
              {format(tick)}
            </text>
          </g>
        ))}
        {spec.labels.map((label, at) =>
          at % every === 0 ? (
            <text
              key={label + String(at)}
              className={styles.axis}
              x={xCenter(at)}
              y={HEIGHT - PAD.bottom + 18}
              textAnchor={ANCHOR_MIDDLE}
            >
              {shortLabel(label)}
            </text>
          ) : null,
        )}
        {spec.kind === "bar"
          ? spec.series.map((entry, seriesAt) =>
              entry.values.map((value, at) => {
                const top = Math.min(y(value), zero);
                return (
                  <rect
                    key={`${String(seriesAt)}-${String(at)}`}
                    className={seriesClass(seriesAt)}
                    x={xCenter(at) - groupWidth / 2 + barWidth * seriesAt}
                    y={top}
                    width={Math.max(1, barWidth - 2)}
                    height={Math.max(1, Math.abs(y(value) - zero))}
                    rx={3}
                  >
                    <title>{pointLabel(entry.name, spec.labels[at], value)}</title>
                  </rect>
                );
              }),
            )
          : spec.series.map((entry, seriesAt) => (
              <g key={seriesAt} className={seriesClass(seriesAt)}>
                <polyline
                  className={styles.line}
                  points={entry.values
                    .map((value, at) => `${String(xCenter(at))},${String(y(value))}`)
                    .join(" ")}
                />
                {count <= 31
                  ? entry.values.map((value, at) => (
                      <circle key={at} cx={xCenter(at)} cy={y(value)} r={3}>
                        <title>{pointLabel(entry.name, spec.labels[at], value)}</title>
                      </circle>
                    ))
                  : null}
              </g>
            ))}
      </svg>
      {hasLegend ? (
        <ul className={styles.legend}>
          {spec.series.map((entry, at) => (
            <li key={at} className={seriesClass(at)}>
              <span className={styles.swatch} aria-hidden="true" />
              {entry.name}
            </li>
          ))}
        </ul>
      ) : null}
    </figure>
  );
}
