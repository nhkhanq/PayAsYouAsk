import { describe, expect, it } from "vitest";
import { switchWorkspace, type SwitchPorts } from "#src/features/workspaces/switch-workspace.ts";

function ports(isBusy: boolean): SwitchPorts & { readonly log: string[] } {
  const log: string[] = [];
  return {
    log,
    isBusy: () => isBusy,
    closeOpenItems: () => {
      log.push("closed");
    },
    open: (id) => {
      log.push(`open ${id}`);
    },
  };
}

describe("switching workspaces", () => {
  it("closes what is open and opens the workspace", () => {
    const idle = ports(false);
    expect(switchWorkspace(idle, "ws-1")).toBe(true);
    expect(idle.log).toEqual(["closed", "open ws-1"]);
  });

  it("is refused while a paid use is not settled", () => {
    const busy = ports(true);
    expect(switchWorkspace(busy, "ws-1")).toBe(false);
    expect(busy.log).toEqual([]);
  });
});
