import { describe, expect, it } from "vitest";
import { createFiberClient } from "#src/fiber-rpc-client.ts";
import { createFiberJsTransport } from "#src/fiber-js-transport.ts";
import { fakeNode } from "#test/fixtures/fake-fiber-js.ts";
import { NEW_INVOICE_SHA256 } from "#test/fixtures/fnn-0-10-1.ts";
import { isOutcomeUnknown } from "#src/rpc-error.ts";
import type { FiberRpcLogEntry } from "#src/rpc-transport.ts";

const INVOICE = NEW_INVOICE_SHA256.reply.result.invoice_address;

function clientFor(fail: () => never) {
  const logs: FiberRpcLogEntry[] = [];
  const node = fakeNode({ ["send_payment"]: fail, ["node_info"]: () => ({ version: 1 }) });
  const client = createFiberClient(
    createFiberJsTransport({ node, logger: (entry) => logs.push(entry) }),
  );
  return { client, logs, node };
}

describe("createFiberJsTransport", () => {
  it("calls invokeCommand with the method and its params wrapped in an array", async () => {
    const { client, node } = clientFor(() => {
      throw new Error("x");
    });
    await client.sendPayment({ invoice: INVOICE, max_fee_rate: 150n }).catch(() => undefined);
    expect(node.calls).toEqual([
      { name: "send_payment", args: [{ invoice: INVOICE, max_fee_rate: "0x96" }] },
    ]);
  });

  it.each([
    "Fiber not started",
    "Fiber is stopping or stopped",
    "Fiber worker failed",
    "Unable to deserialize Fiber worker response",
    "Fiber stop timed out after 30 seconds; workers terminated, safe backup is not guaranteed",
  ])("maps the worker message %j to RPC_NETWORK, outcome unknown", async (message) => {
    const { client } = clientFor(() => {
      throw new Error(message);
    });
    const error: unknown = await client
      .sendPayment({ invoice: INVOICE, max_fee_rate: 150n })
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "RPC_NETWORK" });
    expect(isOutcomeUnknown(error)).toBe(true);
  });

  it("maps a node refusal to RPC_ERROR and redacts the invoice from text and log", async () => {
    const { client, logs } = clientFor(() => {
      throw new Error(`Invalid invoice ${INVOICE}`);
    });
    const error: unknown = await client
      .sendPayment({ invoice: INVOICE, max_fee_rate: 150n })
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "RPC_ERROR" });
    expect((error as Error).message).not.toContain(INVOICE.slice(0, 24));
    expect(JSON.stringify(logs)).not.toContain(INVOICE.slice(0, 24));
    expect(logs[0]).toMatchObject({
      method: "send_payment",
      outcome: "error",
      errorCode: "RPC_ERROR",
    });
  });

  it("rejects a malformed reply as RPC_INVALID_RESPONSE", async () => {
    const { client } = clientFor(() => {
      throw new Error("x");
    });
    await expect(client.nodeInfo()).rejects.toMatchObject({ code: "RPC_INVALID_RESPONSE" });
  });

  it("reads an undefined reply as null for methods that return None", async () => {
    const node = fakeNode({ ["connect_peer"]: () => undefined });
    const client = createFiberClient(createFiberJsTransport({ node }));
    await expect(
      client.connectPeer({ address: "/ip4/127.0.0.1/tcp/1/ws" }),
    ).resolves.toBeUndefined();
  });
});
