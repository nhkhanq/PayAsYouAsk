import { describe, expect, it } from "vitest";
import {
  ATTACH_MAX_BYTES,
  attachRefusalOf,
  splitAttachments,
  withAttachedFile,
} from "#src/features/chat/attach-file.ts";

describe("attachRefusalOf", () => {
  it("takes small text and code files", () => {
    expect(attachRefusalOf({ name: "notes.md", size: 100 })).toBeUndefined();
    expect(attachRefusalOf({ name: "Main.PY", size: 100 })).toBeUndefined();
  });

  it("refuses what is not text, and what no prompt could hold", () => {
    expect(attachRefusalOf({ name: "photo.png", size: 100 })).toBe("ATTACH_NOT_TEXT");
    expect(attachRefusalOf({ name: "README", size: 100 })).toBe("ATTACH_NOT_TEXT");
    expect(attachRefusalOf({ name: "big.txt", size: ATTACH_MAX_BYTES + 1 })).toBe(
      "ATTACH_TOO_LARGE",
    );
  });
});

describe("withAttachedFile", () => {
  it("adds the file below the prompt, named and fenced", () => {
    expect(withAttachedFile("Explain this", "a.js", "const a = 1;\n")).toBe(
      "Explain this\n\n[Attached file: a.js]\n```\nconst a = 1;\n```",
    );
  });

  it("starts with the file when the prompt is empty", () => {
    expect(withAttachedFile("  ", "a.txt", "hi")).toBe("[Attached file: a.txt]\n```\nhi\n```");
  });

  it("uses a fence the file's own backticks cannot close", () => {
    const attached = withAttachedFile("", "notes.md", "````js\nx\n````");
    expect(attached.startsWith("[Attached file: notes.md]\n`````\n")).toBe(true);
    expect(attached.endsWith("\n`````")).toBe(true);
  });
});

describe("splitAttachments", () => {
  it("gives back what was typed and the files, whatever they hold", () => {
    const sent = withAttachedFile(
      withAttachedFile("Compare these", "a.md", "````js\nx\n````"),
      "b.txt",
      "hello",
    );
    expect(splitAttachments(sent)).toEqual({
      text: "Compare these",
      files: [
        { name: "a.md", bytes: 13 },
        { name: "b.txt", bytes: 5 },
      ],
    });
  });

  it("leaves a message without files as it is", () => {
    expect(splitAttachments("Just a question")).toEqual({ text: "Just a question", files: [] });
  });
});
