import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Channel, ChannelStateName } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import {
  applySnapshot,
  createFeeLedger,
  EMPTY_FEE_LEDGER,
  FeeLedgerError,
  feeFromRiseShannons,
  feeTotals,
  loadFeeLedger,
  type FeeLedgerState,
} from "#src/channels/fee-ledger.ts";
import {
  createScriptedChannelClient,
  FAKE_OTHER_PEER_PUBKEY,
  FAKE_SERVICE_PUBKEY,
  FAKE_TWO_WAY_USER_PUBKEY,
  FAKE_USER_PUBKEYS,
  wireChannel,
} from "#test/fixtures/fnn-list-channels.ts";

// 2026-12-09 is a Wednesday; its ISO week began on Monday 2026-12-07.
const WEDNESDAY_NOON_MS = Date.parse("2026-12-09T12:00:00Z");
const HOUR_MS = 3_600_000;
const CKB = 100_000_000n;
// At 10%, a forward that reaches the kit as 1,100,000 leaves it 100,000.
const TEN_PERCENT_PPM = 100_000n;

type Balances = {
  readonly user?: bigint;
  readonly user2?: bigint;
  readonly userState?: ChannelStateName;
  readonly service?: bigint;
  readonly service2?: bigint;
  readonly serviceState?: ChannelStateName;
  /** The service channels' fee rate; 10% unless given. */
  readonly ratePpm?: bigint;
  readonly service2RatePpm?: bigint;
  /** A private two-way channel a user's node opened. */
  readonly twoWayUser?: bigint;
  readonly twoWayUserState?: ChannelStateName;
  /** A public channel another node opened to the kit's node. */
  readonly publicPeer?: bigint;
};

const OPENING: ChannelStateName = "AwaitingChannelReady";

async function snapshot(balances: Balances): Promise<readonly Channel[]> {
  const wire: Record<string, unknown>[] = [];
  const user = (idByte: string, pubkey: string, local: bigint | undefined) => {
    if (local === undefined) return;
    wire.push(
      wireChannel({
        idByte,
        pubkey,
        isAcceptor: true,
        state: balances.userState ?? "ChannelReady",
        localBalanceShannons: local,
      }),
    );
  };
  const service = (idByte: string, local: bigint | undefined, ratePpm: bigint | undefined) => {
    if (local === undefined) return;
    wire.push(
      wireChannel({
        idByte,
        pubkey: FAKE_SERVICE_PUBKEY,
        isAcceptor: false,
        isOneWay: false,
        state: balances.serviceState ?? "ChannelReady",
        localBalanceShannons: local,
        feeRatePpm: ratePpm ?? TEN_PERCENT_PPM,
      }),
    );
  };
  user("11", FAKE_USER_PUBKEYS[0], balances.user);
  user("12", FAKE_USER_PUBKEYS[1], balances.user2);
  service("21", balances.service, balances.ratePpm);
  service("22", balances.service2, balances.service2RatePpm ?? balances.ratePpm);
  if (balances.twoWayUser !== undefined) {
    wire.push(
      wireChannel({
        idByte: "16",
        pubkey: FAKE_TWO_WAY_USER_PUBKEY,
        isAcceptor: true,
        isOneWay: false,
        state: balances.twoWayUserState ?? "ChannelReady",
        localBalanceShannons: balances.twoWayUser,
      }),
    );
  }
  if (balances.publicPeer !== undefined) {
    wire.push(
      wireChannel({
        idByte: "31",
        pubkey: FAKE_OTHER_PEER_PUBKEY,
        isAcceptor: true,
        isOneWay: false,
        isPublic: true,
        state: "ChannelReady",
        localBalanceShannons: balances.publicPeer,
      }),
    );
  }
  return createScriptedChannelClient(() => wire).listChannels({ include_closed: true });
}

async function run(steps: readonly (readonly [Balances, number])[]): Promise<FeeLedgerState> {
  let state = EMPTY_FEE_LEDGER;
  for (const [balances, atMs] of steps) {
    state = applySnapshot(state, await snapshot(balances), FAKE_SERVICE_PUBKEY, atMs);
  }
  return state;
}

