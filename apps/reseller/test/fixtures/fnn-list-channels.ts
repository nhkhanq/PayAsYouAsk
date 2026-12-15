import {
  createFiberRpcClient,
  type ChannelStateName,
  type FiberRpcClient,
} from "@payasyouask/fiber";

export const CONSTRUCTED_SOURCE = "constructed in the fnn 0.10.1 list_channels shape; not recorded";

// Made-up public keys and hashes of one repeated byte: no node owns them and no private key is here.
export const FAKE_SERVICE_PUBKEY = `02${"5e".repeat(32)}`;
export const FAKE_USER_PUBKEYS = [
  `03${"a1".repeat(32)}`,
  `02${"b2".repeat(32)}`,
  `03${"c3".repeat(32)}`,
  `02${"d4".repeat(32)}`,
] as const;
export const FAKE_OTHER_PEER_PUBKEY = `03${"e5".repeat(32)}`;
export const FAKE_TWO_WAY_USER_PUBKEY = `02${"f6".repeat(32)}`;

/** Copied from the recorded devnet reply (fnn 0.10.1, 2026-12-05): a public two-way channel another
 * node opened to this one, so not a user channel. */
export const RECORDED_ACCEPTOR_CHANNEL = {
  source: "recorded: devnet fnn 0.10.1, 2026-12-05",
  channel: {
    channel_id: "0x3172c3a9a021a144c36fc230bacab642d64c25ca4cf0d9b0ed16ae71b37a1768",
    is_public: true,
    is_acceptor: true,
    is_one_way: false,
    channel_outpoint: "0x01ce4a057e022c3af3c50c9580b1beacafccf9a953f11546cfb6233339ab513200000000",
    pubkey: "03e25e060e8ac7db59fb075ca3509928b025e790f3db2158ba9e6d54c32f6ace03",
    funding_udt_type_script: null,
    state: { state_name: "ChannelReady" },
    local_balance: "0x306dc4200",
    offered_tlc_balance: "0x0",
    remote_balance: "0x649534e00",
    received_tlc_balance: "0x0",
    pending_tlcs: [
      {
        id: "0xc",
        amount: "0x3b9aca00",
        payment_hash: "0x4f694cb6c63435c49fb1b2efb05ee72d478b35c3d1c8496da9a4fe807e9110fe",
        expiry: "0x1a2046a45a2",
        forwarding_channel_id: null,
        forwarding_tlc_id: null,
        status: { Inbound: "RemoveAckConfirmed" },
      },
    ],
    latest_commitment_transaction_hash:
      "0x8cb37221078d8cd328dd8eaea8c892faef39a49ed7c4a2702e3dd0c65daf41df",
    created_at: "0x1a2021d7fde",
    enabled: true,
    tlc_expiry_delta: "0xdbba00",
    tlc_fee_proportional_millionths: "0x3e8",
    shutdown_transaction_hash: null,
    failure_detail: null,
  },
} as const;

export type WireChannelInput = {
  /** One byte, repeated to make the 32-byte channel id. */
  readonly idByte: string;
  readonly pubkey: string;
  readonly isAcceptor: boolean;
  readonly isOneWay?: boolean;
  readonly isPublic?: boolean;
  readonly state: ChannelStateName;
  readonly localBalanceShannons: bigint;
  readonly remoteBalanceShannons?: bigint;
  readonly isUdt?: boolean;
  readonly pendingPaymentHash?: string;
  /** Defaults to 100,000 (10%). */
  readonly feeRatePpm?: bigint;
};

const hex = (value: bigint): string => `0x${value.toString(16)}`;

export function wireChannel(input: WireChannelInput): Record<string, unknown> {
  return {
    channel_id: `0x${input.idByte.repeat(32)}`,
    is_public: input.isPublic ?? false,
    is_acceptor: input.isAcceptor,
    is_one_way: input.isOneWay ?? true,
    channel_outpoint: `0x${input.idByte.repeat(32)}00000000`,
    pubkey: input.pubkey,
    funding_udt_type_script:
      input.isUdt === true
        ? { code_hash: `0x${"77".repeat(32)}`, hash_type: "type", args: "0x01" }
        : null,
    state: { state_name: input.state },
    local_balance: hex(input.localBalanceShannons),
    offered_tlc_balance: "0x0",
    remote_balance: hex(input.remoteBalanceShannons ?? 0n),
    received_tlc_balance: "0x0",
    pending_tlcs:
      input.pendingPaymentHash === undefined
        ? []
        : [
            {
              id: "0x1",
              amount: "0x5f5e100",
              payment_hash: input.pendingPaymentHash,
              expiry: "0x1a2046a45a2",
              forwarding_channel_id: null,
              forwarding_tlc_id: null,
              status: { Inbound: "Committed" },
            },
          ],
    latest_commitment_transaction_hash: null,
    created_at: "0x1a2021d7fde",
    enabled: true,
    tlc_expiry_delta: "0xdbba00",
    tlc_fee_proportional_millionths: hex(input.feeRatePpm ?? 100_000n),
    shutdown_transaction_hash: null,
    failure_detail: null,
  };
}

