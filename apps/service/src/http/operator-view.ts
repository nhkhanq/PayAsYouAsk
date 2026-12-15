import type { ProviderCreditState } from "#src/credit/provider-credit.ts";
import type { UsageSnapshot } from "#src/usage/usage-ledger.ts";

/** The operator's read-only report: uses per model per day, no device data. */
export function buildOperatorView(
  snapshot: UsageSnapshot,
  options: {
    readonly simulated: boolean;
    readonly providerCredit?: ProviderCreditState | undefined;
  },
): unknown {
  const credit = options.providerCredit;
  return {
    unit: "uses",
    ...(options.simulated
      ? { simulated: true, note: "Simulated: caps are placeholders and no cost is counted." }
      : {}),
    today: snapshot.today,
    resumesAt: new Date(snapshot.resumesAtMs).toISOString(),
    caps: snapshot.caps,
    days: snapshot.days,
    ...(credit === undefined
      ? {}
      : {
          providerCredit: {
            remainingUsdMicros: credit.remainingUsdMicros?.toString() ?? null,
            readAt: credit.readAtMs === undefined ? null : new Date(credit.readAtMs).toISOString(),
            isPaused: credit.isLow,
          },
        }),
  };
}
