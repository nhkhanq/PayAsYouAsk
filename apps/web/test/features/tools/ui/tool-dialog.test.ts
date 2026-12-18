import { describe, expect, it } from "vitest";
import { queryIn, urlIn } from "#src/features/tools/ui/tool-dialog.tsx";

describe("tool inputs from the message", () => {
  it("takes the first link for a page tool", () => {
    expect(urlIn("Read https://a.example/x?y=1 and https://b.example")).toBe(
      "https://a.example/x?y=1",
    );
    expect(urlIn("no link here")).toBe("");
  });

  it("takes the words without links for a search", () => {
    expect(queryIn("  What moved CKB   today? https://a.example ")).toBe("What moved CKB today?");
  });
});
