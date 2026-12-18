import { describe, expect, it } from "vitest";
import {
  readPendingChat,
  toStoredPendingChat,
  type PendingChat,
} from "#src/shared/node/pending-chat.ts";

const PAID: PendingChat = {
  messageId: "message-1",
  model: "fast-chat",
  prompt: "Hello",
  invoice: "fibt1example0invoice",
  token: "ab".repeat(40),
  priceUsdMicros: 1_200n,
  priceShannons: 1_500_000_000n,
  quotedFeeShannons: 30_000_000n,
  askedAtMs: 1_800_000_000_000,
  paymentHash: `0x${"12".repeat(32)}`,
  isPaymentObserved: true,
  preimageHex: `0x${"34".repeat(32)}`,
  paidFeeShannons: 1_500_000n,
  paidAtMs: 1_800_000_001_000,
};

describe("pending chat record", () => {
  it("keeps the workspace and the agent a message was sent with", () => {
    const tagged = { ...PAID, workspaceId: "ws-1", agentName: "Market Analyst" };
    expect(readPendingChat(toStoredPendingChat(tagged))).toEqual(tagged);
  });

  it("reads back what it stored", () => {
    expect(readPendingChat(toStoredPendingChat(PAID))).toEqual(PAID);
  });

  it("reads a record saved in whole cents as millionths of a dollar", () => {
    const stored = { ...toStoredPendingChat(PAID), priceUsdMicros: undefined, priceUsdCents: "1" };
    expect(readPendingChat(stored)).toEqual({
      ...PAID,
      priceUsdMicros: 10_000n,
    });
  });

  it.each([
    ["a bad payment hash", { paymentHash: "0x12" }],
    ["a negative amount", { priceShannons: "-1" }],
    ["a float amount", { quotedFeeShannons: "1.5" }],
    ["a preimage without its fee", { paidFeeShannons: undefined }],
  ])("reads a record with %s as none", (_, change) => {
    expect(readPendingChat({ ...toStoredPendingChat(PAID), ...change })).toBeUndefined();
  });
});
