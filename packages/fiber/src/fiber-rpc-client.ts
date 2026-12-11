import type { FiberCurrency } from "@payasyouask/core";
import {
  encodeQuantity,
  readArray,
  readBoolean,
  readEnum,
  readField,
  readHash256,
  readHexBytes,
  readNull,
  readOptional,
  readPubkey,
  readRecord,
  readString,
  readStringArray,
  readU128,
  readU64,
  type JsonRecord,
  type QuantityWidth,
  type Reader,
} from "#src/rpc-decode.ts";
import { FiberRpcError } from "#src/rpc-error.ts";
import {
  createFiberRpcTransport,
  type FiberRpcTransport,
  type FiberRpcTransportOptions,
} from "#src/rpc-transport.ts";
import {
  CHANNEL_STATE_NAMES,
  CKB_INVOICE_STATUSES,
  DEP_TYPES,
  HASH_ALGORITHMS,
  INBOUND_TLC_STATUSES,
  OUTBOUND_TLC_STATUSES,
  PAYMENT_STATUSES,
  SCRIPT_HASH_TYPES,
  type BuildRouterParams,
  type BuildRouterResult,
  type Channel,
  type ChannelInfo,
  type ChannelState,
  type ChannelUpdateInfo,
  type CkbInvoice,
  type CkbJsonRpcTransaction,
  type ConnectPeerParams,
  type GraphChannelsParams,
  type GraphChannelsResult,
  type Htlc,
  type InvoiceAttribute,
  type InvoiceResult,
  type ListChannelsParams,
  type ListPeersResult,
  type NewInvoiceParams,
  type NewInvoiceResult,
  type NodeInfo,
  type OpenChannelParams,
  type OpenChannelResult,
  type OpenChannelWithExternalFundingParams,
  type OpenChannelWithExternalFundingResult,
  type ParseInvoiceResult,
  type PaymentResult,
  type PeerInfo,
  type RouterHop,
  type Script,
  type SendPaymentParams,
  type SendPaymentWithRouterParams,
  type SettleInvoiceParams,
  type ShutdownChannelParams,
  type SubmitSignedFundingTxParams,
  type SubmitSignedFundingTxResult,
  type TlcStatus,
  type UdtCfgInfo,
  type UpdateChannelParams,
} from "#src/rpc-types.ts";

export type FiberRpcClientOptions = FiberRpcTransportOptions;

export type FiberRpcClient = {
  readonly newInvoice: (params: NewInvoiceParams) => Promise<NewInvoiceResult>;
  readonly getInvoice: (paymentHash: string) => Promise<InvoiceResult>;
  /** fnn also cancels a `Received` hold, though its README says `Open` only. */
  readonly cancelInvoice: (paymentHash: string) => Promise<InvoiceResult>;
  readonly settleInvoice: (params: SettleInvoiceParams) => Promise<undefined>;
  readonly listChannels: (params?: ListChannelsParams) => Promise<readonly Channel[]>;
  readonly openChannel: (params: OpenChannelParams) => Promise<OpenChannelResult>;
  readonly updateChannel: (params: UpdateChannelParams) => Promise<undefined>;
  readonly shutdownChannel: (params: ShutdownChannelParams) => Promise<undefined>;
  readonly openChannelWithExternalFunding: (
    params: OpenChannelWithExternalFundingParams,
  ) => Promise<OpenChannelWithExternalFundingResult>;
  /** Hands the signed funding transaction to the node; abandon is impossible afterwards. */
  readonly submitSignedFundingTx: (
    params: SubmitSignedFundingTxParams,
  ) => Promise<SubmitSignedFundingTxResult>;
  /** Only an opening that is not Ready or Closed can be abandoned (README:305-319). */
  readonly abandonChannel: (channelId: string) => Promise<undefined>;
  readonly nodeInfo: () => Promise<NodeInfo>;
  readonly graphChannels: (params?: GraphChannelsParams) => Promise<GraphChannelsResult>;
  readonly connectPeer: (params: ConnectPeerParams) => Promise<undefined>;
  /** Connected peers only. */
  readonly listPeers: () => Promise<ListPeersResult>;
  readonly parseInvoice: (invoice: string) => Promise<ParseInvoiceResult>;
  readonly sendPayment: (params: SendPaymentParams) => Promise<PaymentResult>;
  readonly getPayment: (paymentHash: string) => Promise<PaymentResult>;
  readonly buildRouter: (params: BuildRouterParams) => Promise<BuildRouterResult>;
  readonly sendPaymentWithRouter: (params: SendPaymentWithRouterParams) => Promise<PaymentResult>;
};

