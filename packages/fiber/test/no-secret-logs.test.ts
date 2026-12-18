import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeInstance } from "#test/fixtures/fake-fiber-instance.ts";
import {
  GET_PAYMENT_SUCCESS,
  NEW_INVOICE_SHA256,
  NODE_INFO,
  PARSE_INVOICE_SHA256,
  SEND_PAYMENT_DRY_RUN,
} from "#test/fixtures/fnn-0-10-1.ts";
import { startInPageNode } from "#src/in-page-node.ts";
import { createUserChannelOps } from "#src/user-channel.ts";

const KEYS = { nodeKey: new Uint8Array(32).fill(0xa1), ckbKey: new Uint8Array(32).fill(0xb2) };
const INVOICE = NEW_INVOICE_SHA256.reply.result.invoice_address;
const PREIMAGE = GET_PAYMENT_SUCCESS.reply.result.payment_preimage;
const NOW_MS = Number(BigInt(NEW_INVOICE_SHA256.reply.result.invoice.data.timestamp)) + 1000;
const CLOSE_SCRIPT = {
  code_hash: `0x${"9b".repeat(32)}`,
  hash_type: "type",
  args: "0xf949a9cc83edefcd580eb3f0f3bae187c4d008db",
} as const;

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("logs of the in-page node wrapper", () => {
  it("never contain keys, preimages or invoices on success and error paths", async () => {
    const consoleText: string[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        consoleText.push(args.map(String).join(" "));
      });
    }
    const lines: string[] = [];
    let sends = 0;
    const fiber = fakeInstance(new Map(), {
      extra: {
        ["parse_invoice"]: () => PARSE_INVOICE_SHA256.reply.result,
        ["send_payment"]: (params) => {
          sends++;
          if (sends === 3) throw new Error(`Invalid invoice ${INVOICE} preimage ${PREIMAGE}`);
          return params.dry_run === true
            ? { ...SEND_PAYMENT_DRY_RUN.reply.result, fee: "0x0" }
            : SEND_PAYMENT_DRY_RUN.reply.result;
        },
        ["get_payment"]: () => GET_PAYMENT_SUCCESS.reply.result,
        ["shutdown_channel"]: () => null,
      },
    });
    const started = await startInPageNode({
      fiber,
      config: "fiber: {}",
      keys: KEYS,
      databasePrefix: "/logs",
      startTimeoutMs: 50,
      knownChannelIds: [],
      logger: (entry) => lines.push(JSON.stringify(entry)),
    });
    if (!("started" in started)) throw new Error("expected a started node");
    const ops = createUserChannelOps({
      client: started.started.client,
      intervals: { pollIntervalMs: 1, openTimeoutMs: 20, payTimeoutMs: 20, closeTimeoutMs: 20 },
      logger: (line) => lines.push(line),
      nowMs: () => NOW_MS,
    });
    const opened = await ops.openOneWayChannel({
      resellerPubkey: NODE_INFO.reply.result.pubkey,
      resellerAddress: "/ip4/127.0.0.1/tcp/8228/ws",
      fundingShannons: 1n,
      minFundingShannons: 1n,
    });
    const quote = {
      amountShannons: 100_000_000n,
      payeePublicKey: NODE_INFO.reply.result.pubkey,
      currency: "Fibd" as const,
      routingFeeShannons: 0n,
    };
    const paid = await ops.pay({ invoice: INVOICE, quote, maxFeeRatePerThousand: 150n });
    const refused = await ops
      .pay({ invoice: INVOICE, quote, maxFeeRatePerThousand: 150n })
      .catch((error: unknown) => error);
    await ops.closeChannel({ channelId: `0x${"01".padStart(64, "0")}`, closeScript: CLOSE_SCRIPT });

    expect(opened).toMatchObject({ outcome: "reached" });
    expect(paid).toMatchObject({ outcome: "reached" });
    expect(refused).toMatchObject({ code: "RPC_ERROR" });
    const captured = [...lines, ...consoleText, (refused as Error).message].join("\n");
    expect(lines.length).toBeGreaterThan(5);
    for (const secret of [
      hex(KEYS.nodeKey),
      hex(KEYS.ckbKey),
      PREIMAGE.slice(2),
      INVOICE,
      INVOICE.slice(0, 24),
    ]) {
      expect(captured.toLowerCase()).not.toContain(secret.toLowerCase());
    }
  });
});
