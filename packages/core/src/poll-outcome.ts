export const POLL_OUTCOMES = ["reached", "failed", "timeout"] as const;

// A timeout means not known yet, never a failure.
export type PollOutcome<T> =
  | { readonly outcome: "reached"; readonly lastObserved: T }
  | { readonly outcome: "failed"; readonly lastObserved: T }
  | { readonly outcome: "timeout"; readonly lastObserved: T | undefined };

export type PollObservation = "reached" | "failed" | "pending";

export function decidePollOutcome<T>(input: {
  readonly lastObserved: T | undefined;
  readonly observation: PollObservation | undefined;
  readonly nowMs: number;
  readonly deadlineMs: number;
}): PollOutcome<T> | undefined {
  const { lastObserved, observation, nowMs, deadlineMs } = input;
  if (!Number.isFinite(nowMs) || !Number.isFinite(deadlineMs)) {
    throw new RangeError("nowMs and deadlineMs must be finite milliseconds.");
  }
  if (observation === "reached" || observation === "failed") {
    if (lastObserved === undefined) {
      throw new RangeError("A final observation needs the observed value.");
    }
    return { outcome: observation, lastObserved };
  }
  if (nowMs >= deadlineMs) {
    return { outcome: "timeout", lastObserved };
  }
  return undefined;
}
