import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createFiberRpcClient, type FiberRpcClient } from "#src/fiber-rpc-client.ts";
import {
  ABANDON_CHANNEL_OK,
  BUILD_ROUTER,
  BUILD_ROUTER_NO_PATH,
  CANCEL_INVOICE_CANCELLED,
  CONNECT_PEER_OK,
  CANCEL_INVOICE_NOT_OPEN,
  FIXTURE_HOLD_PREIMAGE,
  FIXTURE_PREIMAGE,
  FIXTURE_WALLET_CELL_DEPS,
  FIXTURE_WALLET_LOCK,
  GET_INVOICE_NOT_FOUND,
  GET_PAYMENT_SUCCESS,
  GET_INVOICE_OPEN,
  GRAPH_CHANNELS,
  GRAPH_CHANNELS_INVALID_PARAMS,
  LIST_CHANNELS,
  LIST_CHANNELS_INVALID_PARAMS,
  LIST_PEERS,
  NEW_INVOICE_EXISTS,
  NEW_INVOICE_HOLD,
  NEW_INVOICE_SHA256,
  NODE_INFO,
  OPEN_CHANNEL_OK,
  OPEN_CHANNEL_WITH_EXTERNAL_FUNDING_OK,
  PARSE_INVOICE_SHA256,
  SEND_PAYMENT_DRY_RUN,
  SEND_PAYMENT_NO_PATH,
  SETTLE_INVOICE_CANCELLED,
  SETTLE_INVOICE_OK,
  SHUTDOWN_CHANNEL_OK,
  stubFetch,
  SUBMIT_SIGNED_FUNDING_TX_OK,
  UNAUTHORIZED,
  UPDATE_CHANNEL_OK,
  type FetchStub,
} from "#test/fixtures/fnn-0-10-1.ts";
import { FiberRpcError } from "#src/rpc-error.ts";
import type { FiberRpcLogEntry } from "#src/rpc-transport.ts";
import { CHANNEL_STATE_NAMES, CKB_INVOICE_STATUSES } from "#src/rpc-types.ts";

const URL_LOCAL = "http://127.0.0.1:8227";
const AUTH_TOKEN = "En0KEwoEMTIzNBgDIgkKBwgKEgMYgAgSJAgAEiB";
const SHA256_HASH = NEW_INVOICE_SHA256.reply.result.invoice.data.payment_hash;
const HOLD_HASH = NEW_INVOICE_HOLD.reply.result.invoice.data.payment_hash;
const CHANNEL_ID = LIST_CHANNELS.reply.result.channels[0]?.channel_id ?? "";
const PEER = NODE_INFO.reply.result.pubkey;

function clientWith(...replies: readonly object[]): { client: FiberRpcClient; stub: FetchStub } {
  const stub = stubFetch(...replies);
  return { client: createFiberRpcClient({ url: URL_LOCAL, fetch: stub.fetch }), stub };
}

async function rejection(promise: Promise<unknown>): Promise<FiberRpcError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof FiberRpcError) return error;
    throw error;
  }
  throw new Error("expected a FiberRpcError");
}

function sha256Hex(hex: string): string {
  return `0x${createHash("sha256")
    .update(Buffer.from(hex.slice(2), "hex"))
    .digest("hex")}`;
}

const INVOICE_PARAMS = {
  amount: 100000000n,
  currency: "Fibd",
  description: "fixture",
  expiry: 3600n,
  final_expiry_delta: 9600000n,
  hash_algorithm: "sha256",
} as const;
const WITH_PREIMAGE = { ...INVOICE_PARAMS, payment_preimage: FIXTURE_PREIMAGE };

