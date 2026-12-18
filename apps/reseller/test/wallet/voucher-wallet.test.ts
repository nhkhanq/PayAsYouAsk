import { describe, expect, it } from "vitest";
import {
  createTransferQueue,
  toTransferObservation,
  type CkbTransactionStatus,
} from "#src/wallet/voucher-wallet.ts";

describe("toTransferObservation", () => {
  it.each<[CkbTransactionStatus | undefined, string]>([
    ["committed", "reached"],
    ["rejected", "failed"],
    ["pending", "pending"],
    ["proposed", "pending"],
    ["unknown", "pending"],
    ["sent", "pending"],
    [undefined, "pending"],
  ])("maps %s to %s", (status, state) => {
    expect(toTransferObservation(status)).toBe(state);
  });
});

describe("createTransferQueue", () => {
  it("runs one task at a time, in order, and goes on after a task fails", async () => {
    const queue = createTransferQueue();
    const events: string[] = [];
    const task =
      (name: string, shouldFail = false) =>
      async () => {
        events.push(`start ${name}`);
        await new Promise((resolve) => setTimeout(resolve, 2));
        events.push(`end ${name}`);
        if (shouldFail) throw new Error(name);
        return name;
      };
    const results = await Promise.allSettled([
      queue.run(task("a")),
      queue.run(task("b", true)),
      queue.run(task("c")),
    ]);
    expect(events).toEqual(["start a", "end a", "start b", "end b", "start c", "end c"]);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
  });
});
