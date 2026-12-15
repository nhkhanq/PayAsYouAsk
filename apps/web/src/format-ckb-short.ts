const SHANNONS_PER_HUNDREDTH = 1_000_000n;

export function formatCkbShort(shannons: bigint): string {
  const hundredths = shannons / SHANNONS_PER_HUNDREDTH;
  if (hundredths === 0n && shannons > 0n) return "< 0.01 CKB";
  const whole = (hundredths / 100n).toLocaleString("en-US");
  return `${whole}.${(hundredths % 100n).toString().padStart(2, "0")} CKB`;
}
