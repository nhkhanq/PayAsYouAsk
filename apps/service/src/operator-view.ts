import type { UsageSnapshot } from "#src/usage-ledger.ts";

/** The operator's read-only report: uses per model per day, no device data. */
export function buildOperatorView(
  snapshot: UsageSnapshot,
  options: { readonly simulated: boolean },
): unknown {
  return {
    unit: "uses",
    ...(options.simulated
      ? { simulated: true, note: "Simulated: caps are placeholders and no cost is counted." }
      : {}),
    today: snapshot.today,
    resumesAt: new Date(snapshot.resumesAtMs).toISOString(),
    caps: snapshot.caps,
    days: snapshot.days,
  };
}