const totalAt = (state: FeeLedgerState, atMs: number): bigint =>
  feeTotals(state, atMs).totalShannons;

// The atomic writer flushes a directory handle, which Windows refuses; the file content is what is tested.
const plainWrite = (path: string, body: string): Promise<void> => {
  writeFileSync(path, body);
  return Promise.resolve();
};

const CHANNEL_ID = `0x${"11".repeat(32)}`;
const VALID_FILE = {
  version: 2,
  startedAtMs: 1,
  balances: { [CHANNEL_ID]: "900" },
  seenChannelIds: [CHANNEL_ID],
  openingChannelIds: [CHANNEL_ID],
  feeRatePpm: "100000",
  days: { "2026-12-09": { "100000": "1100000" } },
};

const ledgerFile = (): string =>
  join(mkdtempSync(join(tmpdir(), "reseller-fees-")), "fee-ledger.json");

describe("fee from a rise", () => {
  it("converts a rise of 1,001,000 at 1,000 ppm into a fee of 1,000", () => {
    expect(feeFromRiseShannons(1_001_000n, 1_000n)).toBe(1_000n);
  });

  it("rounds down: a rise of 1,000 at 1,000 ppm is no fee", () => {
    expect(feeFromRiseShannons(1_000n, 1_000n)).toBe(0n);
    expect(feeFromRiseShannons(1_000_999n, 1_000n)).toBe(999n);
  });

  it("is 0 at a rate of 0", () => {
    expect(feeFromRiseShannons(5n * CKB, 0n)).toBe(0n);
  });
});

describe("applySnapshot: the rise on user channels", () => {
  it("takes the first snapshot as a baseline only: fees 0, recording starts then", async () => {
    const state = await run([[{ user: 500n, service: 1_000_000n }, WEDNESDAY_NOON_MS]]);
    expect(feeTotals(state, WEDNESDAY_NOON_MS)).toEqual({
      todayShannons: 0n,
      weekShannons: 0n,
      totalShannons: 0n,
      sinceMs: WEDNESDAY_NOON_MS,
      isEstimated: true,
    });
  });

  it("converts the poll's rise at the service channel's rate: 1,001,000 at 1,000 ppm is 1,000", async () => {
    const state = await run([
      [{ user: 0n, service: 5_000_000n, ratePpm: 1_000n }, WEDNESDAY_NOON_MS],
      [{ user: 1_001_000n, service: 4_000_000n, ratePpm: 1_000n }, WEDNESDAY_NOON_MS + 1],
    ]);
    expect(totalAt(state, WEDNESDAY_NOON_MS + 1)).toBe(1_000n);
  });

  it("sums the raw rise per day and rate before rounding down, so small rises are not lost", async () => {
    const state = await run([
      [{ user: 0n, service: 5_000_000n, ratePpm: 1_000n }, WEDNESDAY_NOON_MS],
      [{ user: 500_500n, service: 5_000_000n, ratePpm: 1_000n }, WEDNESDAY_NOON_MS + 1],
      [{ user: 1_001_000n, service: 5_000_000n, ratePpm: 1_000n }, WEDNESDAY_NOON_MS + 2],
    ]);
    // Rounded per poll this would be 499 + 499.
    expect(totalAt(state, WEDNESDAY_NOON_MS + 2)).toBe(1_000n);
    const small = await run([
      [{ user: 0n, service: 5_000_000n, ratePpm: 1_000n }, WEDNESDAY_NOON_MS],
      [{ user: 1_000n, service: 5_000_000n, ratePpm: 1_000n }, WEDNESDAY_NOON_MS + 1],
    ]);
    expect(totalAt(small, WEDNESDAY_NOON_MS + 1)).toBe(0n);
  });

  it("ignores a fall and counts only the rise after it", async () => {
    const state = await run([
      [{ user: 1_100_000n, service: 5_000_000n }, WEDNESDAY_NOON_MS],
      [{ user: 500_000n, service: 5_000_000n }, WEDNESDAY_NOON_MS + 1],
      [{ user: 1_600_000n, service: 5_000_000n }, WEDNESDAY_NOON_MS + 2],
    ]);
    expect(totalAt(state, WEDNESDAY_NOON_MS + 2)).toBe(100_000n);
  });

  it("books only the fee of A's 55,000 rise while B appears as a baseline, never the 55,000 itself", async () => {
    const state = await run([
      [{ user: 0n, service: 5_000_000n }, WEDNESDAY_NOON_MS],
      [{ user: 30_000n, service: 4_970_000n }, WEDNESDAY_NOON_MS + 1],
      [{ user: 55_000n, user2: 3n * CKB, service: 4_945_000n }, WEDNESDAY_NOON_MS + 2],
    ]);
    expect(totalAt(state, WEDNESDAY_NOON_MS + 2)).toBe(5_000n);
  });

  it("loses no rise on A while B closes in the same interval", async () => {
    const closing = await run([
      [{ user: 0n, user2: 900n, service: 5_000_000n }, WEDNESDAY_NOON_MS],
      [{ user: 55_000n, service: 4_950_000n }, WEDNESDAY_NOON_MS + 1],
    ]);
    expect(totalAt(closing, WEDNESDAY_NOON_MS + 1)).toBe(5_000n);
  });

  it("never changes fees for a move on a channel to the service, new or old", async () => {
    const state = await run([
      [{ user: 0n, service: 5_000_000n }, WEDNESDAY_NOON_MS],
      [{ user: 0n, service: 1_000_000n, service2: 9n * CKB }, WEDNESDAY_NOON_MS + 1],
      [{ user: 0n, service: 7_000_000n }, WEDNESDAY_NOON_MS + 2],
    ]);
    expect(totalAt(state, WEDNESDAY_NOON_MS + 2)).toBe(0n);
  });
});