describe("newInvoice", () => {
  it("decodes the recorded sha256 invoice", async () => {
    const { client } = clientWith(NEW_INVOICE_SHA256.reply);

    const result = await client.newInvoice({
      ...INVOICE_PARAMS,
      payment_preimage: FIXTURE_PREIMAGE,
    });

    expect(result.invoice_address).toBe(NEW_INVOICE_SHA256.reply.result.invoice_address);
    expect(result.invoice.currency).toBe("Fibd");
    expect(result.invoice.amount).toBe(100000000n);
    expect(result.invoice.data.timestamp).toBe(0x1a242cbe930n);
    expect(result.invoice.data.payment_hash).toBe(SHA256_HASH);
    expect(result.invoice.data.attrs).toEqual([
      { description: "fixture" },
      { expiry_time: 3600n },
      { final_htlc_minimum_expiry_delta: 9600000n },
      { hash_algorithm: "sha256" },
      { payee_public_key: PEER },
    ]);
  });

  it("matches the recorded payment hash to sha256 of the fixture preimage", () => {
    expect(sha256Hex(FIXTURE_PREIMAGE)).toBe(SHA256_HASH);
    expect(sha256Hex(FIXTURE_HOLD_PREIMAGE)).toBe(HOLD_HASH);
  });

  it("encodes bigints as lowercase 0x hex and sends hash_algorithm", async () => {
    const { client, stub } = clientWith(NEW_INVOICE_SHA256.reply);

    await client.newInvoice({ ...INVOICE_PARAMS, payment_preimage: FIXTURE_PREIMAGE });

    expect(stub.requests[0]?.body.method).toBe("new_invoice");
    expect(stub.requests[0]?.body.params).toEqual([
      {
        amount: "0x5f5e100",
        currency: "Fibd",
        description: "fixture",
        expiry: "0xe10",
        final_expiry_delta: "0x927c00",
        hash_algorithm: "sha256",
        payment_preimage: FIXTURE_PREIMAGE,
      },
    ]);
  });

  it("sends no payment_preimage key for a hold invoice", async () => {
    const { client, stub } = clientWith(NEW_INVOICE_HOLD.reply);

    const result = await client.newInvoice({
      ...INVOICE_PARAMS,
      amount: 50000000n,
      payment_hash: HOLD_HASH,
    });

    expect(result.invoice.data.payment_hash).toBe(HOLD_HASH);
    expect(stub.requests[0]?.body.params[0]).not.toHaveProperty("payment_preimage");
    expect(stub.requests[0]?.body.params[0]).toHaveProperty("payment_hash", HOLD_HASH);
  });

  it("refuses both a preimage and a hash before sending anything", async () => {
    const { client, stub } = clientWith(NEW_INVOICE_SHA256.reply);
    const params = {
      ...INVOICE_PARAMS,
      payment_preimage: FIXTURE_PREIMAGE,
      payment_hash: HOLD_HASH,
    };

    const error = await rejection(client.newInvoice(params as never));

    expect(error.code).toBe("RPC_INVALID_PARAMS");
    expect(stub.requests).toHaveLength(0);
  });

  it("refuses neither a preimage nor a hash, so a lost reply can still be looked up", async () => {
    const { client, stub } = clientWith(NEW_INVOICE_SHA256.reply);

    const error = await rejection(client.newInvoice(INVOICE_PARAMS as never));

    expect(error.code).toBe("RPC_INVALID_PARAMS");
    expect(stub.requests).toHaveLength(0);
  });

  it.each([[-1n], [2n ** 128n]])("refuses the amount %s before sending", async (amount) => {
    const { client, stub } = clientWith(NEW_INVOICE_SHA256.reply);

    const error = await rejection(client.newInvoice({ ...WITH_PREIMAGE, amount }));

    expect(error.code).toBe("RPC_INVALID_PARAMS");
    expect(stub.requests).toHaveLength(0);
  });

  it("refuses an amount that is not a bigint", async () => {
    const { client } = clientWith(NEW_INVOICE_SHA256.reply);
    const params = { ...WITH_PREIMAGE, amount: 1.5 };

    expect((await rejection(client.newInvoice(params as never))).code).toBe("RPC_INVALID_PARAMS");
  });

  it("throws RPC_ERROR for the recorded duplicate invoice reply", async () => {
    const { client } = clientWith(NEW_INVOICE_EXISTS.reply);

    const error = await rejection(
      client.newInvoice({ ...INVOICE_PARAMS, payment_preimage: FIXTURE_PREIMAGE }),
    );

    expect(error.code).toBe("RPC_ERROR");
    expect(error.message).toContain("invoice already exists");
  });

  it("refuses a reply whose payment hash is missing, naming the path", async () => {
    const reply = structuredClone(NEW_INVOICE_SHA256.reply);
    Reflect.deleteProperty(reply.result.invoice.data, "payment_hash");
    const { client } = clientWith(reply);

    const error = await rejection(client.newInvoice(WITH_PREIMAGE));

    expect(error.code).toBe("RPC_INVALID_RESPONSE");
    expect(error.message).toContain("invoice.data.payment_hash");
  });

  it("refuses an unknown invoice attribute", async () => {
    const reply = structuredClone(NEW_INVOICE_SHA256.reply);
    (reply.result.invoice.data.attrs as object[]).push({ surprise: "0x1" });
    const { client } = clientWith(reply);

    const error = await rejection(client.newInvoice(WITH_PREIMAGE));

    expect(error.code).toBe("RPC_INVALID_RESPONSE");
    expect(error.message).toContain("invoice.data.attrs[5]");
  });

  it("refuses an amount of the wrong type", async () => {
    const reply = structuredClone(NEW_INVOICE_SHA256.reply);
    (reply.result.invoice as { amount: unknown }).amount = 100000000;
    const { client } = clientWith(reply);

    const error = await rejection(client.newInvoice(WITH_PREIMAGE));

    expect(error.code).toBe("RPC_INVALID_RESPONSE");
    expect(error.message).toContain("invoice.amount");
  });
});

