import { describe, expect, it } from "vitest";
import {
  documentPrompt,
  isDocumentPrompt,
  shownPrompt,
  splitTitle,
} from "#src/shared/documents/document-prompt.ts";

describe("document prompts", () => {
  it("adds the instructions, shows only what was typed, and is recognised after a reload", () => {
    const sent = documentPrompt("  Viết báo cáo về Fiber  ");
    expect(isDocumentPrompt(sent)).toBe(true);
    expect(shownPrompt(sent)).toBe("Viết báo cáo về Fiber");
    expect(sent).toContain("Never say you cannot create files");
    expect(isDocumentPrompt("plain question")).toBe(false);
    expect(shownPrompt("plain question")).toBe("plain question");
  });

  it("takes the document's own title from its first heading", () => {
    expect(splitTitle("# **Báo cáo**\n\n## Phần 1\nnội dung")).toEqual({
      title: "Báo cáo",
      body: "## Phần 1\nnội dung",
    });
    expect(splitTitle("no title here")).toBeUndefined();
  });
});
