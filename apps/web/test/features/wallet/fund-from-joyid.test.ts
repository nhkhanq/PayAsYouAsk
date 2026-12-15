import { SHANNONS_PER_CKB, type PollOutcome } from "@payasyouask/core";
import {
  FiberRpcError,
  type Channel,
  type CkbJsonRpcTransaction,
  type Script,
} from "@payasyouask/fiber";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fromCccTransaction,
  prepareFunding,
  SIGN_DEADLINE_MS,
  toCccTransaction,
  type FundFromJoyIdDeps,
  type FundingOps,
  type FundingSession,
} from "#src/features/wallet/fund-from-joyid.ts";
import { sameFundingStructure } from "#src/features/wallet/funding-checks.ts";
import type { SignOutcome } from "#src/features/wallet/joyid-popup.ts";

const ckb = (amount: bigint): bigint => amount * SHANNONS_PER_CKB;
const CHANNEL_ID = `0x${"7c".repeat(32)}`;
const WALLET: Script = {
  code_hash: "0xd23761b364210735c19c60561d213fb3beae2fd6172743719eff6920e020baac",
  hash_type: "type",
  args: "0x0001f949a9cc83edefcd580eb3f0f3bae187c4d008db",
};
const FUNDING_LOCK: Script = { ...WALLET, args: "0x00ab" };
const RESELLER = {
  pubkey: `03${"e2".repeat(32)}`,
  address: "/dns4/r/tcp/443/wss/p2p/QmYuSm9vvbh8bQ1PCeHwj1m8NLhvKRkXhn6TUAbgAvjeAa",
  minFundingShannons: ckb(200n),
};
const UNSIGNED: CkbJsonRpcTransaction = {
  version: "0x0",
  cell_deps: [{ out_point: { tx_hash: `0x${"4d".repeat(32)}`, index: "0x0" }, dep_type: "code" }],
  header_deps: [],
  inputs: [{ previous_output: { tx_hash: `0x${"9a".repeat(32)}`, index: "0x1" }, since: "0x0" }],
  outputs: [
    { capacity: `0x${ckb(200n).toString(16)}`, lock: FUNDING_LOCK, type: null },
    { capacity: `0x${(ckb(800n) - 5000n).toString(16)}`, lock: WALLET, type: null },
  ],
  outputs_data: ["0x", "0x"],
  witnesses: ["0x"],
};
const SIGNED = { ...UNSIGNED, witnesses: [`0x${"ab".repeat(40)}`] };

const channel = (stateName: Channel["state"]["state_name"]): Channel =>
  ({
    channel_id: CHANNEL_ID,
    state: { state_name: stateName, state_flags: [] },
  }) as unknown as Channel;
const outcome = (
  result: PollOutcome<Channel | undefined>["outcome"],
  stateName?: Channel["state"]["state_name"],
): PollOutcome<Channel | undefined> => ({
  outcome: result,
  lastObserved: stateName === undefined ? undefined : channel(stateName),
});

type Fakes = {
  readonly keyType?: "main_key" | "sub_key";
  readonly balanceShannons?: bigint;
  readonly walletInput?: bigint;
  readonly abandon?: PollOutcome<Channel | undefined>;
  readonly ready?: PollOutcome<Channel | undefined>;
  readonly signedTx?: CkbJsonRpcTransaction;
  readonly isInstalledApp?: boolean;
  readonly openError?: Error;
  readonly fundingTxHash?: string | undefined;
};

