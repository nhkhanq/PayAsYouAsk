import { describe, expect, it } from "vitest";
import { decidePollOutcome, POLL_OUTCOMES } from "#src/poll-outcome.ts";

const DEADLINE_MS = 1_000_000;

describe("decidePollOutcome", () => {
  it("keeps polling while the state is pending and the deadline is ahead", () => {
    expect(
      decidePollOutcome({
        observation: { state: "pending", value: "Inflight" },
        nowMs: DEADLINE_MS - 1,
        deadlineMs: DEADLINE_MS,
      }),
    ).toBeUndefined();
  });

  it("reports a pending state at the deadline as a timeout, neither reached nor failed", () => {
    const result = decidePollOutcome({
      observation: { state: "pending", value: "Inflight" },
      nowMs: DEADLINE_MS,
      deadlineMs: DEADLINE_MS,
    });
    expect(result).toEqual({ outcome: "timeout", lastObserved: "Inflight" });
    expect(result?.outcome).not.toBe("reached");
    expect(result?.outcome).not.toBe("failed");
  });

  it("reports a timeout with nothing observed when nothing arrived before the deadline", () => {
    expect(
      decidePollOutcome({
        observation: { state: "pending", value: undefined },
        nowMs: DEADLINE_MS + 1,
        deadlineMs: DEADLINE_MS,
      }),
    ).toEqual({ outcome: "timeout", lastObserved: undefined });
  });

  it("reports reached when the final state is observed before the deadline", () => {
    expect(
      decidePollOutcome({
        observation: { state: "reached", value: "Success" },
        nowMs: 0,
        deadlineMs: DEADLINE_MS,
      }),
    ).toEqual({ outcome: "reached", lastObserved: "Success" });
  });

  it("reports failed when a failure is observed before the deadline", () => {
    expect(
      decidePollOutcome({
        observation: { state: "failed", value: "Failed" },
        nowMs: 0,
        deadlineMs: DEADLINE_MS,
      }),
    ).toEqual({ outcome: "failed", lastObserved: "Failed" });
  });

  it("prefers a known final state over a passed deadline", () => {
    expect(
      decidePollOutcome({
        observation: { state: "reached", value: "Success" },
        nowMs: DEADLINE_MS + 5000,
        deadlineMs: DEADLINE_MS,
      }),
    ).toEqual({ outcome: "reached", lastObserved: "Success" });
  });

  it.each([
    ["a NaN now", Number.NaN, DEADLINE_MS],
    ["a NaN deadline", 0, Number.NaN],
    ["an infinite deadline", 0, Number.POSITIVE_INFINITY],
  ])("ends the wait as a timeout on %s instead of polling forever", (_, nowMs, deadlineMs) => {
    expect(
      decidePollOutcome({
        observation: { state: "pending", value: "Inflight" },
        nowMs,
        deadlineMs,
      }),
    ).toEqual({ outcome: "timeout", lastObserved: "Inflight" });
  });

  it("has exactly three outcomes", () => {
    expect(POLL_OUTCOMES).toEqual(["reached", "failed", "timeout"]);
  });
});
