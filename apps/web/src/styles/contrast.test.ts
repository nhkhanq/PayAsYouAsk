// eslint-disable-next-line no-restricted-imports -- a Node test that reads the stylesheet source
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const tokensCss = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

type Rgb = readonly [number, number, number];
type Theme = "light" | "dark";

const TEXT_RATIO = 4.5;
const NON_TEXT_RATIO = 3;

function hslToRgb(hue: number, saturation: number, lightness: number): Rgb {
  const s = saturation / 100;
  const l = lightness / 100;
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number): number => {
    const k = (n + hue / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [channel(0), channel(8), channel(4)];
}

function parseColor(value: string): Rgb {
  const hsl = /^hsl\((\d+(?:\.\d+)?) (\d+(?:\.\d+)?)% (\d+(?:\.\d+)?)%\)$/.exec(value);
  if (hsl) {
    return hslToRgb(Number(hsl[1]), Number(hsl[2]), Number(hsl[3]));
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex?.[1]) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  throw new Error(`Unsupported colour value: ${value}`);
}

function declarations(block: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of block.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    map.set(match[1] ?? "", (match[2] ?? "").trim());
  }
  return map;
}

function themeVariables(theme: Theme): Map<string, string> {
  const light = declarations(tokensCss.slice(0, tokensCss.indexOf("@media (prefers-color-scheme")));
  if (theme === "light") {
    return light;
  }
  const darkBlock = tokensCss.slice(tokensCss.indexOf("@media (prefers-color-scheme: dark)"));
  return new Map([...light, ...declarations(darkBlock)]);
}

function resolve(variables: ReadonlyMap<string, string>, name: string): Rgb {
  let value = variables.get(name);
  for (let depth = 0; value?.startsWith("var("); depth += 1) {
    if (depth > 8) {
      throw new Error(`Variable chain too deep at ${name}`);
    }
    value = variables.get(value.slice(4, -1));
  }
  if (value === undefined) {
    throw new Error(`Unknown token ${name}`);
  }
  return parseColor(value);
}

function luminance([r, g, b]: Rgb): number {
  const linear = (c: number): number => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

const TEXT_PAIRS = [
  ["--text", "--surface"],
  ["--text", "--surface-raised"],
  ["--text-muted", "--surface"],
  ["--text-muted", "--surface-raised"],
  ["--text-muted", "--surface-sunken"],
  ["--text-subtle", "--surface"],
  ["--link", "--surface"],
  ["--action-text", "--action"],
  ["--brand-tint-text", "--brand-tint"],
  ["--state-pending", "--state-pending-bg"],
  ["--state-unknown", "--state-unknown-bg"],
  ["--state-failed", "--state-failed-bg"],
] as const;

const NON_TEXT_PAIRS = [
  ["--focus-ring", "--surface"],
  ["--focus-ring", "--surface-raised"],
  ["--border-control", "--surface"],
  ["--border-control", "--surface-raised"],
] as const;

describe("contrast helper", () => {
  it("measures black on white as 21", () => {
    expect(contrastRatio([0, 0, 0], [1, 1, 1])).toBeCloseTo(21, 5);
  });

  it("measures a known weak grey pair below the text threshold", () => {
    const grey = parseColor("#949494");
    expect(contrastRatio(grey, [1, 1, 1])).toBeGreaterThanOrEqual(NON_TEXT_RATIO);
    expect(contrastRatio(grey, [1, 1, 1])).toBeLessThan(TEXT_RATIO);
  });
});

describe.each<Theme>(["light", "dark"])("%s theme contrast", (theme) => {
  const variables = themeVariables(theme);

  it.each(TEXT_PAIRS)("text %s on %s meets 4.5:1", (foreground, background) => {
    const ratio = contrastRatio(resolve(variables, foreground), resolve(variables, background));
    expect(ratio).toBeGreaterThanOrEqual(TEXT_RATIO);
  });

  it.each(NON_TEXT_PAIRS)("non-text %s on %s meets 3:1", (foreground, background) => {
    const ratio = contrastRatio(resolve(variables, foreground), resolve(variables, background));
    expect(ratio).toBeGreaterThanOrEqual(NON_TEXT_RATIO);
  });
});