describe("applySnapshot: the fee rate", () => {
  it("converts each poll at the rate of that poll, so a rate change applies from then on", async () => {
    const state = await run([
      [{ user: 0n, service: 5_000_000n, ratePpm: 1_000n }, WEDNESDAY_NOON_MS],
      [{ user: 1_001_000n, service: 5_000_000n, ratePpm: 1_000n }, WEDNESDAY_NOON_MS + 1],
      [{ user: 2_101_000n, service: 5_000_000n }, WEDNESDAY_NOON_MS + 2],
    ]);
    expect(totalAt(state, WEDNESDAY_NOON_MS + 2)).toBe(101_000n);
  });

  it("uses the lowest rate when there are several channels to the service", async () => {
    const state = await run([
      [{ user: 0n, service: 1n, service2: 1n, service2RatePpm: 1_000n }, WEDNESDAY_NOON_MS],
      [
        { user: 1_001_000n, service: 1n, service2: 1n, service2RatePpm: 1_000n },
        WEDNESDAY_NOON_MS + 1,
      ],
    ]);
    expect(totalAt(state, WEDNESDAY_NOON_MS + 1)).toBe(1_000n);
  });

  it("uses the last known rate when a poll has no ready channel to the service", async () => {
    const state = await run([
      [{ user: 0n, service: 5_000_000n }, WEDNESDAY_NOON_MS],
      [{ user: 1_100_000n }, WEDNESDAY_NOON_MS + 1],
    ]);
    expect(totalAt(state, WEDNESDAY_NOON_MS + 1)).toBe(100_000n);
  });

  it("does not count a rise read before any channel to the service, since no rate is known", async () => {
    const state = await run([
      [{ user: 0n }, WEDNESDAY_NOON_MS],
      [{ user: 1_100_000n }, WEDNESDAY_NOON_MS + 1],
    ]);
    expect(totalAt(state, WEDNESDAY_NOON_MS + 1)).toBe(0n);
    expect(state.feeRatePpm).toBeUndefined();
  });
});

