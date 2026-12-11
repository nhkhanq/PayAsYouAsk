// fnn 0.10.1 JSON-RPC shapes (README = crates/fiber-lib/src/rpc/README.md at v0.10.1).
import type { FiberCurrency } from "@payasyouask/core";

export const FNN_RPC_VERSION = "0.10.1";

export const CKB_INVOICE_STATUSES = ["Open", "Cancelled", "Expired", "Received", "Paid"] as const;
/** `Received` is held, not paid: only `Paid` is. */
export type CkbInvoiceStatus = (typeof CKB_INVOICE_STATUSES)[number];

// Created -> Inflight -> Success | Failed (README:1635).
export const PAYMENT_STATUSES = ["Created", "Inflight", "Success", "Failed"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const HASH_ALGORITHMS = ["ckb_hash", "sha256"] as const;
export type HashAlgorithm = (typeof HASH_ALGORITHMS)[number];

export const SCRIPT_HASH_TYPES = ["type", "data", "data1", "data2"] as const;
export type ScriptHashType = (typeof SCRIPT_HASH_TYPES)[number];

export type Script = {
  readonly code_hash: string;
  readonly hash_type: ScriptHashType;
  readonly args: string;
};

export type InvoiceAttribute =
  | { readonly final_htlc_timeout: bigint }
  /** Milliseconds. */
  | { readonly final_htlc_minimum_expiry_delta: bigint }
  /** Seconds. */
  | { readonly expiry_time: bigint }
  | { readonly description: string }
  | { readonly fallback_addr: string }
  | { readonly udt_script: string }
  | { readonly payee_public_key: string }
  | { readonly hash_algorithm: HashAlgorithm }
  | { readonly feature: readonly string[] }
  | { readonly payment_secret: string };

export type CkbInvoice = {
  readonly currency: FiberCurrency;
  readonly amount: bigint | undefined;
  readonly signature: string | undefined;
  readonly data: {
    /** Milliseconds since the Unix epoch (invoice-protocol.mdx:57). */
    readonly timestamp: bigint;
    readonly payment_hash: string;
    readonly attrs: readonly InvoiceAttribute[];
  };
};

type NewInvoiceCommon = {
  readonly amount: bigint;
  readonly currency: FiberCurrency;
  readonly description?: string;
  /** Seconds. */
  readonly expiry?: bigint;
  readonly fallback_address?: string;
  /** Milliseconds; fnn refuses less than 160 minutes, not the 16 hours the README states. */
  readonly final_expiry_delta?: bigint;
  readonly udt_type_script?: Script;
  /** Required here so that no invoice silently gets fnn's `ckb_hash` default. */
  readonly hash_algorithm: HashAlgorithm;
  readonly allow_mpp?: boolean;
  readonly allow_trampoline_routing?: boolean;
};

/** A preimage makes a normal invoice; a hash alone makes a hold invoice. */
export type NewInvoiceParams = NewInvoiceCommon &
  (
    | { readonly payment_preimage: string; readonly payment_hash?: never }
    | { readonly payment_hash: string; readonly payment_preimage?: never }
  );

export type NewInvoiceResult = {
  readonly invoice_address: string;
  readonly invoice: CkbInvoice;
};

export type InvoiceResult = NewInvoiceResult & { readonly status: CkbInvoiceStatus };

export type SettleInvoiceParams = {
  readonly payment_hash: string;
  readonly payment_preimage: string;
};

export const CHANNEL_STATE_NAMES = [
  "NegotiatingFunding",
  "CollaboratingFundingTx",
  "SigningCommitment",
  "AwaitingTxSignatures",
  "AwaitingChannelReady",
  "ChannelReady",
  "ShuttingDown",
  "Closed",
  "Stale",
] as const;
export type ChannelStateName = (typeof CHANNEL_STATE_NAMES)[number];

export type ChannelState = {
  readonly state_name: ChannelStateName;
  readonly state_flags: readonly string[];
};

export const INBOUND_TLC_STATUSES = [
  "RemoteAnnounced",
  "AnnounceWaitPrevAck",
  "AnnounceWaitAck",
  "Committed",
  "LocalRemoved",
  "RemoveAckConfirmed",
] as const;
export const OUTBOUND_TLC_STATUSES = [
  "LocalAnnounced",
  "Committed",
  "RemoteRemoved",
  "RemoveWaitPrevAck",
  "RemoveWaitAck",
  "RemoveAckConfirmed",
] as const;
export type TlcStatus =
  | { readonly Inbound: (typeof INBOUND_TLC_STATUSES)[number] }
  | { readonly Outbound: (typeof OUTBOUND_TLC_STATUSES)[number] };

export type Htlc = {
  readonly id: bigint;
  readonly amount: bigint;
  readonly payment_hash: string;
  readonly expiry: bigint;
  readonly forwarding_channel_id: string | undefined;
  readonly forwarding_tlc_id: bigint | undefined;
  readonly status: TlcStatus;
};

export type Channel = {
  readonly channel_id: string;
  readonly is_public: boolean;
  readonly is_acceptor: boolean;
  readonly is_one_way: boolean;
  readonly channel_outpoint: string | undefined;
  readonly pubkey: string;
  readonly funding_udt_type_script: Script | undefined;
  readonly state: ChannelState;
  readonly local_balance: bigint;
  readonly offered_tlc_balance: bigint;
  readonly remote_balance: bigint;
  readonly received_tlc_balance: bigint;
  readonly pending_tlcs: readonly Htlc[];
  readonly latest_commitment_transaction_hash: string | undefined;
  /** Milliseconds since the Unix epoch. */
  readonly created_at: bigint;
  readonly enabled: boolean;
  /** Milliseconds. */
  readonly tlc_expiry_delta: bigint;
  readonly tlc_fee_proportional_millionths: bigint;
  readonly shutdown_transaction_hash: string | undefined;
  readonly failure_detail: string | undefined;
};

export type ListChannelsParams = {
  readonly pubkey?: string;
  readonly include_closed?: boolean;
  /** fnn refuses it together with `include_closed`. */
  readonly only_pending?: boolean;
};

export type OpenChannelParams = {
  readonly pubkey: string;
  readonly funding_amount: bigint;
  readonly public?: boolean;
  readonly one_way?: boolean;
  readonly funding_udt_type_script?: Script;
  readonly shutdown_script?: Script;
  readonly commitment_delay_epoch?: bigint;
  readonly commitment_fee_rate?: bigint;
  readonly funding_fee_rate?: bigint;
  /** Milliseconds. */
  readonly tlc_expiry_delta?: bigint;
  readonly tlc_min_value?: bigint;
  /** Set on the outbound channel of a hop: it is the forwarding fee (README:270). */
  readonly tlc_fee_proportional_millionths?: bigint;
  readonly max_tlc_value_in_flight?: bigint;
  readonly max_tlc_number_in_flight?: bigint;
};

export type OpenChannelResult = { readonly temporary_channel_id: string };

export type UpdateChannelParams = {
  readonly channel_id: string;
  readonly enabled?: boolean;
  /** Milliseconds. */
  readonly tlc_expiry_delta?: bigint;
  readonly tlc_minimum_value?: bigint;
  readonly tlc_fee_proportional_millionths?: bigint;
};

/** A forced close pays the remainder to the node's own key, not to `close_script`. */
export type ShutdownChannelParams = {
  readonly channel_id: string;
  readonly close_script?: Script;
  readonly fee_rate?: bigint;
  readonly force?: boolean;
};

export type UdtCfgInfo = {
  readonly name: string;
  /** `args` may be a pattern such as `0x.*`, not hex. */
  readonly script: {
    readonly code_hash: string;
    readonly hash_type: ScriptHashType;
    readonly args: string;
  };
  readonly auto_accept_amount: bigint | undefined;
};

export type NodeInfo = {
  readonly version: string;
  readonly commit_hash: string;
  readonly pubkey: string;
  readonly features: readonly string[];
  readonly node_name: string | undefined;
  readonly addresses: readonly string[];
  readonly chain_hash: string;
  readonly open_channel_auto_accept_min_ckb_funding_amount: bigint;
  readonly auto_accept_channel_ckb_funding_amount: bigint;
  readonly default_funding_lock_script: Script;
  /** Milliseconds. */
  readonly tlc_expiry_delta: bigint;
  readonly tlc_min_value: bigint;
  readonly tlc_fee_proportional_millionths: bigint;
  readonly channel_count: bigint;
  readonly pending_channel_count: bigint;
  readonly peers_count: bigint;
  readonly udt_cfg_infos: readonly UdtCfgInfo[];
};

export type GraphChannelsParams = {
  readonly limit?: bigint;
  readonly after?: string;
};

export type ChannelUpdateInfo = {
  /** Milliseconds since the Unix epoch. */
  readonly timestamp: bigint;
  readonly enabled: boolean;
  readonly outbound_liquidity: bigint | undefined;
  /** Milliseconds. */
  readonly tlc_expiry_delta: bigint;
  readonly tlc_minimum_value: bigint;
  readonly fee_rate: bigint;
};

export type ChannelInfo = {
  readonly channel_outpoint: string;
  readonly node1: string;
  readonly node2: string;
  /** Milliseconds since the Unix epoch. */
  readonly created_timestamp: bigint;
  readonly update_info_of_node1: ChannelUpdateInfo | undefined;
  readonly update_info_of_node2: ChannelUpdateInfo | undefined;
  readonly capacity: bigint;
  readonly chain_hash: string;
  readonly udt_type_script: Script | undefined;
};

export type GraphChannelsResult = {
  readonly channels: readonly ChannelInfo[];
  readonly last_cursor: string;
};

export type ConnectPeerParams = {
  readonly address?: string;
  readonly pubkey?: string;
  readonly save?: boolean;
};

/** `address` is the one this connection used, not every address of the peer (README:1649-1657). */
export type PeerInfo = { readonly pubkey: string; readonly address: string };

export type ListPeersResult = { readonly peers: readonly PeerInfo[] };

export type ParseInvoiceResult = { readonly invoice: CkbInvoice };

/** `max_fee_rate` is per thousand, default 5 (README:810); `dry_run` sends nothing (README:845). */
export type SendPaymentParams = {
  readonly invoice: string;
  readonly max_fee_rate: bigint;
  readonly dry_run?: boolean;
  /** Seconds. */
  readonly timeout?: bigint;
};

export type PaymentResult = {
  readonly payment_hash: string;
  /** Known only on `Success`; it is the proof of payment and is never logged. */
  readonly payment_preimage: string | undefined;
  readonly status: PaymentStatus;
  readonly created_at: bigint;
  readonly last_updated_at: bigint;
  readonly failed_error: string | undefined;
  readonly fee: bigint;
};

/** With `channel_outpoint` the route must use that channel to reach `pubkey` (README:1515). */
export type HopRequire = {
  readonly pubkey: string;
  readonly channel_outpoint?: string;
};

/** `hops_info` excludes the payer and ends at the payee (README:910). */
export type BuildRouterParams = {
  readonly hops_info: readonly HopRequire[];
  readonly amount?: bigint;
  /** Milliseconds. */
  readonly final_tlc_expiry_delta?: bigint;
};

/** `target` receives `amount_received` over `channel_outpoint` (README:1714). */
export type RouterHop = {
  readonly target: string;
  readonly channel_outpoint: string;
  readonly amount_received: bigint;
  /** Milliseconds; fnn 0.10.1 returns a delta here (24 h by default), not an epoch time. */
  readonly incoming_tlc_expiry: bigint;
};

export type BuildRouterResult = { readonly router_hops: readonly RouterHop[] };

/** No `max_fee_rate`: the router already fixes the fee. */
export type SendPaymentWithRouterParams = {
  readonly invoice: string;
  readonly router: readonly RouterHop[];
  readonly dry_run?: boolean;
};

export const DEP_TYPES = ["code", "dep_group"] as const;
export type DepType = (typeof DEP_TYPES)[number];

/** CKB JSON-RPC shapes: every number is a hex string, kept exactly as fnn sent it. */
export type CkbOutPoint = { readonly tx_hash: string; readonly index: string };

export type CellDep = { readonly out_point: CkbOutPoint; readonly dep_type: DepType };

export type CkbCellInput = { readonly previous_output: CkbOutPoint; readonly since: string };

export type CkbCellOutput = {
  readonly capacity: string;
  readonly lock: Script;
  readonly type?: Script | null;
};

export type CkbJsonRpcTransaction = {
  readonly version: string;
  readonly cell_deps: readonly CellDep[];
  readonly header_deps: readonly string[];
  readonly inputs: readonly CkbCellInput[];
  readonly outputs: readonly CkbCellOutput[];
  readonly outputs_data: readonly string[];
  readonly witnesses: readonly string[];
};

/** No `one_way`: an externally funded channel is bidirectional (README:390-439). */
export type OpenChannelWithExternalFundingParams = Omit<
  OpenChannelParams,
  "one_way" | "shutdown_script"
> & {
  readonly shutdown_script: Script;
  readonly funding_lock_script: Script;
  readonly funding_lock_script_cell_deps?: readonly CellDep[];
};

/** `channel_id` is the final id; the structure of the transaction is frozen. */
export type OpenChannelWithExternalFundingResult = {
  readonly channel_id: string;
  readonly unsigned_funding_tx: CkbJsonRpcTransaction;
};

export type SubmitSignedFundingTxParams = {
  readonly channel_id: string;
  readonly signed_funding_tx: CkbJsonRpcTransaction;
};

export type SubmitSignedFundingTxResult = {
  readonly channel_id: string;
  readonly funding_tx_hash: string;
};
