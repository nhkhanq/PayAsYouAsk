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

const CKB_AMOUNT_PATTERN = /^(\d{1,12})(?:\.(\d{1,8}))?$/;

/** Reads "12" or "1.5" CKB (no grouping, at most 8 decimals) as shannons, else undefined. */
export function parseCkb(text: string): bigint | undefined {
  const match = CKB_AMOUNT_PATTERN.exec(text.trim());
  if (match === null) return undefined;
  const [, whole = "0", fraction = ""] = match;
  return BigInt(whole) * SHANNONS_PER_CKB + BigInt(fraction.padEnd(SHANNON_DIGITS, "0"));
}
