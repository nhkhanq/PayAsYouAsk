import { describe, expect, it } from "vitest";
import { chartRange, niceMax, readChartSpec } from "#src/shared/documents/chart-spec.ts";
import { parseMarkdown } from "#src/shared/documents/markdown-blocks.ts";

const BAR = JSON.stringify({
  type: "bar",
  title: "Fees",
  labels: ["Mon", "Tue"],
  series: [{ name: "CKB", values: [3, 7] }],
});

describe("readChartSpec", () => {
  it("reads a bar chart", () => {
    expect(readChartSpec(BAR)).toEqual({
      kind: "bar",
      title: "Fees",
      labels: ["Mon", "Tue"],
      series: [{ name: "CKB", values: [3, 7] }],
    });
  });

  it.each([
    ["not JSON", "{type: bar}"],
    ["an unknown type", BAR.replace('"bar"', '"pie"')],
    [
      "a value count that does not match the labels",
      BAR.replace("[3, 7]", "[3]").replace("[3,7]", "[3]"),
    ],
    ["a value that is not a number", BAR.replace("[3,7]", '[3,"7"]')],
    ["no series", JSON.stringify({ type: "line", labels: ["a"], series: [] })],
    ["no labels", JSON.stringify({ type: "line", labels: [], series: [{ values: [] }] })],
  ])("refuses %s, so the block is shown as text", (_, text) => {
    expect(readChartSpec(text)).toBeUndefined();
  });
});

describe("chart axis", () => {
  it("rounds the top of a bar axis up to 1, 2 or 5 times a power of ten, from zero", () => {
    expect(niceMax(7)).toBe(10);
    expect(niceMax(130)).toBe(200);
    expect(niceMax(0.0042)).toBeCloseTo(0.005);
    const spec = readChartSpec(BAR);
    if (spec === undefined) throw new Error("no chart");
    expect(chartRange(spec)).toEqual({ min: 0, max: 10 });
  });

  it("fits a line to its own values, so small moves stay visible", () => {
    const spec = readChartSpec(
      JSON.stringify({ type: "line", labels: ["a", "b"], series: [{ values: [100, 110] }] }),
    );
    if (spec === undefined) throw new Error("no chart");
    const { min, max } = chartRange(spec);
    expect(min).toBeGreaterThan(90);
    expect(max).toBeLessThan(120);
  });
});

describe("fenced blocks keep their language", () => {
  it("marks a ```chart block", () => {
    expect(parseMarkdown("```chart\n{}\n```")).toEqual([
      { kind: "code", text: "{}", language: "chart" },
    ]);
    expect(parseMarkdown("```\nplain\n```")).toEqual([{ kind: "code", text: "plain" }]);
  });
});