const CKB = 100_000_000n;
export const FAKE_PAYMENT_HASH = `0x${"9f".repeat(32)}`;

/** A reseller node with two ready user channels, one opening, one closed, two service channels
 * and one channel it opened itself. Constructed, not recorded. */
export const RESELLER_CHANNELS = {
  source: CONSTRUCTED_SOURCE,
  channels: [
    wireChannel({
      idByte: "11",
      pubkey: FAKE_USER_PUBKEYS[0],
      isAcceptor: true,
      state: "ChannelReady",
      localBalanceShannons: 12n * CKB,
      remoteBalanceShannons: 188n * CKB,
      pendingPaymentHash: FAKE_PAYMENT_HASH,
    }),
    wireChannel({
      idByte: "12",
      pubkey: FAKE_USER_PUBKEYS[1],
      isAcceptor: true,
      state: "ChannelReady",
      localBalanceShannons: 3n * CKB,
      remoteBalanceShannons: 297n * CKB,
    }),
    wireChannel({
      idByte: "13",
      pubkey: FAKE_USER_PUBKEYS[2],
      isAcceptor: true,
      state: "AwaitingChannelReady",
      localBalanceShannons: 0n,
      remoteBalanceShannons: 200n * CKB,
    }),
    wireChannel({
      idByte: "14",
      pubkey: FAKE_USER_PUBKEYS[3],
      isAcceptor: true,
      state: "Closed",
      localBalanceShannons: 50n * CKB,
    }),
    wireChannel({
      idByte: "21",
      pubkey: FAKE_SERVICE_PUBKEY,
      isAcceptor: false,
      isOneWay: false,
      state: "ChannelReady",
      localBalanceShannons: 1500n * CKB,
      remoteBalanceShannons: 400n * CKB,
    }),
    wireChannel({
      idByte: "22",
      pubkey: FAKE_SERVICE_PUBKEY,
      isAcceptor: false,
      isOneWay: false,
      state: "ChannelReady",
      localBalanceShannons: 700n * CKB,
    }),
    wireChannel({
      idByte: "31",
      pubkey: FAKE_OTHER_PEER_PUBKEY,
      isAcceptor: false,
      state: "ChannelReady",
      localBalanceShannons: 900n * CKB,
    }),
  ],
} as const;

/** A private two-way channel a user's node opened; the kit's 102 CKB includes its auto-accept
 * deposit. Constructed, not recorded. */
export const TWO_WAY_USER_CHANNEL = {
  source: CONSTRUCTED_SOURCE,
  channel: wireChannel({
    idByte: "15",
    pubkey: FAKE_TWO_WAY_USER_PUBKEY,
    isAcceptor: true,
    isOneWay: false,
    state: "ChannelReady",
    localBalanceShannons: 102n * CKB,
    remoteBalanceShannons: 98n * CKB,
  }),
} as const;

export type ListChannelsStep = readonly Record<string, unknown>[] | Error;

/**
 * A client whose node answers `list_channels` with the next step, through the real decoder.
 * Assumes fnn's JSON-RPC envelope: the reply carries the request's id.
 */
export function createScriptedChannelClient(steps: () => ListChannelsStep): FiberRpcClient {
  const fetchStub: typeof fetch = (_input, init) => {
    const body = typeof init?.body === "string" ? init.body : "{}";
    const request = JSON.parse(body) as { readonly id: number };
    const step = steps();
    if (step instanceof Error) return Promise.reject(step);
    return Promise.resolve(
      new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: { channels: step } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  };
  return createFiberRpcClient({ url: "http://127.0.0.1:8227/", fetch: fetchStub });
}