const CURRENCIES: readonly FiberCurrency[] = ["Fibb", "Fibt", "Fibd"];
const HASH256_PARAM_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const PUBKEY_PARAM_PATTERN = /^(?:0x)?0[23][0-9a-fA-F]{64}$/;
const OUTPOINT_PARAM_PATTERN = /^0x[0-9a-fA-F]{72}$/;

function readScript(value: unknown, path: string): Script {
  const record = readRecord(value, path);
  return {
    code_hash: readField(record, "code_hash", path, readHash256),
    hash_type: readField(record, "hash_type", path, (entry, at) =>
      readEnum(entry, at, SCRIPT_HASH_TYPES),
    ),
    args: readField(record, "args", path, readHexBytes),
  };
}

function readAttribute(value: unknown, path: string): InvoiceAttribute {
  const record = readRecord(value, path);
  const keys = Object.keys(record);
  const [key] = keys;
  if (keys.length !== 1 || key === undefined) {
    throw new FiberRpcError("RPC_INVALID_RESPONSE", `${path}: expected a single-key attribute`);
  }
  const at = `${path}.${key}`;
  const entry = record[key];
  switch (key) {
    case "final_htlc_timeout":
      return { final_htlc_timeout: readU64(entry, at) };
    case "final_htlc_minimum_expiry_delta":
      return { final_htlc_minimum_expiry_delta: readU64(entry, at) };
    case "expiry_time":
      return { expiry_time: readU64(entry, at) };
    case "description":
      return { description: readString(entry, at) };
    case "fallback_addr":
      return { fallback_addr: readString(entry, at) };
    case "udt_script":
      return { udt_script: readHexBytes(entry, at) };
    case "payee_public_key":
      return { payee_public_key: readPubkey(entry, at) };
    case "hash_algorithm":
      return { hash_algorithm: readEnum(entry, at, HASH_ALGORITHMS) };
    case "feature":
      return { feature: readStringArray(entry, at) };
    case "payment_secret":
      return { payment_secret: readString(entry, at) };
    default:
      throw new FiberRpcError("RPC_INVALID_RESPONSE", `${path}: unknown attribute`);
  }
}

function readInvoice(value: unknown, path: string): CkbInvoice {
  const record = readRecord(value, path);
  const data = readField(record, "data", path, readRecord);
  const dataPath = `${path}.data`;
  return {
    currency: readField(record, "currency", path, (entry, at) => readEnum(entry, at, CURRENCIES)),
    amount: readOptional(record, "amount", path, readU128),
    signature: readOptional(record, "signature", path, readString),
    data: {
      timestamp: readField(data, "timestamp", dataPath, readU128),
      payment_hash: readField(data, "payment_hash", dataPath, readHash256),
      attrs: readField(data, "attrs", dataPath, (entry, at) => readArray(entry, at, readAttribute)),
    },
  };
}

function readNewInvoiceResult(value: unknown, path: string): NewInvoiceResult {
  const record = readRecord(value, path);
  return {
    invoice_address: readField(record, "invoice_address", path, readString),
    invoice: readField(record, "invoice", path, readInvoice),
  };
}

function readInvoiceResult(value: unknown, path: string): InvoiceResult {
  const record = readRecord(value, path);
  return {
    ...readNewInvoiceResult(record, path),
    status: readField(record, "status", path, (entry, at) =>
      readEnum(entry, at, CKB_INVOICE_STATUSES),
    ),
  };
}