describe("getInvoice", () => {
  it.each(CKB_INVOICE_STATUSES)("decodes the status %s", async (status) => {
    const reply = structuredClone(GET_INVOICE_OPEN.reply);
    reply.result.status = status;
    const { client, stub } = clientWith(reply);

    const result = await client.getInvoice(SHA256_HASH);

    expect(result.status).toBe(status);
    expect(result.invoice.data.payment_hash).toBe(SHA256_HASH);
    expect(stub.requests[0]?.body.params).toEqual([{ payment_hash: SHA256_HASH }]);
  });

  it("refuses an unknown status", async () => {
    const reply = structuredClone(GET_INVOICE_OPEN.reply);
    reply.result.status = "Settled";
    const { client } = clientWith(reply);

    const error = await rejection(client.getInvoice(SHA256_HASH));

    expect(error.code).toBe("RPC_INVALID_RESPONSE");
    expect(error.message).toContain("status");
  });

  it("logs a reply refused by validation as an error, not as ok", async () => {
    const reply = structuredClone(GET_INVOICE_OPEN.reply);
    reply.result.status = "Settled";
    const entries: FiberRpcLogEntry[] = [];
    const client = createFiberRpcClient({
      url: URL_LOCAL,
      fetch: stubFetch(reply).fetch,
      logger: (entry) => entries.push(entry),
    });

    await rejection(client.getInvoice(SHA256_HASH));

    expect(entries).toEqual([
      expect.objectContaining({ outcome: "error", errorCode: "RPC_INVALID_RESPONSE" }),
    ]);
  });

  it("throws RPC_ERROR for the recorded invoice not found reply", async () => {
    const { client } = clientWith(GET_INVOICE_NOT_FOUND.reply);

    const error = await rejection(client.getInvoice(`0x${"00".repeat(31)}01`));

    expect(error.code).toBe("RPC_ERROR");
    expect(error.rpcCode).toBe(-32000);
    expect(error.message).toContain("invoice not found");
  });

  it("refuses a payment hash that is not 0x and 64 hex digits before sending", async () => {
    const { client, stub } = clientWith(GET_INVOICE_OPEN.reply);

    expect((await rejection(client.getInvoice("abc"))).code).toBe("RPC_INVALID_PARAMS");
    expect(stub.requests).toHaveLength(0);
  });
});

describe("cancelInvoice", () => {
  it("returns the recorded Cancelled status", async () => {
    const { client, stub } = clientWith(CANCEL_INVOICE_CANCELLED.reply);

    const result = await client.cancelInvoice(SHA256_HASH);

    expect(result.status).toBe("Cancelled");
    expect(stub.requests[0]?.body.method).toBe("cancel_invoice");
  });

  it("throws RPC_ERROR for the recorded reply on an invoice already cancelled", async () => {
    const { client } = clientWith(CANCEL_INVOICE_NOT_OPEN.reply);

    const error = await rejection(client.cancelInvoice(SHA256_HASH));

    expect(error.code).toBe("RPC_ERROR");
    expect(error.message).toContain("current status: Cancelled");
  });
});

describe("settleInvoice", () => {
  it("returns undefined for a null result", async () => {
    const { client, stub } = clientWith(SETTLE_INVOICE_OK.reply);

    await expect(
      client.settleInvoice({ payment_hash: HOLD_HASH, payment_preimage: FIXTURE_HOLD_PREIMAGE }),
    ).resolves.toBeUndefined();
    expect(stub.requests[0]?.body.params).toEqual([
      { payment_hash: HOLD_HASH, payment_preimage: FIXTURE_HOLD_PREIMAGE },
    ]);
  });

  it("throws RPC_ERROR when the invoice is already cancelled", async () => {
    const { client } = clientWith(SETTLE_INVOICE_CANCELLED.reply);

    const error = await rejection(
      client.settleInvoice({ payment_hash: HOLD_HASH, payment_preimage: FIXTURE_HOLD_PREIMAGE }),
    );

    expect(error.code).toBe("RPC_ERROR");
    expect(error.message).toContain("Invoice is already cancelled");
  });

  it("refuses a result that is not null", async () => {
    const { client } = clientWith({ jsonrpc: "2.0", id: 1, result: {} });

    const error = await rejection(
      client.settleInvoice({ payment_hash: HOLD_HASH, payment_preimage: FIXTURE_HOLD_PREIMAGE }),
    );

    expect(error.code).toBe("RPC_INVALID_RESPONSE");
  });
});