function setup(fakes: Fakes = {}) {
  const calls: string[] = [];
  let resolveSign: (outcome: SignOutcome) => void = () => undefined;
  const ops: FundingOps = {
    openForExternalFunding: () => {
      calls.push("open");
      if (fakes.openError !== undefined) return Promise.reject(fakes.openError);
      return Promise.resolve({
        opened: { channelId: CHANNEL_ID, unsignedFundingTx: UNSIGNED },
      });
    },
    submitFunding: (input) => {
      calls.push(`submit ${input.witnesses.join(",")}`);
      const fundingTxHash = "fundingTxHash" in fakes ? fakes.fundingTxHash : `0x${"3e".repeat(32)}`;
      return Promise.resolve({ submitted: { fundingTxHash } });
    },
    waitForFunding: () => {
      calls.push("waitForFunding");
      return Promise.resolve(fakes.ready ?? outcome("reached", "ChannelReady"));
    },
    abandonOpening: (channelId) => {
      calls.push(`abandon ${channelId}`);
      return Promise.resolve(fakes.abandon ?? outcome("reached"));
    },
  };
  const deps: FundFromJoyIdDeps = {
    joyId: {
      isInstalledApp: () => fakes.isInstalledApp === true,
      connect: () => {
        calls.push("connect");
        return Promise.resolve({ ok: { address: "ckt1q", keyType: fakes.keyType ?? "main_key" } });
      },
      openSigning: () => {
        calls.push("openSigning");
        return {
          outcome: new Promise<SignOutcome>((resolve) => {
            resolveSign = resolve;
          }),
          cancel: () => {
            resolveSign({ cancelled: "JOYID_CANCELLED" });
          },
        };
      },
    },
    chain: {
      lockOf: () => Promise.resolve(WALLET),
      joyIdCellDeps: () => Promise.resolve([]),
      balanceShannons: () => Promise.resolve(fakes.balanceShannons ?? ckb(5000n)),
      inputCells: () =>
        Promise.resolve([{ lock: WALLET, capacityShannons: fakes.walletInput ?? ckb(1000n) }]),
      signRequestTx: () => Promise.resolve({ tx: {} as never, witnessIndexes: [0] }),
      signedTx: () => fakes.signedTx ?? SIGNED,
    },
    ops: () => ops,
    rememberChannel: (known) => {
      calls.push(`remember ${known.channelId}`);
      return Promise.resolve();
    },
    reseller: RESELLER,
    appName: "app",
    redirectUrl: "https://app.example/",
    nowMs: Date.now,
  };
  const sign = (result: SignOutcome): void => {
    resolveSign(result);
  };
  return { deps, calls, sign };
}

