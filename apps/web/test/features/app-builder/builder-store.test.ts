import { describe, expect, it } from "vitest";
import {
  createMemoryBuilderStore,
  MAX_SAVED_PROJECTS,
  MAX_SAVED_VERSIONS,
  readSavedProject,
  withVersion,
  type SavedProject,
} from "#src/features/app-builder/builder-store.ts";

const PROJECT: SavedProject = {
  id: "p1",
  title: "Tip calculator",
  updatedAtMs: 10,
  state: {
    phase: "finished",
    request: "Tip calculator",
    files: { "index.html": "<p>x</p>" },
    packages: [],
    steps: [{ kind: "plan", title: "Plan", status: "done", costShannons: 5n }],
    spentShannons: 5n,
    budgetShannons: 100n,
    stepCapShannons: 50n,
    problems: [],
    stopReason: "done",
  },
  versions: [],
};

describe("builder store", () => {
  it("keeps the newest projects only, listed newest first", async () => {
    const store = createMemoryBuilderStore();
    for (let index = 0; index <= MAX_SAVED_PROJECTS; index += 1) {
      await store.save({ ...PROJECT, id: `p${String(index)}`, updatedAtMs: index });
    }
    const listed = await store.list();
    expect(listed).toHaveLength(MAX_SAVED_PROJECTS);
    expect(listed[0]).toEqual({
      id: `p${String(MAX_SAVED_PROJECTS)}`,
      title: "Tip calculator",
      updatedAtMs: MAX_SAVED_PROJECTS,
      fileCount: 1,
    });
    expect(await store.load("p0")).toBeUndefined();
    await store.remove(`p${String(MAX_SAVED_PROJECTS)}`);
    expect(await store.list()).toHaveLength(MAX_SAVED_PROJECTS - 1);
  });

  it("reads a saved project back and refuses a damaged one", () => {
    expect(readSavedProject(PROJECT)).toEqual(PROJECT);
    expect(
      readSavedProject({ ...PROJECT, state: { ...PROJECT.state, files: "x" } }),
    ).toBeUndefined();
    expect(readSavedProject({ ...PROJECT, id: 7 })).toBeUndefined();
    expect(readSavedProject(null)).toBeUndefined();
  });

  it("keeps a version per change of the files, the newest few only", () => {
    let project = PROJECT;
    for (let index = 0; index < MAX_SAVED_VERSIONS + 2; index += 1) {
      const made = { kind: "write" as const, label: `v${String(index)}` };
      project = withVersion(project, made, { "index.html": String(index) }, index);
    }
    expect(project.versions).toHaveLength(MAX_SAVED_VERSIONS);
    expect(project.versions.at(-1)).toMatchObject({
      kind: "write",
      label: `v${String(MAX_SAVED_VERSIONS + 1)}`,
    });
    // The same files again make no new version.
    const again = { kind: "edit" as const, label: "again" };
    const same = withVersion(project, again, { "index.html": String(MAX_SAVED_VERSIONS + 1) }, 99);
    expect(same.versions).toHaveLength(MAX_SAVED_VERSIONS);
    expect(same.versions.at(-1)?.label).toBe(`v${String(MAX_SAVED_VERSIONS + 1)}`);
  });
});
