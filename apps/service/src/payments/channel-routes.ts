import { FiberRpcError, type Channel } from "@payasyouask/fiber";
import { IMAGE_FINAL_EXPIRY_DELTA_MS } from "#src/media/image-jobs.ts";

export type ChannelRoute = {
  readonly resellerPubkey: string;
  readonly chatChannelOutpoint: string;
  readonly holdChannelOutpoint: string;
  readonly isShared: boolean;
};

export type ChannelRoutesResult =
  { readonly ok: readonly ChannelRoute[] } | { readonly wait: "ROUTES_UNAVAILABLE" };

export type ChannelRoutesOptions = {
  readonly listChannels: () => Promise<readonly Channel[]>;
  readonly now: () => number;
  readonly maxAgeMs: number;
  /** The largest amount one hold brings to the service, read at each refresh. */
  readonly minHoldBalanceShannons: () => bigint;
};

type Usable = { readonly pubkey: string; readonly outpoint: string; readonly remote: bigint };

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// A remote payer can name only a public channel in its route; images are priced in CKB.
function usable(channel: Channel): Usable | undefined {
  const isUsable =
    channel.state.state_name === "ChannelReady" &&
    channel.enabled &&
    channel.is_public &&
    channel.funding_udt_type_script === undefined;
  return isUsable && channel.channel_outpoint !== undefined
    ? { pubkey: channel.pubkey, outpoint: channel.channel_outpoint, remote: channel.remote_balance }
    : undefined;
}

// Chat goes where the reseller has the most to send; holds take the next channel.
function byChatPreference(a: Usable, b: Usable): number {
  if (a.remote !== b.remote) return a.remote > b.remote ? -1 : 1;
  return compareText(a.outpoint, b.outpoint);
}

// A hold channel must let the reseller forward at least one image; otherwise holds share chat's.
export function assignChannelRoutes(
  channels: readonly Channel[],
  minHoldBalanceShannons = 0n,
): readonly ChannelRoute[] {
  const byReseller = new Map<string, Usable[]>();
  for (const entry of channels.map(usable)) {
    if (entry === undefined) continue;
    byReseller.set(entry.pubkey, [...(byReseller.get(entry.pubkey) ?? []), entry]);
  }
  return [...byReseller]
    .sort(([a], [b]) => compareText(a, b))
    .flatMap(([resellerPubkey, entries]) => {
      const [chat, ...others] = [...entries].sort(byChatPreference);
      const hold = others.find((entry) => entry.remote >= minHoldBalanceShannons) ?? chat;
      if (chat === undefined || hold === undefined) return [];
      return [
        {
          resellerPubkey,
          chatChannelOutpoint: chat.outpoint,
          holdChannelOutpoint: hold.outpoint,
          isShared: chat === hold,
        },
      ];
    });
}

export function createChannelRoutes(
  options: ChannelRoutesOptions,
): () => Promise<ChannelRoutesResult> {
  let cached: { readonly routes: readonly ChannelRoute[]; readonly atMs: number } | undefined;
  let pending: Promise<ChannelRoutesResult> | undefined;

  async function load(): Promise<ChannelRoutesResult> {
    try {
      const channels = await options.listChannels();
      const routes = assignChannelRoutes(channels, options.minHoldBalanceShannons());
      cached = { routes, atMs: options.now() };
      return { ok: routes };
    } catch (error) {
      if (error instanceof FiberRpcError) return { wait: "ROUTES_UNAVAILABLE" };
      throw error;
    }
  }

  return () => {
    if (cached !== undefined && options.now() - cached.atMs < options.maxAgeMs) {
      return Promise.resolve({ ok: cached.routes });
    }
    pending ??= load().finally(() => {
      pending = undefined;
    });
    return pending;
  };
}

// Used when the payer cannot read a hop's delta; 240 min is what the testnet reseller announced.
export const DEFAULT_HOP_TLC_EXPIRY_DELTA_MS = 14_400_000n;

// Measured on fnn 0.10.1: a pinned route through a hop is refused ("route hop incoming_tlc_expiry
// is too small") when the final expiry is below the hop's outbound `tlc_expiry_delta`.
export function pinnedFinalTlcExpiryDeltaMs(
  hopTlcExpiryDeltasMs: readonly (bigint | undefined)[],
  fallbackHopTlcExpiryDeltaMs: bigint = DEFAULT_HOP_TLC_EXPIRY_DELTA_MS,
): bigint {
  return hopTlcExpiryDeltasMs
    .map((deltaMs) => deltaMs ?? fallbackHopTlcExpiryDeltaMs)
    .reduce((max, deltaMs) => (deltaMs > max ? deltaMs : max), IMAGE_FINAL_EXPIRY_DELTA_MS);
}
