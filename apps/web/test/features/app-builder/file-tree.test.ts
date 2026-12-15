import { describe, expect, it } from "vitest";
import { fileTree } from "#src/features/app-builder/file-tree.ts";

describe("fileTree", () => {
  it("nests files in their folders, folders first and each level sorted", () => {
    const tree = fileTree([
      "src/main.tsx",
      "index.html",
      "src/components/Menu.tsx",
      "package.json",
      "src/App.tsx",
      "src/components/Hero.tsx",
    ]);
    const shape = (nodes: typeof tree): unknown =>
      nodes.map((node) =>
        node.kind === "folder" ? { [node.path]: shape(node.children) } : node.path,
      );
    expect(shape(tree)).toEqual([
      {
        src: [
          { "src/components": ["src/components/Hero.tsx", "src/components/Menu.tsx"] },
          "src/App.tsx",
          "src/main.tsx",
        ],
      },
      "index.html",
      "package.json",
    ]);
  });
});
