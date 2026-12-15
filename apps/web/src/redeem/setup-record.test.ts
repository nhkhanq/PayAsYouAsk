import { formatVoucherCode, VOUCHER_BYTES } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import {
  isOpenUnlisted,
  isSetupInFlight,
  isSetupInProgress,
  isStoppedUnresolved,
  readSetupRecord,
  SETUP_RECORD_VERSION,
  toSetupRecord,
  type SetupRecord,
} from "#src/redeem/setup-record.ts";

const CODE = formatVoucherCode(Uint8Array.from({ length: VOUCHER_BYTES }, (_, index) => index));
const TX_HASH = `0x${"ab".repeat(32)}`;
const CHANNEL_ID = `0x${"cd".repeat(32)}`;
const PRIOR_ID = `0x${"ef".repeat(32)}`;

const TRANSFER: SetupRecord = {
  step: "transfer",
  txHash: TX_HASH,
  amountShannons: 15_000_000_000n,
  reserveShannons: 10_000_000_000n,
  valueUsdCents: 100n,
  isRateSimulated: true,
  resellerPubkey: `02${"aa".repeat(32)}`,
  resellerAddress: "/dns4/reseller.example/tcp/443/wss/p2p/QmPeer",
  startedAtMs: 1_765_000_000_000,
};

const CHANNEL: SetupRecord = { ...TRANSFER, step: "channel", priorChannelIds: [PRIOR_ID] };
const READY: SetupRecord = { ...CHANNEL, step: "ready", channelId: CHANNEL_ID };

describe("setup record", () => {
  it.each([
    ["transfer", TRANSFER],
    ["channel", CHANNEL],
    ["channel with a known channel id", { ...CHANNEL, channelId: CHANNEL_ID }],
    ["ready", READY],
    [
      "a setup that closed an earlier channel into this one",
      { ...CHANNEL, mergedChannelIds: [PRIOR_ID] },
    ],
    [
      "a stopped setup whose open was asked",
      { ...CHANNEL, channelId: CHANNEL_ID, openAskedAtMs: 7000, isDiscarded: true },
    ],
  ])("keeps every field of the %s step through a round trip", (_case, record) => {
    const read = readSetupRecord(structuredClone(toSetupRecord(record)));
    expect(read).toEqual(record);
    expect(typeof read?.amountShannons).toBe("bigint");
    expect(typeof read?.reserveShannons).toBe("bigint");
    expect(typeof read?.valueUsdCents).toBe("bigint");
  });

  it("never holds a voucher code", () => {
    const stored = JSON.stringify(toSetupRecord(READY));
    expect(stored).not.toContain("code");
    expect(stored.toUpperCase()).not.toContain(CODE.slice(5));
  });

  const stored = toSetupRecord(TRANSFER);
  it.each([
    ["another version", { ...stored, version: SETUP_RECORD_VERSION + 1 }],
    ["no tx hash", { ...stored, txHash: undefined }],
    ["a tx hash that is not hex", { ...stored, txHash: `0x${"zz".repeat(32)}` }],
    ["a negative amount", { ...stored, amountShannons: "-1" }],
    ["a fractional amount", { ...stored, amountShannons: "1.5" }],
    ["an amount as a number", { ...stored, amountShannons: 15 }],
    ["an unknown step", { ...stored, step: "code" }],
    ["a ready step without a channel", { ...stored, step: "ready" }],
    ["a malformed channel id", { ...stored, channelId: "0x12" }],
    ["a malformed prior channel id", { ...stored, priorChannelIds: ["0x12"] }],
    ["a malformed merged channel id", { ...stored, mergedChannelIds: ["0x12"] }],
    ["a malformed reseller key", { ...stored, resellerPubkey: "02ab" }],
    ["a fractional start time", { ...stored, startedAtMs: 1.5 }],
    ["a fractional open time", { ...stored, openAskedAtMs: 1.5 }],
    ["a stopped flag that is not true", { ...stored, isDiscarded: "yes" }],
    ["null", null],
    ["a string", "transfer"],
  ])("reads %s as no record", (_case, value) => {
    expect(readSetupRecord(value)).toBeUndefined();
  });
});

describe("what a saved setup means for the keys", () => {
  const ASKED: SetupRecord = { ...CHANNEL, openAskedAtMs: 7000 };

  const STOPPED_ASKED: SetupRecord = { ...ASKED, isDiscarded: true };
  const LISTED: SetupRecord = { ...ASKED, channelId: `0x${"cd".repeat(32)}` };

  // [case, record, in progress, in flight, stopped and unresolved, open not listed yet]
  it.each<[string, SetupRecord | undefined, boolean, boolean, boolean, boolean]>([
    ["no record", undefined, false, false, false, false],
    ["a transfer on its way", TRANSFER, true, true, false, false],
    ["money arrived, no open asked yet", CHANNEL, true, false, false, false],
    ["a channel being opened", ASKED, true, true, false, true],
    ["a channel listed while opening", LISTED, true, true, false, false],
    ["a ready setup", READY, false, false, false, false],
    [
      "a stopped transfer, not settled yet",
      { ...TRANSFER, isDiscarded: true },
      false,
      true,
      true,
      false,
    ],
    [
      "a stopped setup with its money on the key",
      { ...CHANNEL, isDiscarded: true },
      false,
      false,
      false,
      false,
    ],
    ["a stopped open, not settled yet", STOPPED_ASKED, false, true, true, true],
    [
      "a stopped open with its channel listed",
      { ...LISTED, isDiscarded: true },
      false,
      true,
      true,
      false,
    ],
  ])(
    "reads %s for the keys, a new code and a withdrawal",
    (_case, record, isInProgress, isInFlight, isUnresolved, isUnlisted) => {
      expect(isSetupInProgress(record)).toBe(isInProgress);
      expect(isSetupInFlight(record)).toBe(isInFlight);
      expect(isStoppedUnresolved(record)).toBe(isUnresolved);
      expect(isOpenUnlisted(record)).toBe(isUnlisted);
    },
  );
});