describe("listChannels", () => {
  it("decodes the recorded channel", async () => {
    const { client } = clientWith(LIST_CHANNELS.reply);

    const [channel] = await client.listChannels();

    expect(channel).toMatchObject({
      channel_id: CHANNEL_ID,
      is_public: true,
      is_one_way: false,
      state: { state_name: "ChannelReady", state_flags: [] },
      local_balance: 0x306dc4200n,
      remote_balance: 0x649534e00n,
      created_at: 0x1a2021d7fden,
      tlc_expiry_delta: 0xdbba00n,
      funding_udt_type_script: undefined,
      shutdown_transaction_hash: undefined,
      failure_detail: undefined,
    });
    expect(channel?.pending_tlcs[0]).toMatchObject({
      id: 0xcn,
      amount: 0x3b9aca00n,
      status: { Inbound: "RemoveAckConfirmed" },
      forwarding_channel_id: undefined,
    });
  });

  it.each(CHANNEL_STATE_NAMES)("decodes the state %s", async (stateName) => {
    const reply = structuredClone(LIST_CHANNELS.reply);
    const [first] = reply.result.channels;
    if (first !== undefined) first.state.state_name = stateName;
    const { client } = clientWith(reply);

    const [channel] = await client.listChannels();

    expect(channel?.state.state_name).toBe(stateName);
  });

  it("reads state flags given as a list or as A | B", async () => {
    const asList = structuredClone(LIST_CHANNELS.reply);
    const asText = structuredClone(LIST_CHANNELS.reply);
    Object.assign(asList.result.channels[0]?.state ?? {}, { state_flags: ["PublicChannel"] });
    Object.assign(asText.result.channels[0]?.state ?? {}, {
      state_flags: "OUR_SHUTDOWN_SENT | THEIR_SHUTDOWN_SENT",
    });
    const { client } = clientWith(asList, asText);

    expect((await client.listChannels())[0]?.state.state_flags).toEqual(["PublicChannel"]);
    expect((await client.listChannels())[0]?.state.state_flags).toEqual([
      "OUR_SHUTDOWN_SENT",
      "THEIR_SHUTDOWN_SENT",
    ]);
  });

  it("decodes an outbound TLC status", async () => {
    const reply = structuredClone(LIST_CHANNELS.reply);
    Object.assign(reply.result.channels[0]?.pending_tlcs[0] ?? {}, {
      status: { Outbound: "Committed" },
    });
    const { client } = clientWith(reply);

    const [channel] = await client.listChannels();

    expect(channel?.pending_tlcs[0]?.status).toEqual({ Outbound: "Committed" });
  });

  it("refuses an unknown state name", async () => {
    const reply = structuredClone(LIST_CHANNELS.reply);
    const [first] = reply.result.channels;
    if (first !== undefined) first.state.state_name = "Foo";
    const { client } = clientWith(reply);

    const error = await rejection(client.listChannels());

    expect(error.code).toBe("RPC_INVALID_RESPONSE");
    expect(error.message).toContain("channels[0].state.state_name");
  });

  it("throws RPC_ERROR for the recorded invalid params reply without its data", async () => {
    const { client } = clientWith(LIST_CHANNELS_INVALID_PARAMS.reply);

    const error = await rejection(client.listChannels({ include_closed: true }));

    expect(error.code).toBe("RPC_ERROR");
    expect(error.rpcCode).toBe(-32602);
    expect(error.message).not.toContain("failed to decode");
  });

  it("refuses include_closed with only_pending before sending", async () => {
    const { client, stub } = clientWith(LIST_CHANNELS.reply);

    const error = await rejection(
      client.listChannels({ include_closed: true, only_pending: true }),
    );

    expect(error.code).toBe("RPC_INVALID_PARAMS");
    expect(stub.requests).toHaveLength(0);
  });
});

