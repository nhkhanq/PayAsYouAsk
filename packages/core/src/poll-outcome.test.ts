import { describe, expect, it } from "vitest";
import { decidePollOutcome, POLL_OUTCOMES } from "#src/poll-outcome.ts";

const DEADLINE_MS = 1_000_000;

describe("decidePollOutcome", () => {
  it("keeps polling while the state is pending and the deadline is ahead", () => {
    expect(
      decidePollOutcome({
        lastObserved: "Inflight",
        observation: "pending",
        nowMs: DEADLINE_MS - 1,
        deadlineMs: DEADLINE_MS,
      }),
    ).toBeUndefined();
  });

  it("reports a pending state at the deadline as a timeout, neither reached nor failed", () => {
    const result = decidePollOutcome({
      lastObserved: "Inflight",
      observation: "pending",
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
        lastObserved: undefined,
        observation: undefined,
        nowMs: DEADLINE_MS + 1,
        deadlineMs: DEADLINE_MS,
      }),
    ).toEqual({ outcome: "timeout", lastObserved: undefined });
  });

  it("reports reached when the final state is observed before the deadline", () => {
    expect(
      decidePollOutcome({
        lastObserved: "Success",
        observation: "reached",
        nowMs: 0,
        deadlineMs: DEADLINE_MS,
      }),
    ).toEqual({ outcome: "reached", lastObserved: "Success" });
  });

  it("reports failed when a failure is observed before the deadline", () => {
    expect(
      decidePollOutcome({
        lastObserved: "Failed",
        observation: "failed",
        nowMs: 0,
        deadlineMs: DEADLINE_MS,
      }),
    ).toEqual({ outcome: "failed", lastObserved: "Failed" });
  });

  it("prefers a known final state over a passed deadline", () => {
    expect(
      decidePollOutcome({
        lastObserved: "Success",
        observation: "reached",
        nowMs: DEADLINE_MS + 5000,
        deadlineMs: DEADLINE_MS,
      }),
    ).toEqual({ outcome: "reached", lastObserved: "Success" });
  });

  it("throws a RangeError when a time is not finite", () => {
    expect(() =>
      decidePollOutcome({
        lastObserved: undefined,
        observation: undefined,
        nowMs: Number.NaN,
        deadlineMs: DEADLINE_MS,
      }),
    ).toThrow(RangeError);
    expect(() =>
      decidePollOutcome({
        lastObserved: undefined,
        observation: undefined,
        nowMs: 0,
        deadlineMs: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(RangeError);
  });

  it("throws a RangeError when a final state comes without the observed value", () => {
    expect(() =>
      decidePollOutcome({
        lastObserved: undefined,
        observation: "reached",
        nowMs: 0,
        deadlineMs: DEADLINE_MS,
      }),
    ).toThrow(RangeError);
  });

  it("has exactly three outcomes", () => {
    expect(POLL_OUTCOMES).toEqual(["reached", "failed", "timeout"]);
  });
});