// The fnn docs show `state_flags` both as a list and, in older notes, as "A | B": accept both.
function readStateFlags(value: unknown, path: string): readonly string[] {
  if (typeof value !== "string") return readStringArray(value, path);
  return value
    .split("|")
    .map((flag) => flag.trim())
    .filter((flag) => flag.length > 0);
}

function readChannelState(value: unknown, path: string): ChannelState {
  const record = readRecord(value, path);
  return {
    state_name: readField(record, "state_name", path, (entry, at) =>
      readEnum(entry, at, CHANNEL_STATE_NAMES),
    ),
    state_flags: readOptional(record, "state_flags", path, readStateFlags) ?? [],
  };
}

function readTlcStatus(value: unknown, path: string): TlcStatus {
  const record = readRecord(value, path);
  if (Object.keys(record).length !== 1) {
    throw new FiberRpcError("RPC_INVALID_RESPONSE", `${path}: expected Inbound or Outbound`);
  }
  if ("Inbound" in record) {
    return {
      Inbound: readField(record, "Inbound", path, (e, at) => readEnum(e, at, INBOUND_TLC_STATUSES)),
    };
  }
  return {
    Outbound: readField(record, "Outbound", path, (e, at) =>
      readEnum(e, at, OUTBOUND_TLC_STATUSES),
    ),
  };
}

function readHtlc(value: unknown, path: string): Htlc {
  const record = readRecord(value, path);
  return {
    id: readField(record, "id", path, readU64),
    amount: readField(record, "amount", path, readU128),
    payment_hash: readField(record, "payment_hash", path, readHash256),
    expiry: readField(record, "expiry", path, readU64),
    forwarding_channel_id: readOptional(record, "forwarding_channel_id", path, readHash256),
    forwarding_tlc_id: readOptional(record, "forwarding_tlc_id", path, readU64),
    status: readField(record, "status", path, readTlcStatus),
  };
}

function readChannel(value: unknown, path: string): Channel {
  const record = readRecord(value, path);
  const u128 = (key: string): bigint => readField(record, key, path, readU128);
  return {
    channel_id: readField(record, "channel_id", path, readHash256),
    is_public: readField(record, "is_public", path, readBoolean),
    is_acceptor: readField(record, "is_acceptor", path, readBoolean),
    is_one_way: readField(record, "is_one_way", path, readBoolean),
    channel_outpoint: readOptional(record, "channel_outpoint", path, readHexBytes),
    pubkey: readField(record, "pubkey", path, readPubkey),
    funding_udt_type_script: readOptional(record, "funding_udt_type_script", path, readScript),
    state: readField(record, "state", path, readChannelState),
    local_balance: u128("local_balance"),
    offered_tlc_balance: u128("offered_tlc_balance"),
    remote_balance: u128("remote_balance"),
    received_tlc_balance: u128("received_tlc_balance"),
    pending_tlcs: readField(record, "pending_tlcs", path, (e, at) => readArray(e, at, readHtlc)),
    latest_commitment_transaction_hash: readOptional(
      record,
      "latest_commitment_transaction_hash",
      path,
      readHash256,
    ),
    created_at: readField(record, "created_at", path, readU64),
    enabled: readField(record, "enabled", path, readBoolean),
    tlc_expiry_delta: readField(record, "tlc_expiry_delta", path, readU64),
    tlc_fee_proportional_millionths: u128("tlc_fee_proportional_millionths"),
    shutdown_transaction_hash: readOptional(record, "shutdown_transaction_hash", path, readHash256),
    failure_detail: readOptional(record, "failure_detail", path, readString),
  };
}

