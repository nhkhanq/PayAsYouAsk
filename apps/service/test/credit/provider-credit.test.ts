import { describe, expect, it } from "vitest";
import {
  createProviderCreditGuard,
  type ProviderCreditState,
} from "#src/credit/provider-credit.ts";

const BASE = "https://provider.example/api/v1";
const START_MS = 1_000_000;
const CHECK_MS = 300_000;

type Answers = { key?: unknown; credits?: unknown; keyStatus?: number; isDown?: boolean };

function guardWith(answers: Answers, floorUsdMicros = 500_000n) {
  const changes: ProviderCreditState[] = [];
  const calls: { url: string; authorization: string | undefined }[] = [];
  const clock = { nowMs: START_MS };
  const guard = createProviderCreditGuard({
    baseUrl: BASE,
    providerApiKey: "test-key",
    fetch: (url, init) => {
      calls.push({
        url,
        authorization: new Headers(init.headers).get("authorization") ?? undefined,
      });
      if (answers.isDown === true) return Promise.reject(new Error("network down"));
      const isKey = url.endsWith("/key");
      const status = isKey ? (answers.keyStatus ?? 200) : 200;
      const data = isKey ? answers.key : answers.credits;
      return Promise.resolve(new Response(JSON.stringify({ data }), { status }));
    },
    now: () => clock.nowMs,
    timeoutMs: 1000,
    floorUsdMicros,
    checkEveryMs: CHECK_MS,
    onChange: (state) => changes.push(state),
  });
  return { guard, changes, calls, clock };
}

describe("provider credit guard", () => {
  it("takes the lower of the key's limit and the account's credit; pauses below the floor", async () => {
    const answers: Answers = {
      key: { limit_remaining: 0.4 },
      credits: { total_credits: 5, total_usage: 1 },
    };
    const { guard, changes, calls, clock } = guardWith(answers);
    await guard.refresh();
    expect(calls.map((call) => call.url).sort()).toEqual([`${BASE}/credits`, `${BASE}/key`]);
    expect(calls.every((call) => call.authorization === "Bearer test-key")).toBe(true);
    expect(guard.state()).toMatchObject({ remainingUsdMicros: 400_000n, isLow: true });
    expect(guard.pausedUntil(clock.nowMs)).toBe(START_MS + CHECK_MS);
    answers.key = { limit_remaining: 20 };
    clock.nowMs += CHECK_MS;
    await guard.refresh();
    expect(guard.state()).toMatchObject({ remainingUsdMicros: 4_000_000n, isLow: false });
    expect(guard.pausedUntil(clock.nowMs)).toBeUndefined();
    expect(changes.map((change) => change.isLow)).toEqual([true, false]);
  });

  it("counts recorded costs between reads, so it pauses before the next read", async () => {
    const { guard } = guardWith({
      key: { limit_remaining: null },
      credits: { total_credits: 1, total_usage: 0.4 },
    });
    await guard.refresh();
    expect(guard.state().isLow).toBe(false);
    guard.recordSpend(0.05);
    guard.recordSpend(0.050_000_1);
    expect(guard.state()).toMatchObject({ remainingUsdMicros: 499_999n, isLow: true });
    guard.recordSpend(Number.NaN);
    guard.recordSpend(-1);
    expect(guard.state().remainingUsdMicros).toBe(499_999n);
  });

  it("never pauses before a good read, and keeps the last good read when one fails", async () => {
    const down = guardWith({ isDown: true });
    await down.guard.refresh();
    expect(down.guard.pausedUntil(START_MS)).toBeUndefined();
    const answers: Answers = { key: { limit_remaining: 0.1 }, credits: {} };
    const { guard } = guardWith(answers);
    await guard.refresh();
    expect(guard.state().isLow).toBe(true);
    answers.keyStatus = 500;
    await guard.refresh();
    expect(guard.state()).toMatchObject({ remainingUsdMicros: 100_000n, isLow: true });
    answers.isDown = true;
    await guard.refresh();
    expect(guard.state().isLow).toBe(true);
  });
});