describe("openChannel", () => {
  it("returns the temporary channel id and encodes amounts", async () => {
    const { client, stub } = clientWith(OPEN_CHANNEL_OK.reply);

    const result = await client.openChannel({
      pubkey: PEER,
      funding_amount: 50000000000n,
      public: true,
      tlc_fee_proportional_millionths: 1000n,
    });

    expect(result.temporary_channel_id).toBe(OPEN_CHANNEL_OK.reply.result.temporary_channel_id);
    expect(stub.requests[0]?.body.params).toEqual([
      {
        pubkey: PEER,
        funding_amount: "0xba43b7400",
        public: true,
        tlc_fee_proportional_millionths: "0x3e8",
      },
    ]);
  });

  it("throws RPC_UNAUTHORIZED when the token lacks the right", async () => {
    const { client } = clientWith(UNAUTHORIZED.reply);

    const error = await rejection(client.openChannel({ pubkey: PEER, funding_amount: 1n }));

    expect(error.code).toBe("RPC_UNAUTHORIZED");
  });
});

describe("external funding", () => {
  const opened = OPEN_CHANNEL_WITH_EXTERNAL_FUNDING_OK.reply.result;
  const params = {
    pubkey: PEER,
    funding_amount: 20_000_000_000n,
    public: false,
    shutdown_script: FIXTURE_WALLET_LOCK,
    funding_lock_script: FIXTURE_WALLET_LOCK,
    funding_lock_script_cell_deps: FIXTURE_WALLET_CELL_DEPS,
    funding_fee_rate: 3000n,
  };

  it("encodes the amount and fee rate as hex and passes scripts and deps unchanged", async () => {
    const { client, stub } = clientWith(OPEN_CHANNEL_WITH_EXTERNAL_FUNDING_OK.reply);

    await client.openChannelWithExternalFunding(params);

    expect(stub.requests[0]?.body.method).toBe("open_channel_with_external_funding");
    expect(stub.requests[0]?.body.params).toEqual([
      {
        pubkey: PEER,
        funding_amount: "0x4a817c800",
        public: false,
        shutdown_script: FIXTURE_WALLET_LOCK,
        funding_lock_script: FIXTURE_WALLET_LOCK,
        funding_lock_script_cell_deps: FIXTURE_WALLET_CELL_DEPS,
        funding_fee_rate: "0xbb8",
      },
    ]);
  });

  it("reads the channel id and the unsigned transaction with every string kept", async () => {
    const { client } = clientWith(OPEN_CHANNEL_WITH_EXTERNAL_FUNDING_OK.reply);

    const result = await client.openChannelWithExternalFunding(params);

    expect(result.channel_id).toBe(opened.channel_id);
    expect(result.unsigned_funding_tx).toEqual(opened.unsigned_funding_tx);
  });

  it("rejects an unsigned transaction without inputs as an invalid response", async () => {
    const withoutInputs: Record<string, unknown> = { ...opened.unsigned_funding_tx };
    delete withoutInputs.inputs;
    const reply = {
      ...OPEN_CHANNEL_WITH_EXTERNAL_FUNDING_OK.reply,
      result: { ...opened, unsigned_funding_tx: withoutInputs },
    };
    const { client } = clientWith(reply);

    const error = await rejection(client.openChannelWithExternalFunding(params));

    expect(error.code).toBe("RPC_INVALID_RESPONSE");
    expect(error.message).toContain("unsigned_funding_tx.inputs");
  });

  it("submits the signed transaction and returns the funding transaction hash", async () => {
    const { client, stub } = clientWith(SUBMIT_SIGNED_FUNDING_TX_OK.reply);
    const signed = { ...opened.unsigned_funding_tx, witnesses: ["0x10", "0x"] };

    const result = await client.submitSignedFundingTx({
      channel_id: opened.channel_id,
      signed_funding_tx: signed,
    });

    expect(result.funding_tx_hash).toBe(SUBMIT_SIGNED_FUNDING_TX_OK.reply.result.funding_tx_hash);
    expect(stub.requests[0]?.body.params).toEqual([
      { channel_id: opened.channel_id, signed_funding_tx: signed },
    ]);
  });

  it("abandons by channel id and reads null", async () => {
    const { client, stub } = clientWith(ABANDON_CHANNEL_OK.reply);

    await expect(client.abandonChannel(opened.channel_id)).resolves.toBeUndefined();
    expect(stub.requests[0]?.body.method).toBe("abandon_channel");
    expect(stub.requests[0]?.body.params).toEqual([{ channel_id: opened.channel_id }]);
  });
});