function readUdtCfgInfo(value: unknown, path: string): UdtCfgInfo {
  const record = readRecord(value, path);
  const script = readField(record, "script", path, readRecord);
  const scriptPath = `${path}.script`;
  return {
    name: readField(record, "name", path, readString),
    script: {
      code_hash: readField(script, "code_hash", scriptPath, readHash256),
      hash_type: readField(script, "hash_type", scriptPath, (e, at) =>
        readEnum(e, at, SCRIPT_HASH_TYPES),
      ),
      args: readField(script, "args", scriptPath, readString),
    },
    auto_accept_amount: readOptional(record, "auto_accept_amount", path, readU128),
  };
}

function readNodeInfo(value: unknown, path: string): NodeInfo {
  const record = readRecord(value, path);
  const u64 = (key: string): bigint => readField(record, key, path, readU64);
  const u128 = (key: string): bigint => readField(record, key, path, readU128);
  return {
    version: readField(record, "version", path, readString),
    commit_hash: readField(record, "commit_hash", path, readString),
    pubkey: readField(record, "pubkey", path, readPubkey),
    features: readField(record, "features", path, readStringArray),
    node_name: readOptional(record, "node_name", path, readString),
    addresses: readField(record, "addresses", path, readStringArray),
    chain_hash: readField(record, "chain_hash", path, readHash256),
    open_channel_auto_accept_min_ckb_funding_amount: u128(
      "open_channel_auto_accept_min_ckb_funding_amount",
    ),
    auto_accept_channel_ckb_funding_amount: u128("auto_accept_channel_ckb_funding_amount"),
    default_funding_lock_script: readField(record, "default_funding_lock_script", path, readScript),
    tlc_expiry_delta: u64("tlc_expiry_delta"),
    tlc_min_value: u128("tlc_min_value"),
    tlc_fee_proportional_millionths: u128("tlc_fee_proportional_millionths"),
    channel_count: u64("channel_count"),
    pending_channel_count: u64("pending_channel_count"),
    peers_count: u64("peers_count"),
    udt_cfg_infos: readField(record, "udt_cfg_infos", path, (e, at) =>
      readArray(e, at, readUdtCfgInfo),
    ),
  };
}

function readChannelUpdateInfo(value: unknown, path: string): ChannelUpdateInfo {
  const record = readRecord(value, path);
  return {
    timestamp: readField(record, "timestamp", path, readU64),
    enabled: readField(record, "enabled", path, readBoolean),
    outbound_liquidity: readOptional(record, "outbound_liquidity", path, readU128),
    tlc_expiry_delta: readField(record, "tlc_expiry_delta", path, readU64),
    tlc_minimum_value: readField(record, "tlc_minimum_value", path, readU128),
    fee_rate: readField(record, "fee_rate", path, readU64),
  };
}

function readChannelInfo(value: unknown, path: string): ChannelInfo {
  const record = readRecord(value, path);
  return {
    channel_outpoint: readField(record, "channel_outpoint", path, readHexBytes),
    node1: readField(record, "node1", path, readPubkey),
    node2: readField(record, "node2", path, readPubkey),
    created_timestamp: readField(record, "created_timestamp", path, readU64),
    update_info_of_node1: readOptional(record, "update_info_of_node1", path, readChannelUpdateInfo),
    update_info_of_node2: readOptional(record, "update_info_of_node2", path, readChannelUpdateInfo),
    capacity: readField(record, "capacity", path, readU128),
    chain_hash: readField(record, "chain_hash", path, readHash256),
    udt_type_script: readOptional(record, "udt_type_script", path, readScript),
  };
}

function readGraphChannels(value: unknown, path: string): GraphChannelsResult {
  const record = readRecord(value, path);
  return {
    channels: readField(record, "channels", path, (e, at) => readArray(e, at, readChannelInfo)),
    last_cursor: readField(record, "last_cursor", path, readHexBytes),
  };
}

function readPeerInfo(value: unknown, path: string): PeerInfo {
  const record = readRecord(value, path);
  return {
    pubkey: readField(record, "pubkey", path, readPubkey),
    address: readField(record, "address", path, readString),
  };
}