describe("applySnapshot: first sight", () => {
  it("counts a new one-way user channel seen opening from 0, since the user's node funded all of it", async () => {
    const state = await run([
      [{ service: 5_000_000n }, WEDNESDAY_NOON_MS],
      [{ user: 0n, userState: OPENING, service: 5_000_000n }, WEDNESDAY_NOON_MS + 1],
      [{ user: 1_100_000n, service: 4_000_000n }, WEDNESDAY_NOON_MS + 2],
    ]);
    expect(totalAt(state, WEDNESDAY_NOON_MS + 2)).toBe(100_000n);
  });

  it("takes a one-way user channel first seen already ready as a baseline: it may hold old takings", async () => {
    const state = await run([
      [{ service: 5_000_000n }, WEDNESDAY_NOON_MS],
      [{ user: 1_100_000n, service: 5_000_000n }, WEDNESDAY_NOON_MS + 1],
    ]);
    expect(totalAt(state, WEDNESDAY_NOON_MS + 1)).toBe(0n);
  });

  it("takes everything in an empty first read's next snapshot as a baseline: 5,000 CKB of old takings is no fee", async () => {
    const state = await run([
      [{}, WEDNESDAY_NOON_MS],
      [{ user: 3_000n * CKB, user2: 2_000n * CKB, service: 5_000_000n }, WEDNESDAY_NOON_MS + 1],
    ]);
    expect(totalAt(state, WEDNESDAY_NOON_MS + 1)).toBe(0n);
  });

  it("takes the first recorded snapshot as a baseline, even a one-way channel in it", async () => {
    const state = await run([[{ user: 900n, service: 5_000_000n }, WEDNESDAY_NOON_MS]]);
    expect(totalAt(state, WEDNESDAY_NOON_MS)).toBe(0n);
    expect([...state.seenChannelIds]).toEqual([CHANNEL_ID]);
  });

  it.each<[string, Balances]>([
    ["missing from a reply", { service: 5_000_000n }],
    ["stale", { user: 1_100_000n, userState: "Stale", service: 5_000_000n }],
  ])(
    "adds nothing for the time a channel was %s, when it comes back higher",
    async (_name, gap) => {
      const state = await run([
        [{ service: 5_000_000n }, WEDNESDAY_NOON_MS],
        [{ user: 0n, userState: OPENING, service: 5_000_000n }, WEDNESDAY_NOON_MS + 1],
        [{ user: 1_100_000n, service: 5_000_000n }, WEDNESDAY_NOON_MS + 2],
        [gap, WEDNESDAY_NOON_MS + 3],
        [{ user: 9_900_000n, service: 5_000_000n }, WEDNESDAY_NOON_MS + 4],
      ]);
      expect(totalAt(state, WEDNESDAY_NOON_MS + 4)).toBe(100_000n);
    },
  );

  it("neither baselines nor counts a channel while it opens", async () => {
    const twoWay = await run([
      [{ service: 5_000_000n }, WEDNESDAY_NOON_MS],
      [{ service: 5_000_000n, twoWayUser: 0n, twoWayUserState: OPENING }, WEDNESDAY_NOON_MS + 1],
      [{ service: 5_000_000n, twoWayUser: 100n * CKB }, WEDNESDAY_NOON_MS + 2],
    ]);
    expect(totalAt(twoWay, WEDNESDAY_NOON_MS + 2)).toBe(0n);
    expect(twoWay.balances.size).toBe(1);
  });

  it("takes a new two-way user channel's 100 CKB as a baseline; only a later rise counts", async () => {
    const appeared = await run([
      [{ service: 5_000_000n }, WEDNESDAY_NOON_MS],
      [{ service: 5_000_000n, twoWayUser: 100n * CKB }, WEDNESDAY_NOON_MS + 1],
    ]);
    expect(totalAt(appeared, WEDNESDAY_NOON_MS + 1)).toBe(0n);
    const rose = applySnapshot(
      appeared,
      await snapshot({ service: 5_000_000n, twoWayUser: 100n * CKB + 1_100_000n }),
      FAKE_SERVICE_PUBKEY,
      WEDNESDAY_NOON_MS + 2,
    );
    expect(totalAt(rose, WEDNESDAY_NOON_MS + 2)).toBe(100_000n);
  });

  it("counts nothing from a public channel another node opened, new or rising", async () => {
    const state = await run([
      [{ user: 0n, service: 5_000_000n }, WEDNESDAY_NOON_MS],
      [{ user: 0n, service: 5_000_000n, publicPeer: 100n * CKB }, WEDNESDAY_NOON_MS + 1],
      [
        { user: 0n, service: 5_000_000n, publicPeer: 100n * CKB + 1_100_000n },
        WEDNESDAY_NOON_MS + 2,
      ],
    ]);
    expect(totalAt(state, WEDNESDAY_NOON_MS + 2)).toBe(0n);
    expect(state.balances.size).toBe(1);
  });

  it("closes a channel's account at its last known balance when it disappears or closes", async () => {
    const disappeared = await run([
      [{ user: 900n, user2: 0n, service: 5_000_000n }, WEDNESDAY_NOON_MS],
      [{ user2: 0n, service: 5_000_000n }, WEDNESDAY_NOON_MS + 1],
    ]);
    expect(totalAt(disappeared, WEDNESDAY_NOON_MS + 1)).toBe(0n);
    const closed = await run([
      [{ user: 900n, service: 5_000_000n }, WEDNESDAY_NOON_MS],
      [{ user: 9_900n, service: 5_000_000n, userState: "Closed" }, WEDNESDAY_NOON_MS + 1],
    ]);
    expect(totalAt(closed, WEDNESDAY_NOON_MS + 1)).toBe(0n);
  });
});