describe("updateChannel", () => {
  it("returns undefined for a null result", async () => {
    const { client, stub } = clientWith(UPDATE_CHANNEL_OK.reply);

    await expect(
      client.updateChannel({ channel_id: CHANNEL_ID, tlc_fee_proportional_millionths: 20000n }),
    ).resolves.toBeUndefined();
    expect(stub.requests[0]?.body.params).toEqual([
      { channel_id: CHANNEL_ID, tlc_fee_proportional_millionths: "0x4e20" },
    ]);
  });

  it("throws RPC_UNAUTHORIZED when the token lacks the right", async () => {
    const { client } = clientWith(UNAUTHORIZED.reply);

    const error = await rejection(client.updateChannel({ channel_id: CHANNEL_ID, enabled: false }));

    expect(error.code).toBe("RPC_UNAUTHORIZED");
  });
});

describe("shutdownChannel", () => {
  it("returns undefined for a null result", async () => {
    const { client, stub } = clientWith(SHUTDOWN_CHANNEL_OK.reply);

    await expect(
      client.shutdownChannel({ channel_id: CHANNEL_ID, fee_rate: 1000n }),
    ).resolves.toBeUndefined();
    expect(stub.requests[0]?.body.params).toEqual([{ channel_id: CHANNEL_ID, fee_rate: "0x3e8" }]);
  });

  it("throws RPC_UNAUTHORIZED when the token lacks the right", async () => {
    const { client } = clientWith(UNAUTHORIZED.reply);

    const error = await rejection(client.shutdownChannel({ channel_id: CHANNEL_ID }));

    expect(error.code).toBe("RPC_UNAUTHORIZED");
  });
});

describe("nodeInfo", () => {
  it("decodes the recorded node info", async () => {
    const { client, stub } = clientWith(NODE_INFO.reply);

    const info = await client.nodeInfo();

    expect(info).toMatchObject({
      version: "0.10.1",
      pubkey: PEER,
      node_name: "charlie",
      chain_hash: NODE_INFO.reply.result.chain_hash,
      channel_count: 1n,
      peers_count: 2n,
      tlc_fee_proportional_millionths: 1000n,
      default_funding_lock_script: { hash_type: "type" },
    });
    expect(info.udt_cfg_infos[0]).toMatchObject({ name: "RUSD", auto_accept_amount: 1n });
    expect(stub.requests[0]?.body.params).toEqual([{}]);
  });

  it("throws RPC_UNAUTHORIZED without the read right", async () => {
    const { client } = clientWith(UNAUTHORIZED.reply);

    expect((await rejection(client.nodeInfo())).code).toBe("RPC_UNAUTHORIZED");
  });

  it("refuses a pubkey with a 0x prefix", async () => {
    const reply = structuredClone(NODE_INFO.reply);
    reply.result.pubkey = `0x${PEER}`;
    const { client } = clientWith(reply);

    const error = await rejection(client.nodeInfo());

    expect(error.code).toBe("RPC_INVALID_RESPONSE");
    expect(error.message).toContain("node_info.result.pubkey");
  });
});

describe("listPeers", () => {
  it("sends list_peers and returns the connected peers with their address", async () => {
    const { client, stub } = clientWith(LIST_PEERS.reply);

    const result = await client.listPeers();

    expect(stub.requests[0]?.body.method).toBe("list_peers");
    expect(result).toEqual({ peers: LIST_PEERS.reply.result.peers });
  });

  it("throws RPC_INVALID_RESPONSE naming a peer without an address", async () => {
    const reply = structuredClone(LIST_PEERS.reply);
    Reflect.deleteProperty(reply.result.peers[0] ?? {}, "address");
    const { client } = clientWith(reply);

    const error = await rejection(client.listPeers());

    expect(error.code).toBe("RPC_INVALID_RESPONSE");
    expect(error.message).toContain("list_peers.result.peers[0].address");
  });
});

describe("graphChannels", () => {
  it("decodes the recorded channels and cursor", async () => {
    const { client, stub } = clientWith(GRAPH_CHANNELS.reply);

    const result = await client.graphChannels({ limit: 2n });

    expect(result.channels).toHaveLength(2);
    expect(result.channels[0]).toMatchObject({
      capacity: 0x9502f9000n,
      update_info_of_node1: { fee_rate: 1000n, outbound_liquidity: undefined },
      udt_type_script: undefined,
    });
    expect(result.last_cursor).toBe(GRAPH_CHANNELS.reply.result.last_cursor);
    expect(stub.requests[0]?.body.params).toEqual([{ limit: "0x2" }]);
  });

  it("accepts a null update info", async () => {
    const reply = structuredClone(GRAPH_CHANNELS.reply);
    Object.assign(reply.result.channels[0] ?? {}, { update_info_of_node1: null });
    const { client } = clientWith(reply);

    const result = await client.graphChannels();

    expect(result.channels[0]?.update_info_of_node1).toBeUndefined();
  });

  it("throws RPC_ERROR for the recorded invalid params reply", async () => {
    const { client } = clientWith(GRAPH_CHANNELS_INVALID_PARAMS.reply);

    const error = await rejection(client.graphChannels({ after: "0x00" }));

    expect(error.code).toBe("RPC_ERROR");
    expect(error.rpcCode).toBe(-32602);
  });
});

