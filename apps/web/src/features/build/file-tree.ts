// The project's files as folders and files, for the Code view: folders first, each level sorted.

export type TreeNode =
  | {
      readonly kind: "folder";
      readonly name: string;
      readonly path: string;
      readonly children: readonly TreeNode[];
    }
  | { readonly kind: "file"; readonly name: string; readonly path: string };

type Folder = { readonly folders: Map<string, Folder>; readonly files: string[] };

const byName = (a: string, b: string): number => a.localeCompare(b, "en");

function toNodes(folder: Folder, prefix: string): TreeNode[] {
  const folders = [...folder.folders.entries()]
    .sort(([a], [b]) => byName(a, b))
    .map(([name, inner]): TreeNode => ({
      kind: "folder",
      name,
      path: `${prefix}${name}`,
      children: toNodes(inner, `${prefix}${name}/`),
    }));
  const files = [...folder.files]
    .sort(byName)
    .map((name): TreeNode => ({ kind: "file", name, path: `${prefix}${name}` }));
  return [...folders, ...files];
}

export function fileTree(paths: readonly string[]): readonly TreeNode[] {
  const root: Folder = { folders: new Map(), files: [] };
  for (const path of paths) {
    const parts = path.split("/");
    const name = parts.pop() ?? path;
    let folder = root;
    for (const part of parts) {
      const inner = folder.folders.get(part) ?? { folders: new Map(), files: [] };
      folder.folders.set(part, inner);
      folder = inner;
    }
    folder.files.push(name);
  }
  return toNodes(root, "");
}