describe("feeTotals", () => {
  it("puts 23:59:59 and 00:00:00 UTC on different days, and starts the week on Monday UTC", async () => {
    const sundayLateMs = Date.parse("2026-12-06T23:59:59Z");
    const mondayStartMs = Date.parse("2026-12-07T00:00:00Z");
    // At 1,000,000 ppm the kit keeps half of each rise.
    const at = (user: bigint) => ({ user, service: 5_000_000n, ratePpm: 1_000_000n });
    const state = await run([
      [at(0n), sundayLateMs - HOUR_MS],
      [at(20n), sundayLateMs],
      [at(60n), mondayStartMs],
      [at(140n), WEDNESDAY_NOON_MS],
    ]);
    expect(state.days.get("2026-12-06")?.get(1_000_000n)).toBe(20n);
    expect(state.days.get("2026-12-07")?.get(1_000_000n)).toBe(40n);
    expect(feeTotals(state, WEDNESDAY_NOON_MS)).toMatchObject({
      todayShannons: 40n,
      weekShannons: 60n,
      totalShannons: 70n,
    });
    expect(feeTotals(state, mondayStartMs).weekShannons).toBe(20n);
  });
});

describe("fee ledger file", () => {
  const open = (path: string) =>
    createFeeLedger({
      path,
      state: loadFeeLedger(path),
      servicePubkey: FAKE_SERVICE_PUBKEY,
      write: plainWrite,
    });

  it("survives a restart: totals, balances and the rate are persisted and reloaded", async () => {
    const path = ledgerFile();
    const ledger = open(path);
    await ledger.record(await snapshot({ user: 0n, service: 5_000_000n }), WEDNESDAY_NOON_MS);
    await ledger.record(
      await snapshot({ user: 1_100_000n, service: 4_000_000n }),
      WEDNESDAY_NOON_MS + 1,
    );
    const reloaded = open(path);
    expect(reloaded.totals(WEDNESDAY_NOON_MS + 2)).toEqual(ledger.totals(WEDNESDAY_NOON_MS + 2));
    await reloaded.record(await snapshot({ user: 2_200_000n }), WEDNESDAY_NOON_MS + 3);
    expect(reloaded.totals(WEDNESDAY_NOON_MS + 3).totalShannons).toBe(200_000n);
    expect(readFileSync(path, "utf8")).not.toContain(FAKE_USER_PUBKEYS[0]);
  });

  it("keeps the seen and opening sets across a restart, so the rules hold after it", async () => {
    const path = ledgerFile();
    const before = open(path);
    await before.record(await snapshot({ user2: 900n, service: 5_000_000n }), WEDNESDAY_NOON_MS);
    await before.record(
      await snapshot({ user: 0n, userState: OPENING, service: 5_000_000n }),
      WEDNESDAY_NOON_MS + 1,
    );
    await before.record(await snapshot({ service: 5_000_000n }), WEDNESDAY_NOON_MS + 2);
    const saved = loadFeeLedger(path);
    expect([...saved.seenChannelIds]).toEqual([`0x${"12".repeat(32)}`]);
    expect([...saved.openingChannelIds]).toEqual([CHANNEL_ID]);
    const after = open(path);
    await after.record(
      await snapshot({ user: 1_100_000n, user2: 9_900n, service: 5_000_000n }),
      WEDNESDAY_NOON_MS + 3,
    );
    // The channel seen opening counts from 0; the one seen before and gone for a while is a baseline.
    expect(after.totals(WEDNESDAY_NOON_MS + 3).totalShannons).toBe(100_000n);
  });

  it("starts empty when the file does not exist yet", () => {
    expect(loadFeeLedger(ledgerFile())).toEqual(EMPTY_FEE_LEDGER);
  });

  it("loads a well-formed file, the one the refusals below each break in one place", () => {
    const path = ledgerFile();
    writeFileSync(path, JSON.stringify(VALID_FILE));
    const state = loadFeeLedger(path);
    expect(state.seenChannelIds.has(CHANNEL_ID)).toBe(true);
    expect(feeTotals(state, WEDNESDAY_NOON_MS).todayShannons).toBe(100_000n);
  });

  it.each([
    ["not JSON", "{truncated"],
    ["the earlier version", JSON.stringify({ ...VALID_FILE, version: 1 })],
    ["a carry field", JSON.stringify({ ...VALID_FILE, carryShannons: "0" })],
    ["no fee rate field", JSON.stringify({ ...VALID_FILE, feeRatePpm: undefined })],
    ["a fee rate that is not a whole number", JSON.stringify({ ...VALID_FILE, feeRatePpm: "0.1" })],
    ["no days", JSON.stringify({ ...VALID_FILE, days: undefined })],
    [
      "a negative rise",
      JSON.stringify({ ...VALID_FILE, days: { "2026-12-09": { "1000": "-5" } } }),
    ],
    ["a day without rates", JSON.stringify({ ...VALID_FILE, days: { "2026-12-09": "5" } })],
    [
      "a balance kept as an object",
      JSON.stringify({ ...VALID_FILE, balances: { [CHANNEL_ID]: {} } }),
    ],
    ["no seen set", JSON.stringify({ ...VALID_FILE, seenChannelIds: undefined })],
    ["a seen set that is not a list", JSON.stringify({ ...VALID_FILE, seenChannelIds: "0x00" })],
    [
      "a seen id that is not a channel id",
      JSON.stringify({ ...VALID_FILE, seenChannelIds: [CHANNEL_ID, 7] }),
    ],
    [
      "a seen id twice",
      JSON.stringify({ ...VALID_FILE, seenChannelIds: [CHANNEL_ID, CHANNEL_ID] }),
    ],
    ["no opening set", JSON.stringify({ ...VALID_FILE, openingChannelIds: undefined })],
    ["an opening id of the wrong type", JSON.stringify({ ...VALID_FILE, openingChannelIds: [{}] })],
    [
      "a balance for a channel not in the seen set",
      JSON.stringify({ ...VALID_FILE, seenChannelIds: [] }),
    ],
  ])("refuses a ledger file holding %s with FEE_LEDGER_FILE_CORRUPT", (_name, body) => {
    const path = ledgerFile();
    writeFileSync(path, body);
    let caught: unknown;
    try {
      loadFeeLedger(path);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(FeeLedgerError);
    expect((caught as FeeLedgerError).code).toBe("FEE_LEDGER_FILE_CORRUPT");
  });

  it("reports a failed write with FEE_LEDGER_FILE_UNWRITABLE and keeps the totals in memory", async () => {
    const ledger = createFeeLedger({
      path: ledgerFile(),
      state: EMPTY_FEE_LEDGER,
      servicePubkey: FAKE_SERVICE_PUBKEY,
      write: () => Promise.reject(new Error("disk full")),
    });
    await expect(
      ledger.record(await snapshot({ user: 0n, service: 1n }), WEDNESDAY_NOON_MS),
    ).rejects.toMatchObject({ code: "FEE_LEDGER_FILE_UNWRITABLE" });
    expect(ledger.totals(WEDNESDAY_NOON_MS).sinceMs).toBe(WEDNESDAY_NOON_MS);
  });
});
