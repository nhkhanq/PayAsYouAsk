export const POLL_OUTCOMES = ["reached", "failed", "timeout"] as const;

// A timeout means not known yet, never a failure.
export type PollOutcome<T> =
  | { readonly outcome: "reached" | "failed"; readonly lastObserved: T }
  | { readonly outcome: "timeout"; readonly lastObserved: T | undefined };

export type PollObservation<T> =
  | { readonly state: "reached" | "failed"; readonly value: T }
  | { readonly state: "pending"; readonly value: T | undefined };

export function decidePollOutcome<T>(input: {
  readonly observation: PollObservation<T>;
  readonly nowMs: number;
  readonly deadlineMs: number;
}): PollOutcome<T> | undefined {
  const { observation, nowMs, deadlineMs } = input;
  if (observation.state !== "pending") {
    return { outcome: observation.state, lastObserved: observation.value };
  }
  // A NaN or infinite time ends the wait as a timeout instead of polling forever.
  const shouldPollAgain = Number.isFinite(deadlineMs) && nowMs < deadlineMs;
  return shouldPollAgain ? undefined : { outcome: "timeout", lastObserved: observation.value };
}
