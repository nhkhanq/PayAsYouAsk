// Devnet stand-in for the in-page node: the same wrapper over HTTP to an fnn. Prints hashes and
// statuses only, never an invoice or a preimage. CKB_RPC_URL, if set, mines a block a second.
import process from "node:process";
import { createFiberRpcClient } from "#src/fiber-rpc-client.ts";
import { FiberRpcError } from "#src/rpc-error.ts";
import type { Channel } from "#src/rpc-types.ts";
import { createUserChannelOps, type PayResult } from "#src/user-channel.ts";

const FUNDING_SHANNONS = 20_000_000_000n;
const MIN_FUNDING_SHANNONS = 10_000_000_000n;
const AMOUNT_SHANNONS = 100_000_000n;
const RESELLER_FEE_PER_MILLION = 100_000n;
const MAX_FEE_RATE_PER_THOUSAND = 150n;
const PAYMENTS = 3;
const NO_ROUTE_RETRIES = 5;
const CLOSE_FEE_RATE = 1000n;
const INTERVALS = {
  pollIntervalMs: 500,
  openTimeoutMs: 120_000,
  payTimeoutMs: 60_000,
  closeTimeoutMs: 120_000,
};

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  return value;
}

function describeChannel(channel: Channel): string {
  return [
    channel.channel_id,
    channel.state.state_name,
    `one_way=${String(channel.is_one_way)}`,
    `public=${String(channel.is_public)}`,
    `local=${String(channel.local_balance)}`,
    `remote=${String(channel.remote_balance)}`,
  ].join(" ");
}

function describePay(result: PayResult): string {
  if ("refuse" in result) return `refuse ${result.refuse}`;
  if ("wait" in result) return `wait ${result.wait}`;
  const fee = result.lastObserved?.fee;
  return `${result.outcome} status=${result.lastObserved?.status ?? "unknown"} fee=${String(fee)}`;
}

function randomPreimage(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function startMining(url: string | undefined): () => void {
  if (url === undefined || url === "") return () => undefined;
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "generate_block", params: [] });
  const timer = setInterval(() => {
    fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body }).catch(
      (error: unknown) => {
        console.error(`generate_block failed: ${error instanceof Error ? error.name : "error"}`);
      },
    );
  }, 1000);
  return () => {
    clearInterval(timer);
  };
}

async function main(): Promise<void> {
  const user = createFiberRpcClient({ url: env("FIBER_RPC_URL") });
  const reseller = createFiberRpcClient({ url: env("RESELLER_RPC_URL") });
  const service = createFiberRpcClient({ url: env("SERVICE_RPC_URL") });
  const stopMining = startMining(process.env.CKB_RPC_URL);
  const ops = createUserChannelOps({
    client: user,
    intervals: INTERVALS,
    logger: (line) => {
      console.log(`  [wrapper] ${line}`);
    },
  });
  try {
    const [userInfo, resellerInfo, serviceInfo] = await Promise.all([
      user.nodeInfo(),
      reseller.nodeInfo(),
      service.nodeInfo(),
    ]);
    console.log(
      `user=${userInfo.pubkey} reseller=${resellerInfo.pubkey} service=${serviceInfo.pubkey}`,
    );
    const resellerAddress = resellerInfo.addresses.find((address) => address.startsWith("/dns4/"));
    if (resellerAddress === undefined) throw new Error("the reseller lists no /dns4/ address");

    console.log("list_channels before:");
    for (const channel of await ops.listChannels({ include_closed: false })) {
      console.log(`  ${describeChannel(channel)}`);
    }

    const opened = await ops.openOneWayChannel({
      resellerPubkey: resellerInfo.pubkey,
      resellerAddress,
      fundingShannons: FUNDING_SHANNONS,
      minFundingShannons: MIN_FUNDING_SHANNONS,
    });
    if (!("outcome" in opened) || opened.outcome !== "reached" || !opened.lastObserved) {
      throw new Error(
        `open did not reach ChannelReady: ${JSON.stringify(opened, (_k, v: unknown) =>
          typeof v === "bigint" ? String(v) : v,
        )}`,
      );
    }
    const channel = opened.lastObserved;
    console.log(`open reached: ${describeChannel(channel)} temporary=${opened.temporaryChannelId}`);

    const routingFeeShannons = (AMOUNT_SHANNONS * RESELLER_FEE_PER_MILLION) / 1_000_000n;
    for (let index = 1; index <= PAYMENTS; index++) {
      const created = await service.newInvoice({
        amount: AMOUNT_SHANNONS,
        currency: "Fibd",
        description: `payasyouask smoke ${String(index)}`,
        expiry: 600n,
        hash_algorithm: "sha256",
        payment_preimage: randomPreimage(),
      });
      const paymentHash = created.invoice.data.payment_hash;
      const quote = {
        amountShannons: AMOUNT_SHANNONS,
        payeePublicKey: serviceInfo.pubkey,
        currency: "Fibd" as const,
        routingFeeShannons,
      };
      const input = {
        invoice: created.invoice_address,
        quote,
        maxFeeRatePerThousand: MAX_FEE_RATE_PER_THOUSAND,
      };
      let result = await ops.pay(input);
      for (let retry = 0; "wait" in result && retry < NO_ROUTE_RETRIES; retry++) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        result = await ops.pay(input);
      }
      for (let poll = 0; "outcome" in result && result.outcome === "timeout" && poll < 5; poll++) {
        result = await ops.waitForPayment(paymentHash);
      }
      const invoice = await service.getInvoice(paymentHash);
      console.log(
        `pay ${String(index)} hash=${paymentHash} amount=${String(AMOUNT_SHANNONS)} ` +
          `quoted_fee=${String(routingFeeShannons)} ` +
          `cap=${String(MAX_FEE_RATE_PER_THOUSAND)}/1000 ` +
          `-> ${describePay(result)}; service invoice=${invoice.status}`,
      );
    }

    console.log("list_channels after payments:");
    for (const listed of await ops.listChannels({ include_closed: false })) {
      console.log(`  ${describeChannel(listed)}`);
    }

    const closed = await ops.closeChannel({
      channelId: channel.channel_id,
      closeScript: userInfo.default_funding_lock_script,
      feeRate: CLOSE_FEE_RATE,
    });
    const last = closed.lastObserved;
    console.log(
      `close ${closed.outcome}: ${last === undefined ? "not listed" : describeChannel(last)}`,
    );

    console.log("list_channels after close (include_closed):");
    for (const listed of await ops.listChannels({ include_closed: true })) {
      console.log(`  ${describeChannel(listed)}`);
    }
  } finally {
    stopMining();
  }
}

main().catch((error: unknown) => {
  const code = error instanceof FiberRpcError ? error.code : "SMOKE_FAILED";
  const message = error instanceof Error ? error.message : "unknown error";
  console.error(`smoke:user-channel ${code}: ${message}`);
  process.exitCode = 1;
});
