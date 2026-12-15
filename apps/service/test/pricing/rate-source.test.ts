import { describe, expect, it } from "vitest";
import { buildRateQuote, type RateReading } from "@payasyouask/core";
import {
  createFakeRateSource,
  createRateProvider,
  createSingleFlight,
  type RateSource,
} from "#src/pricing/rate-source.ts";

const NOW_MS = 1_800_000_000_000;
const MAX_AGE_MS = 120_000;
const reading = (rate: bigint, observedAtMs = NOW_MS): RateReading => ({
  ckbRateMicroUsdCentsPerCkb: rate,
  observedAtMs,
});

function setup(sources: readonly RateSource[]) {
  const clock = { nowMs: NOW_MS };
  const errors: string[] = [];
  const provider = createRateProvider({
    sources,
    now: () => clock.nowMs,
    maxAgeMs: MAX_AGE_MS,
    onError: (name, code) => errors.push(`${name}:${code}`),
  });
  return { provider, clock, errors };
}

const throwing: RateSource = {
  name: "broken",
  read: () => Promise.reject(new Error("boom")),
};

describe("createRateProvider", () => {
  it("has no reading before any refresh", () => {
    expect(
      setup([createFakeRateSource("a", reading(700_000n))]).provider.current(),
    ).toBeUndefined();
  });

  it("returns the first source's fresh reading", async () => {
    const { provider } = setup([
      createFakeRateSource("a", reading(700_000n)),
      createFakeRateSource("b", reading(900_000n)),
    ]);
    await provider.refresh();
    expect(provider.current()).toEqual(reading(700_000n));
  });

  it("falls back to the next source when the first has no reading or throws", async () => {
    const { provider, errors } = setup([
      createFakeRateSource("a", undefined),
      throwing,
      createFakeRateSource("b", reading(900_000n)),
    ]);
    await provider.refresh();
    expect(provider.current()).toEqual(reading(900_000n));
    expect(errors).toEqual(["broken:SOURCE_THREW"]);
  });

  it("skips a reading with a non-positive rate or a bad timestamp", async () => {
    const { provider, errors } = setup([
      createFakeRateSource("zero", reading(0n)),
      createFakeRateSource("future", reading(700_000n, NOW_MS + 1)),
      createFakeRateSource("fraction", reading(700_000n, NOW_MS + 0.5)),
      createFakeRateSource("old", reading(700_000n, NOW_MS - MAX_AGE_MS)),
      createFakeRateSource("ok", reading(800_000n)),
    ]);
    await provider.refresh();
    expect(provider.current()).toEqual(reading(800_000n));
    expect(errors).toEqual([
      "zero:READING_UNUSABLE",
      "future:READING_UNUSABLE",
      "fraction:READING_UNUSABLE",
      "old:READING_UNUSABLE",
    ]);
  });

  it("keeps the last reading when every source fails, until it is refused as stale", async () => {
    const source = createFakeRateSource("a", reading(700_000n));
    const { provider, clock } = setup([source]);
    await provider.refresh();
    source.set(undefined);
    clock.nowMs += 60_000;
    await provider.refresh();
    const quoteAt = (nowMs: number) =>
      buildRateQuote({
        priceUsdMicros: 10_000n,
        reading: provider.current(),
        feeRatePpm: 0n,
        nowMs,
        maxRateAgeMs: MAX_AGE_MS,
        validitySec: 60,
      });
    expect("ok" in quoteAt(clock.nowMs)).toBe(true);
    expect(quoteAt(NOW_MS + MAX_AGE_MS)).toEqual({ refuse: "RATE_STALE" });
  });

  it("is refused with RATE_MISSING when no source ever answered", async () => {
    const { provider } = setup([createFakeRateSource("a", undefined)]);
    await provider.refresh();
    expect(
      buildRateQuote({
        priceUsdMicros: 10_000n,
        reading: provider.current(),
        feeRatePpm: 0n,
        nowMs: NOW_MS,
        maxRateAgeMs: MAX_AGE_MS,
        validitySec: 60,
      }),
    ).toEqual({ refuse: "RATE_MISSING" });
  });

  it("follows a changed rate on the next refresh", async () => {
    const source = createFakeRateSource("a", reading(700_000n));
    const { provider } = setup([source]);
    await provider.refresh();
    source.set(reading(1_400_000n));
    await provider.refresh();
    expect(provider.current()?.ckbRateMicroUsdCentsPerCkb).toBe(1_400_000n);
  });
});

describe("createSingleFlight", () => {
  it("starts no second refresh while the first is running, and runs again after it ends", async () => {
    let reads = 0;
    const gate: { release: () => void } = { release: () => undefined };
    const slow: RateSource = {
      name: "slow",
      read: () => {
        reads++;
        return new Promise((resolve) => {
          gate.release = () => {
            resolve(reading(700_000n));
          };
        });
      },
    };
    const { provider } = setup([slow]);
    const refresh = createSingleFlight(() => provider.refresh());
    const first = refresh();
    const second = refresh();
    expect(reads).toBe(1);
    gate.release();
    await Promise.all([first, second]);
    const third = refresh();
    expect(reads).toBe(2);
    gate.release();
    await third;
  });
});
