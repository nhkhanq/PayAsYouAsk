import type { StoredNode } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import {
  hasBackupFor,
  readBackupMark,
  shouldAskForBackup,
  toBackupMarkRecord,
} from "#src/shared/node/backup-mark.ts";

const PREFIX = "payasyouask:testnet:one";
const CHANNEL = { channelId: `0x${"22".repeat(32)}`, peerPubkey: `02${"aa".repeat(32)}` };

function storedWith(channels: StoredNode["knownChannels"]): StoredNode {
  return {
    keys: { nodeKey: new Uint8Array(32).fill(1), ckbKey: new Uint8Array(32).fill(2) },
    databasePrefix: PREFIX,
    knownChannels: channels,
  };
}

describe("shouldAskForBackup", () => {
  it("asks once a channel exists and no backup was saved", () => {
    expect(shouldAskForBackup(storedWith([CHANNEL]), undefined)).toBe(true);
  });

  it("does not ask when the backup mark names the same storage prefix", () => {
    expect(shouldAskForBackup(storedWith([CHANNEL]), { databasePrefix: PREFIX })).toBe(false);
  });

  it("asks again when the mark names another prefix, as the keys changed", () => {
    const mark = { databasePrefix: "payasyouask:testnet:old" };
    expect(shouldAskForBackup(storedWith([CHANNEL]), mark)).toBe(true);
    expect(hasBackupFor(mark, storedWith([]))).toBe(false);
  });

  it("does not ask before any channel exists, or with no keys", () => {
    expect(shouldAskForBackup(storedWith([]), undefined)).toBe(false);
    expect(shouldAskForBackup(undefined, undefined)).toBe(false);
  });
});

describe("readBackupMark", () => {
  it("reads back what was written", () => {
    expect(readBackupMark(toBackupMarkRecord({ databasePrefix: PREFIX }))).toEqual({
      databasePrefix: PREFIX,
    });
  });

  it.each([undefined, null, "x", {}, { version: 2, databasePrefix: PREFIX }, { version: 1 }])(
    "treats %j as no mark",
    (value) => {
      expect(readBackupMark(value)).toBeUndefined();
    },
  );
});