async function session(deps: FundFromJoyIdDeps): Promise<FundingSession> {
  const prepared = await prepareFunding(deps, ckb(200n));
  if (prepared.kind !== "awaiting-signature") throw new Error(`not prepared: ${prepared.kind}`);
  return prepared.session;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("prepareFunding refusals", () => {
  it("refuses a sub key with JOYID_SUB_KEY_UNSUPPORTED and opens nothing", async () => {
    const { deps, calls } = setup({ keyType: "sub_key" });
    expect(await prepareFunding(deps, ckb(200n))).toEqual({
      kind: "refused",
      code: "JOYID_SUB_KEY_UNSUPPORTED",
    });
    expect(calls).toEqual(["connect"]);
  });

  it("refuses JOYID_BALANCE_TOO_LOW below funding plus margin, and opens nothing", async () => {
    const { deps, calls } = setup({ balanceShannons: ckb(261n) });
    expect(await prepareFunding(deps, ckb(200n))).toMatchObject({
      code: "JOYID_BALANCE_TOO_LOW",
    });
    expect(calls).toEqual(["connect"]);
  });

  it("refuses a spend above amount plus fee cap and abandons the opening", async () => {
    const { deps, calls } = setup({ walletInput: ckb(1100n) });
    expect(await prepareFunding(deps, ckb(200n))).toMatchObject({
      code: "FUND_SPEND_ABOVE_AMOUNT",
    });
    expect(calls).toEqual(["connect", "open", `abandon ${CHANNEL_ID}`]);
  });
});

describe("prepareFunding refusals before anything opens", () => {
  it("refuses the installed app with JOYID_POPUP_UNSUPPORTED before any connect", async () => {
    const { deps, calls } = setup({ isInstalledApp: true });
    expect(await prepareFunding(deps, ckb(200n))).toMatchObject({
      code: "JOYID_POPUP_UNSUPPORTED",
    });
    expect(calls).toEqual([]);
  });

  it("refuses an amount below the minimum with FUND_BELOW_MINIMUM, with no connect", async () => {
    const { deps, calls } = setup();
    expect(await prepareFunding(deps, ckb(199n))).toMatchObject({ code: "FUND_BELOW_MINIMUM" });
    expect(calls).toEqual([]);
  });

  it("says the wallet's coins are held when the node finds too little to spend", async () => {
    const { deps } = setup({
      openError: new FiberRpcError(
        "RPC_ERROR",
        "Failed to build unsigned funding tx: balance capacity error: need more capacity, value=300.00001377",
      ),
    });
    expect(await prepareFunding(deps, ckb(200n))).toMatchObject({
      code: "FUND_WALLET_CELLS_HELD",
    });
  });

  it("refuses FUND_OPEN_REFUSED when the opens were refused, and abandons nothing", async () => {
    const { deps, calls } = setup({ openError: new FiberRpcError("RPC_ERROR", "TxAbort") });
    expect(await prepareFunding(deps, ckb(200n))).toMatchObject({ code: "FUND_OPEN_REFUSED" });
    expect(calls).toEqual(["connect", "open"]);
  });
});

describe("the signing session", () => {
  it("cancel abandons the opened id, ends not-funded, never submits or remembers", async () => {
    const { deps, calls } = setup();
    const opened = await session(deps);
    const signing = opened.sign();
    expect(await opened.cancel()).toEqual({ kind: "not-funded" });
    expect(await signing).toEqual({ kind: "not-funded" });
    expect(calls).toEqual(["connect", "open", "openSigning", `abandon ${CHANNEL_ID}`]);
  });

  it("an error reply from JoyID abandons the same way", async () => {
    const { deps, calls, sign } = setup();
    const opened = await session(deps);
    const signing = opened.sign();
    sign({ cancelled: "JOYID_CANCELLED" });
    expect(await signing).toEqual({ kind: "not-funded" });
    expect(calls).not.toContain(`remember ${CHANNEL_ID}`);
  });

  it("the deadline abandons even when Sign was never tapped", async () => {
    const { deps, calls } = setup();
    await session(deps);
    await vi.advanceTimersByTimeAsync(SIGN_DEADLINE_MS);
    expect(calls).toEqual(["connect", "open", `abandon ${CHANNEL_ID}`]);
  });

  it("an abandon that times out is unconfirmed, never not-funded", async () => {
    const { deps } = setup({ abandon: outcome("timeout", "NegotiatingFunding") });
    const opened = await session(deps);
    expect(await opened.cancel()).toEqual({
      kind: "unconfirmed",
      stage: "abandon",
      channelId: CHANNEL_ID,
    });
  });

  it("a signed transaction whose structure changed is refused and abandoned", async () => {
    const changed = { ...SIGNED, outputs: SIGNED.outputs.slice(0, 1) };
    const { deps, calls, sign } = setup({ signedTx: changed });
    const opened = await session(deps);
    const signing = opened.sign();
    sign({ signed: {} });
    expect(await signing).toEqual({ kind: "refused", code: "FUND_TX_CHANGED" });
    expect(calls.some((call) => call.startsWith("submit"))).toBe(false);
    expect(calls).toContain(`abandon ${CHANNEL_ID}`);
  });

  it("ignores a signature that arrives after cancel", async () => {
    const { deps, calls, sign } = setup();
    const opened = await session(deps);
    const signing = opened.sign();
    const cancelled = opened.cancel();
    sign({ signed: {} });
    await cancelled;
    await signing;
    expect(calls.some((call) => call.startsWith("submit"))).toBe(false);
  });

  it("submits once, then remembers the channel only once it is ready", async () => {
    const { deps, calls, sign } = setup();
    const opened = await session(deps);
    const signing = opened.sign();
    sign({ signed: {} });
    expect(await signing).toMatchObject({ kind: "funded" });
    expect(await opened.sign()).toMatchObject({ kind: "funded" });
    expect(calls).toEqual([
      "connect",
      "open",
      "openSigning",
      `submit ${SIGNED.witnesses.join(",")}`,
      "waitForFunding",
      `remember ${CHANNEL_ID}`,
    ]);
  });

  it("does not remember a submitted channel whose funding never became ready", async () => {
    const { deps, calls, sign } = setup({ ready: outcome("failed", "Closed") });
    const opened = await session(deps);
    const signing = opened.sign();
    sign({ signed: {} });
    await signing;
    expect(calls).not.toContain(`remember ${CHANNEL_ID}`);
  });

  it("reports confirming once submitted, and ended when the deadline abandons", async () => {
    const submitted = setup();
    const stages: string[] = [];
    const opened = await session(submitted.deps);
    opened.watch((update) => stages.push(update.stage));
    const signing = opened.sign();
    submitted.sign({ signed: {} });
    await signing;
    const expired = setup();
    const idle = await session(expired.deps);
    idle.watch((update) => stages.push(update.stage));
    await vi.advanceTimersByTimeAsync(SIGN_DEADLINE_MS);
    expect(stages).toEqual(["confirming", "ended"]);
  });

  it.each(["timeout", "failed"] as const)(
    "a ready poll that ends %s is unconfirmed, not funded",
    async (result) => {
      const { deps, sign } = setup({ ready: outcome(result, "AwaitingChannelReady") });
      const opened = await session(deps);
      const signing = opened.sign();
      sign({ signed: {} });
      expect(await signing).toEqual({ kind: "unconfirmed", stage: "ready", channelId: CHANNEL_ID });
    },
  );
});

describe("CCC conversion", () => {
  it("keeps the structure of fnn's transaction through a CCC round trip", () => {
    const back = fromCccTransaction(toCccTransaction(SIGNED));
    expect(back && sameFundingStructure(SIGNED, back)).toBe(true);
    expect(back?.witnesses).toEqual(SIGNED.witnesses);
  });
});