function readListPeers(value: unknown, path: string): ListPeersResult {
  const record = readRecord(value, path);
  return { peers: readField(record, "peers", path, (e, at) => readArray(e, at, readPeerInfo)) };
}

function readPayment(value: unknown, path: string): PaymentResult {
  const record = readRecord(value, path);
  return {
    payment_hash: readField(record, "payment_hash", path, readHash256),
    payment_preimage: readOptional(record, "payment_preimage", path, readHash256),
    status: readField(record, "status", path, (e, at) => readEnum(e, at, PAYMENT_STATUSES)),
    created_at: readField(record, "created_at", path, readU64),
    last_updated_at: readField(record, "last_updated_at", path, readU64),
    failed_error: readOptional(record, "failed_error", path, readString),
    fee: readField(record, "fee", path, readU128),
  };
}

function readRouterHop(value: unknown, path: string): RouterHop {
  const record = readRecord(value, path);
  return {
    target: readField(record, "target", path, readPubkey),
    channel_outpoint: readField(record, "channel_outpoint", path, readHexBytes),
    amount_received: readField(record, "amount_received", path, readU128),
    incoming_tlc_expiry: readField(record, "incoming_tlc_expiry", path, readU64),
  };
}

function readBuildRouterResult(value: unknown, path: string): BuildRouterResult {
  const record = readRecord(value, path);
  return {
    router_hops: readField(record, "router_hops", path, (e, at) => readArray(e, at, readRouterHop)),
  };
}

function readOutPoint(value: unknown, path: string): void {
  const record = readRecord(value, path);
  readField(record, "tx_hash", path, readHash256);
  readField(record, "index", path, readU64);
}

// Checked field by field, then returned as received: it goes back to fnn with only the witnesses
// replaced, and a rebuilt copy could drop or reformat a field (external-funding.md:5-11).
function readFundingTx(value: unknown, path: string): CkbJsonRpcTransaction {
  const record = readRecord(value, path);
  const each = (key: string, item: (entry: unknown, at: string) => unknown): void => {
    readField(record, key, path, (entry, at) => readArray(entry, at, item));
  };
  readField(record, "version", path, readU64);
  each("cell_deps", (entry, at) => {
    const dep = readRecord(entry, at);
    readField(dep, "out_point", at, readOutPoint);
    readField(dep, "dep_type", at, (e, p) => readEnum(e, p, DEP_TYPES));
  });
  each("header_deps", readHash256);
  each("inputs", (entry, at) => {
    const input = readRecord(entry, at);
    readField(input, "previous_output", at, readOutPoint);
    readField(input, "since", at, readU64);
  });
  each("outputs", (entry, at) => {
    const output = readRecord(entry, at);
    readField(output, "capacity", at, readU64);
    readField(output, "lock", at, readScript);
    readOptional(output, "type", at, readScript);
  });
  each("outputs_data", readHexBytes);
  each("witnesses", readHexBytes);
  return record as CkbJsonRpcTransaction;
}

type Quantities = Readonly<Record<string, QuantityWidth>>;

function toWire(params: object, quantities: Quantities): JsonRecord {
  const wire: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    const width = quantities[key];
    wire[key] = width === undefined ? value : encodeQuantity(value, width, key);
  }
  return wire;
}

function assertParam(isValid: boolean, message: string): void {
  if (!isValid) throw new FiberRpcError("RPC_INVALID_PARAMS", message);
}

function assertHash256(value: unknown, name: string): void {
  assertParam(
    typeof value === "string" && HASH256_PARAM_PATTERN.test(value),
    `${name}: expected 0x and 64 hex digits`,
  );
}

function assertPubkey(value: unknown, name: string): void {
  assertParam(
    typeof value === "string" && PUBKEY_PARAM_PATTERN.test(value),
    `${name}: expected a compressed public key in hex`,
  );
}

function assertOutpoint(value: unknown, name: string): void {
  assertParam(
    typeof value === "string" && OUTPOINT_PARAM_PATTERN.test(value),
    `${name}: expected 0x and a 36-byte out point in hex`,
  );
}

