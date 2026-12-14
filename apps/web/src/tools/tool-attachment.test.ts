import { promptByteLength } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import { CUT_NOTE, PAGE_TEXT_MAX_BYTES, toolAttachment } from "#src/tools/tool-attachment.ts";

describe("tool results as attachments", () => {
  it("cuts a long page so a message still has room", () => {
    const made = toolAttachment("fetch-page", {
      url: "https://example.com/a",
      title: "Example",
      text: "ệ".repeat(5000),
    });
    expect(made.fileName).toBe("example.com.md");
    expect(made.content).toContain("Title: Example");
    expect(made.content.endsWith(CUT_NOTE)).toBe(true);
    expect(promptByteLength(made.content)).toBeLessThan(PAGE_TEXT_MAX_BYTES + 200);
  });

  it("says when a page could not be read", () => {
    const made = toolAttachment("summarize-page", { url: "https://x.test/", error: "HTTP_404" });
    expect(made.content).toContain("could not be read: HTTP_404");
  });

  it("states the CKB price and when it was read", () => {
    const made = toolAttachment("ckb-price", {
      usdPerCkb: "0.01230000",
      observedAt: "2026-12-14T10:00:00.000Z",
    });
    expect(made).toEqual({
      fileName: "ckb-price.txt",
      content: "1 CKB = 0.01230000 USD, read at 2026-12-14T10:00:00.000Z.",
    });
  });
});
