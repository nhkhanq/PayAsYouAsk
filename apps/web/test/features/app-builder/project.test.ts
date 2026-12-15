import { describe, expect, it } from "vitest";
import {
  applyChanges,
  formatFiles,
  MAX_PROJECT_FILES,
  normalizePath,
  parseFileBlocks,
  projectBytes,
} from "#src/features/app-builder/project.ts";

describe("normalizePath", () => {
  it("keeps plain relative paths of the file kinds a project holds", () => {
    expect(normalizePath("index.html")).toBe("index.html");
    expect(normalizePath("./src/game.js")).toBe("src/game.js");
    expect(normalizePath("/style.css")).toBe("style.css");
    expect(normalizePath(" package.json ")).toBe("package.json");
    expect(normalizePath("icons/logo.svg")).toBe("icons/logo.svg");
  });

  it("refuses paths that climb out, hide, or name a kind it cannot run", () => {
    for (const path of [
      "../secret.js",
      "src/../../x.js",
      ".env",
      "src/.hidden.js",
      "photo.png",
      "run.sh",
      "a b.js",
      "",
      `${"a".repeat(120)}.js`,
      "C:/x.js",
    ]) {
      expect(normalizePath(path)).toBeUndefined();
    }
  });
});

describe("parseFileBlocks", () => {
  it("opens a file on a start marker that lost its closing dashes", () => {
    const parsed = parseFileBlocks("--- FILE: index.html\n<p>1</p>\n--- END FILE ---");
    expect(parsed.changes).toEqual([{ kind: "write", path: "index.html", content: "<p>1</p>\n" }]);
  });

  it("closes a file on an end marker that lost its trailing dashes", () => {
    const parsed = parseFileBlocks(
      "--- FILE: a.js ---\nconst a = 1;\n--- END FILE ---\n--- FILE: b.js ---\nconst b = 2;\n--- END FILE",
    );
    expect(parsed.isComplete).toBe(true);
    expect(parsed.changes.map((change) => change.path)).toEqual(["a.js", "b.js"]);
  });

  it("reads each whole file and a deletion, and keeps the words around them as notes", () => {
    const parsed = parseFileBlocks(
      [
        "Here is the app.",
        "--- FILE: index.html ---",
        "<h1>Hi</h1>",
        "--- END FILE ---",
        "--- FILE: ./main.js ---",
        "console.log(1);",
        "",
        "--- END FILE ---",
        "--- DELETE: old.js ---",
        "Enjoy.",
      ].join("\n"),
    );
    expect(parsed.changes).toEqual([
      { kind: "write", path: "index.html", content: "<h1>Hi</h1>\n" },
      { kind: "write", path: "main.js", content: "console.log(1);\n\n" },
      { kind: "delete", path: "old.js" },
    ]);
    expect(parsed.isComplete).toBe(true);
    expect(parsed.notes).toBe("Here is the app.\nEnjoy.");
    expect(parsed.rejected).toEqual([]);
  });

  it("drops a file the answer was cut in, and says the answer is not complete", () => {
    const parsed = parseFileBlocks(
      ["--- FILE: a.js ---", "ok();", "--- END FILE ---", "--- FILE: b.js ---", "half("].join("\n"),
    );
    expect(parsed.changes).toEqual([{ kind: "write", path: "a.js", content: "ok();\n" }]);
    expect(parsed.isComplete).toBe(false);
    expect(parsed.partial).toEqual({ path: "b.js", content: "half(" });
  });

  it("strips a code fence wrapped around a file's content, and tolerates loose markers", () => {
    const parsed = parseFileBlocks(
      [
        "```",
        "---FILE: style.css---",
        "```css",
        "body { margin: 0; }",
        "```",
        "--- END FILE: style.css ---",
        "```",
      ].join("\n"),
    );
    expect(parsed.changes).toEqual([
      { kind: "write", path: "style.css", content: "body { margin: 0; }\n" },
    ]);
  });

  it("names the paths it refused instead of writing them", () => {
    const parsed = parseFileBlocks(
      ["--- FILE: ../escape.js ---", "x", "--- END FILE ---"].join("\n"),
    );
    expect(parsed.changes).toEqual([]);
    expect(parsed.rejected).toEqual(["../escape.js"]);
  });
});

describe("applyChanges", () => {
  it("writes and deletes files, leaving the input untouched", () => {
    const before = { "index.html": "a", "old.js": "b" };
    const { files, refused } = applyChanges(before, [
      { kind: "write", path: "index.html", content: "new" },
      { kind: "write", path: "main.js", content: "c" },
      { kind: "delete", path: "old.js" },
    ]);
    expect(files).toEqual({ "index.html": "new", "main.js": "c" });
    expect(before).toEqual({ "index.html": "a", "old.js": "b" });
    expect(refused).toEqual([]);
  });

  it("refuses a new file past the file cap, and a change past the size cap", () => {
    const full = Object.fromEntries(
      Array.from({ length: MAX_PROJECT_FILES }, (_, index) => [`f${String(index)}.js`, "x"]),
    );
    const more = applyChanges(full, [{ kind: "write", path: "extra.js", content: "y" }]);
    expect(more.refused).toEqual(["extra.js"]);
    expect(Object.keys(more.files)).toHaveLength(MAX_PROJECT_FILES);
    const huge = applyChanges({}, [
      { kind: "write", path: "big.js", content: "x".repeat(300_000) },
    ]);
    expect(huge.refused).toEqual(["big.js"]);
    expect(huge.files).toEqual({});
  });
});

describe("formatFiles", () => {
  it("writes files back in the format they are read from, index.html first", () => {
    const text = formatFiles({ "main.js": "go();\n", "index.html": "<p>x</p>" });
    expect(text.indexOf("index.html")).toBeLessThan(text.indexOf("main.js"));
    expect(parseFileBlocks(text).changes).toEqual([
      { kind: "write", path: "index.html", content: "<p>x</p>\n" },
      { kind: "write", path: "main.js", content: "go();\n" },
    ]);
  });

  it("counts a project's size in UTF-8 bytes", () => {
    expect(projectBytes({ "a.js": "ab", "b.js": "ệ" })).toBe(5);
  });
});
