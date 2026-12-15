import { formatCkb } from "@payasyouask/core";

const SHANNONS_PER_HUNDREDTH = 1_000_000n;

export function formatCkbShort(shannons: bigint): string {
  const hundredths = shannons / SHANNONS_PER_HUNDREDTH;
  if (hundredths === 0n && shannons > 0n) return "< 0.01 CKB";
  const whole = (hundredths / 100n).toLocaleString("en-US");
  return `${whole}.${(hundredths % 100n).toString().padStart(2, "0")} CKB`;
}

export type CkbParts = {
  /** "< 0.01" for dust. */
  readonly whole: string;
  /** Empty for dust. */
  readonly fraction: string;
  readonly unit: "CKB";
  /** Every shannon, for a title or a screen reader. */
  readonly exact: string;
};

export function ckbParts(shannons: bigint): CkbParts {
  const short = formatCkbShort(shannons).replace(/ CKB$/, "");
  const point = short.startsWith("<") ? -1 : short.lastIndexOf(".");
  return {
    whole: point < 0 ? short : short.slice(0, point),
    fraction: point < 0 ? "" : short.slice(point),
    unit: "CKB",
    exact: formatCkb(shannons),
  };
}