export function createFiberRpcClient(options: FiberRpcClientOptions): FiberRpcClient {
  return createFiberClient(createFiberRpcTransport(options));
}

export function createFiberClient(transport: FiberRpcTransport): FiberRpcClient {
  async function call<T>(
    method: string,
    params: JsonRecord,
    read: Reader<T>,
    secrets: readonly string[] = [],
  ): Promise<T> {
    return transport.call({ method, params, read, secrets });
  }

  return {
    async newInvoice(params) {
      // README:678: "If preimage is set, hash must be absent". Without either, fnn picks a preimage
      // and a lost reply leaves no hash to look the invoice up by.
      const given: { readonly payment_preimage?: unknown; readonly payment_hash?: unknown } =
        params;
      assertParam(
        (given.payment_preimage === undefined) !== (given.payment_hash === undefined),
        "new_invoice: give exactly one of payment_preimage and payment_hash",
      );
      if (params.payment_preimage !== undefined) {
        assertHash256(params.payment_preimage, "payment_preimage");
      }
      if (params.payment_hash !== undefined) assertHash256(params.payment_hash, "payment_hash");
      const wire = toWire(params, {
        amount: "u128",
        expiry: "u64",
        final_expiry_delta: "u64",
      });
      const secrets = params.payment_preimage === undefined ? [] : [params.payment_preimage];
      return call("new_invoice", wire, readNewInvoiceResult, secrets);
    },
    async getInvoice(paymentHash) {
      assertHash256(paymentHash, "payment_hash");
      return call("get_invoice", { payment_hash: paymentHash }, readInvoiceResult);
    },
    async cancelInvoice(paymentHash) {
      assertHash256(paymentHash, "payment_hash");
      return call("cancel_invoice", { payment_hash: paymentHash }, readInvoiceResult);
    },
    async settleInvoice(params) {
      assertHash256(params.payment_hash, "payment_hash");
      assertHash256(params.payment_preimage, "payment_preimage");
      const wire = { payment_hash: params.payment_hash, payment_preimage: params.payment_preimage };
      return call("settle_invoice", wire, readNull, [params.payment_preimage]);
    },
    async listChannels(params = {}) {
      assertParam(
        params.include_closed !== true || params.only_pending !== true,
        "list_channels: include_closed and only_pending exclude each other",
      );
      if (params.pubkey !== undefined) assertPubkey(params.pubkey, "pubkey");
      return call("list_channels", toWire(params, {}), (value, path) =>
        readField(readRecord(value, path), "channels", path, (e, at) =>
          readArray(e, at, readChannel),
        ),
      );
    },
    async openChannel(params) {
      assertPubkey(params.pubkey, "pubkey");
      const wire = toWire(params, {
        funding_amount: "u128",
        commitment_delay_epoch: "u64",
        commitment_fee_rate: "u64",
        funding_fee_rate: "u64",
        tlc_expiry_delta: "u64",
        tlc_min_value: "u128",
        tlc_fee_proportional_millionths: "u128",
        max_tlc_value_in_flight: "u128",
        max_tlc_number_in_flight: "u64",
      });
      return call("open_channel", wire, (value, path) => {
        const record = readRecord(value, path);
        return {
          temporary_channel_id: readField(record, "temporary_channel_id", path, readHash256),
        };
      });
    },
    async updateChannel(params) {
      assertHash256(params.channel_id, "channel_id");
      const wire = toWire(params, {
        tlc_expiry_delta: "u64",
        tlc_minimum_value: "u128",
        tlc_fee_proportional_millionths: "u128",
      });
      return call("update_channel", wire, readNull);
    },
    async shutdownChannel(params) {
      assertHash256(params.channel_id, "channel_id");
      return call("shutdown_channel", toWire(params, { fee_rate: "u64" }), readNull);
    },
    async openChannelWithExternalFunding(params) {
      assertPubkey(params.pubkey, "pubkey");
      const wire = toWire(params, {
        funding_amount: "u128",
        commitment_delay_epoch: "u64",
        commitment_fee_rate: "u64",
        funding_fee_rate: "u64",
        tlc_expiry_delta: "u64",
        tlc_min_value: "u128",
        tlc_fee_proportional_millionths: "u128",
        max_tlc_value_in_flight: "u128",
        max_tlc_number_in_flight: "u64",
      });
      return call("open_channel_with_external_funding", wire, (value, path) => {
        const record = readRecord(value, path);
        return {
          channel_id: readField(record, "channel_id", path, readHash256),
          unsigned_funding_tx: readField(record, "unsigned_funding_tx", path, readFundingTx),
        };
      });
    },
    async submitSignedFundingTx(params) {
      assertHash256(params.channel_id, "channel_id");
      const wire = { channel_id: params.channel_id, signed_funding_tx: params.signed_funding_tx };
      return call("submit_signed_funding_tx", wire, (value, path) => {
        const record = readRecord(value, path);
        return {
          channel_id: readField(record, "channel_id", path, readHash256),
          funding_tx_hash: readField(record, "funding_tx_hash", path, readHash256),
        };
      });
    },
    async abandonChannel(channelId) {
      assertHash256(channelId, "channel_id");
      return call("abandon_channel", { channel_id: channelId }, readNull);
    },
    async nodeInfo() {
      return call("node_info", {}, readNodeInfo);
    },
    async graphChannels(params = {}) {
      return call("graph_channels", toWire(params, { limit: "u64" }), readGraphChannels);
    },
    async connectPeer(params) {
      assertParam(
        params.address !== undefined || params.pubkey !== undefined,
        "connect_peer: give address or pubkey",
      );
      if (params.pubkey !== undefined) assertPubkey(params.pubkey, "pubkey");
      return call("connect_peer", toWire(params, {}), readNull);
    },
    async listPeers() {
      return call("list_peers", {}, readListPeers);
    },
    async parseInvoice(invoice) {
      assertParam(invoice.length > 0, "invoice: expected an encoded invoice");
      return call(
        "parse_invoice",
        { invoice },
        (value, path) => ({
          invoice: readField(readRecord(value, path), "invoice", path, readInvoice),
        }),
        [invoice],
      );
    },
    async sendPayment(params) {
      assertParam(params.invoice.length > 0, "invoice: expected an encoded invoice");
      const wire = toWire(params, { max_fee_rate: "u64", timeout: "u64" });
      return call("send_payment", wire, readPayment, [params.invoice]);
    },
    async getPayment(paymentHash) {
      assertHash256(paymentHash, "payment_hash");
      return call("get_payment", { payment_hash: paymentHash }, readPayment);
    },
    async buildRouter(params) {
      assertParam(params.hops_info.length > 0, "build_router: give at least one hop");
      params.hops_info.forEach((hop, index) => {
        assertPubkey(hop.pubkey, `hops_info[${String(index)}].pubkey`);
        if (hop.channel_outpoint !== undefined) {
          assertOutpoint(hop.channel_outpoint, `hops_info[${String(index)}].channel_outpoint`);
        }
      });
      const wire = toWire(
        { ...params, hops_info: params.hops_info.map((hop) => toWire(hop, {})) },
        { amount: "u128", final_tlc_expiry_delta: "u64" },
      );
      return call("build_router", wire, readBuildRouterResult);
    },
    async sendPaymentWithRouter(params) {
      assertParam(params.invoice.length > 0, "invoice: expected an encoded invoice");
      assertParam(params.router.length > 0, "send_payment_with_router: give at least one hop");
      const router = params.router.map((hop) =>
        toWire(hop, { amount_received: "u128", incoming_tlc_expiry: "u64" }),
      );
      const wire = toWire({ ...params, router }, {});
      return call("send_payment_with_router", wire, readPayment, [params.invoice]);
    },
  };
}