describe("secrets", () => {
  const preimageBare = FIXTURE_PREIMAGE.slice(2);
  const echo = (method: string): object => ({
    jsonrpc: "2.0",
    id: 1,
    error: {
      code: -32602,
      message: `${method} refused ${FIXTURE_PREIMAGE} ${preimageBare.toUpperCase()} ${AUTH_TOKEN}`,
      data: `invalid value ${FIXTURE_PREIMAGE}`,
    },
  });

  it("never logs or puts in an error the preimage, the token or a full invoice", async () => {
    const entries: FiberRpcLogEntry[] = [];
    const consoleSpies = (["log", "info", "warn", "error", "debug", "trace"] as const).map(
      (level) => vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    const stub = stubFetch(
      NEW_INVOICE_SHA256.reply,
      echo("new_invoice"),
      SETTLE_INVOICE_OK.reply,
      echo("settle_invoice"),
    );
    const client = createFiberRpcClient({
      url: URL_LOCAL,
      authToken: AUTH_TOKEN,
      fetch: stub.fetch,
      logger: (entry) => entries.push(entry),
    });
    const settle = { payment_hash: SHA256_HASH, payment_preimage: FIXTURE_PREIMAGE };
    const withPreimage = { ...INVOICE_PARAMS, payment_preimage: FIXTURE_PREIMAGE };

    await client.newInvoice(withPreimage);
    const newInvoiceError = await rejection(client.newInvoice(withPreimage));
    await client.settleInvoice(settle);
    const settleError = await rejection(client.settleInvoice(settle));
    const errors = [newInvoiceError, settleError];

    const written = [...errors.map((error) => error.message), JSON.stringify(entries)]
      .join("\n")
      .toLowerCase();
    expect(written).not.toContain(preimageBare);
    expect(written).not.toContain(AUTH_TOKEN.toLowerCase());
    expect(written).not.toContain(NEW_INVOICE_SHA256.reply.result.invoice_address);
    expect(entries).toHaveLength(4);
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});

describe("payment methods", () => {
  const invoice = NEW_INVOICE_SHA256.reply.result.invoice_address;

  it("sends send_payment with hex quantities and reads the reply", async () => {
    const { client, stub } = clientWith(SEND_PAYMENT_DRY_RUN.reply);
    const result = await client.sendPayment({ invoice, max_fee_rate: 150n, dry_run: true });
    expect(stub.requests[0]?.body.params).toEqual([
      { invoice, max_fee_rate: "0x96", dry_run: true },
    ]);
    expect(result).toMatchObject({
      status: "Created",
      fee: 20_000_000n,
      payment_preimage: undefined,
    });
  });

  it("redacts the invoice from a send_payment error", async () => {
    const reply = {
      ...SEND_PAYMENT_NO_PATH.reply,
      error: { code: -32000, message: `bad ${invoice}` },
    };
    const error = await rejection(
      clientWith(reply).client.sendPayment({ invoice, max_fee_rate: 5n }),
    );
    expect(error.code).toBe("RPC_ERROR");
    expect(error.message).not.toContain(invoice.slice(0, 24));
  });

  it("reads get_payment with its preimage and fee", async () => {
    const { client } = clientWith(GET_PAYMENT_SUCCESS.reply);
    const result = await client.getPayment(GET_PAYMENT_SUCCESS.reply.result.payment_hash);
    expect(result).toMatchObject({ status: "Success", fee: 0n });
    expect(result.payment_preimage).toBe(GET_PAYMENT_SUCCESS.reply.result.payment_preimage);
  });

  it("parses an invoice", async () => {
    const { client } = clientWith(PARSE_INVOICE_SHA256.reply);
    const result = await client.parseInvoice(invoice);
    expect(result.invoice.data.payment_hash).toBe(SHA256_HASH);
  });

  it("connects a peer by address and refuses a call without address or pubkey", async () => {
    const { client, stub } = clientWith(CONNECT_PEER_OK.reply);
    await client.connectPeer({ address: "/ip4/127.0.0.1/tcp/8228/ws" });
    expect(stub.requests[0]?.body.params).toEqual([{ address: "/ip4/127.0.0.1/tcp/8228/ws" }]);
    expect((await rejection(client.connectPeer({}))).code).toBe("RPC_INVALID_PARAMS");
  });
});

describe("routes", () => {
  const invoice = NEW_INVOICE_SHA256.reply.result.invoice_address;
  const [hop] = BUILD_ROUTER.reply.result.router_hops;
  const target = hop?.target ?? "";
  const outpoint = hop?.channel_outpoint ?? "";
  const hopsInfo = [{ pubkey: target, channel_outpoint: outpoint }];

  it("sends build_router with hex quantities and decodes the recorded hops", async () => {
    const { client, stub } = clientWith(BUILD_ROUTER.reply);
    const result = await client.buildRouter({
      amount: 100_000_000n,
      hops_info: hopsInfo,
      final_tlc_expiry_delta: 9_600_000n,
    });
    expect(stub.requests[0]?.body.method).toBe("build_router");
    expect(stub.requests[0]?.body.params).toEqual([
      { amount: "0x5f5e100", hops_info: hopsInfo, final_tlc_expiry_delta: "0x927c00" },
    ]);
    expect(result.router_hops).toEqual([
      {
        target,
        channel_outpoint: outpoint,
        amount_received: 100_000_000n,
        incoming_tlc_expiry: 86_400_000n,
      },
    ]);
  });

  it("omits final_tlc_expiry_delta when it is not given", async () => {
    const { client, stub } = clientWith(BUILD_ROUTER.reply);
    await client.buildRouter({ amount: 100_000_000n, hops_info: [{ pubkey: target }] });
    expect(stub.requests[0]?.body.params).toEqual([
      { amount: "0x5f5e100", hops_info: [{ pubkey: target }] },
    ]);
  });

  it("refuses a malformed pubkey or outpoint before sending", async () => {
    const { client, stub } = clientWith(BUILD_ROUTER.reply);
    const badPubkey = client.buildRouter({ hops_info: [{ pubkey: "0xnope" }] });
    const badOutpoint = client.buildRouter({
      hops_info: [{ pubkey: target, channel_outpoint: "0x1234" }],
    });
    const noHops = client.buildRouter({ hops_info: [] });
    expect((await rejection(badPubkey)).code).toBe("RPC_INVALID_PARAMS");
    expect((await rejection(badOutpoint)).code).toBe("RPC_INVALID_PARAMS");
    expect((await rejection(noHops)).code).toBe("RPC_INVALID_PARAMS");
    expect(stub.requests).toHaveLength(0);
  });

  it("throws RPC_ERROR for the recorded no path reply", async () => {
    const { client } = clientWith(BUILD_ROUTER_NO_PATH.reply);
    const error = await rejection(client.buildRouter({ hops_info: hopsInfo }));
    expect(error.code).toBe("RPC_ERROR");
    expect(error.message).toContain("no path found");
  });

  it("sends the router back with the quantities fnn returned and reads the payment", async () => {
    const { client, stub } = clientWith(BUILD_ROUTER.reply, SEND_PAYMENT_DRY_RUN.reply);
    const { router_hops: router } = await client.buildRouter({ hops_info: hopsInfo });
    const result = await client.sendPaymentWithRouter({ invoice, router, dry_run: true });
    expect(stub.requests[1]?.body.method).toBe("send_payment_with_router");
    expect(stub.requests[1]?.body.params).toEqual([
      { invoice, router: BUILD_ROUTER.reply.result.router_hops, dry_run: true },
    ]);
    expect(result).toMatchObject({ status: "Created", fee: 20_000_000n });
  });

  it("redacts the invoice from a send_payment_with_router error", async () => {
    const reply = { ...BUILD_ROUTER_NO_PATH.reply, error: { code: -32000, message: invoice } };
    const router = [
      { target, channel_outpoint: outpoint, amount_received: 1n, incoming_tlc_expiry: 2n },
    ];
    const error = await rejection(
      clientWith(reply).client.sendPaymentWithRouter({ invoice, router }),
    );
    expect(error.code).toBe("RPC_ERROR");
    expect(error.message).not.toContain(invoice.slice(0, 24));
  });

  it("refuses an empty router before sending", async () => {
    const { client, stub } = clientWith(SEND_PAYMENT_DRY_RUN.reply);
    const error = await rejection(client.sendPaymentWithRouter({ invoice, router: [] }));
    expect(error.code).toBe("RPC_INVALID_PARAMS");
    expect(stub.requests).toHaveLength(0);
  });
});
