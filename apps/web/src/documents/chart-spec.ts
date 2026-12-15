// A chart an answer asks for in a ```chart block: JSON read strictly, so a model's mistake is shown as
// the plain block rather than as a wrong picture.

export type ChartKind = "bar" | "line";
export type ChartSeries = { readonly name: string; readonly values: readonly number[] };
export type ChartSpec = {
  readonly kind: ChartKind;
  readonly title: string;
  readonly labels: readonly string[];
  readonly series: readonly ChartSeries[];
};

export const CHART_MAX_LABELS = 60;
export const CHART_MAX_SERIES = 6;
const TEXT_MAX_CHARS = 80;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const shortText = (value: unknown): string | undefined =>
  typeof value === "string" ? value.trim().slice(0, TEXT_MAX_CHARS) : undefined;

function readSeries(value: unknown, length: number): ChartSeries | undefined {
  if (!isRecord(value) || !Array.isArray(value.values)) return undefined;
  const values = value.values as readonly unknown[];
  if (values.length !== length) return undefined;
  if (!values.every((item) => typeof item === "number" && Number.isFinite(item))) return undefined;
  return { name: shortText(value.name) ?? "", values: values as readonly number[] };
}

/** The chart in a ```chart block, or undefined when the block is not one this app can draw. */
export function readChartSpec(text: string): ChartSpec | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.labels) || !Array.isArray(parsed.series)) {
    return undefined;
  }
  const kind = parsed.type === "line" ? "line" : parsed.type === "bar" ? "bar" : undefined;
  if (kind === undefined) return undefined;
  const labels = (parsed.labels as readonly unknown[]).map(shortText);
  if (labels.length === 0 || labels.length > CHART_MAX_LABELS) return undefined;
  if (labels.some((label) => label === undefined)) return undefined;
  const rawSeries = parsed.series as readonly unknown[];
  if (rawSeries.length === 0 || rawSeries.length > CHART_MAX_SERIES) return undefined;
  const series = rawSeries.map((entry) => readSeries(entry, labels.length));
  if (series.some((entry) => entry === undefined)) return undefined;
  return {
    kind,
    title: shortText(parsed.title) ?? "",
    labels: labels.filter((label) => label !== undefined),
    series: series.filter((entry) => entry !== undefined),
  };
}

/** A round top for the value axis: 1, 2 or 5 times a power of ten, at or above the largest value. */
export function niceMax(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 5, 10].find((factor) => factor * power >= value) ?? 10;
  return step * power;
}

/** The value axis: from zero for bars; for lines, the values' own span with a little room. */
export function chartRange(spec: ChartSpec): { readonly min: number; readonly max: number } {
  const all = spec.series.flatMap((entry) => entry.values);
  const low = Math.min(...all);
  const high = Math.max(...all);
  if (spec.kind === "line") {
    const pad = high === low ? Math.abs(high) * 0.1 || 1 : (high - low) * 0.08;
    return { min: low - pad, max: high + pad };
  }
  const min = low < 0 ? -niceMax(-low) : 0;
  const max = high > 0 ? niceMax(high) : 0;
  return { min, max: max === min ? min + 1 : max };
}
