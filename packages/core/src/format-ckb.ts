const SHANNONS_PER_CKB = 100_000_000n;
const SHANNON_DIGITS = 8;
const GROUPING = new Intl.NumberFormat("en-US", { useGrouping: true });

/** Formats an amount in shannons as "12 CKB" or "1.5 CKB", exactly, with no floating point. */
export function formatCkb(amountShannons: bigint): string {
  if (amountShannons < 0n) {
    throw new RangeError(`An amount cannot be negative: ${amountShannons.toString()} shannons.`);
  }
  const whole = GROUPING.format(amountShannons / SHANNONS_PER_CKB);
  const fraction = (amountShannons % SHANNONS_PER_CKB)
    .toString()
    .padStart(SHANNON_DIGITS, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction} CKB` : `${whole} CKB`;
}
