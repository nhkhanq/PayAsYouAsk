import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createVoucherFileWriter,
  createVoucherStore,
  loadVoucherRecords,
  VoucherStoreError,
  type VoucherFileSystem,
  type VoucherFileWriter,
} from "#src/voucher-store.ts";

const ID = "a1".repeat(32);
const OTHER_ID = "b2".repeat(32);
const ADDRESS_A = "ckt1-address-a";
const ADDRESS_B = "ckt1-address-b";
const TRANSFER = {
  amountShannons: 20_000_000_000n,
  txHash: `0x${"cd".repeat(32)}`,
  signedTx: "0x0102",
};

function tempFile(): string {
  return join(mkdtempSync(join(tmpdir(), "reseller-store-")), "vouchers.json");
}

async function storeWithVoucher(path = tempFile()) {
  const store = createVoucherStore({ path });
  await store.add([{ id: ID, valueUsdCents: 10n, issuedAtMs: 1000 }]);
  return { store, path };
}

function storeError(run: () => unknown): VoucherStoreError {
  try {
    run();
  } catch (error) {
    if (error instanceof VoucherStoreError) return error;
    throw error;
  }
  throw new Error("expected a voucher store error");
}

describe("voucher store claims", () => {
  it("claims a code once; another address is refused, the same one told it runs", async () => {
    const { store } = await storeWithVoucher();
    expect(store.claim(ID, ADDRESS_A)).toEqual({
      claimed: { state: "claimed", valueUsdCents: 10n, issuedAtMs: 1000, address: ADDRESS_A },
    });
    expect(store.claim(ID, ADDRESS_B)).toEqual({ refuse: "VOUCHER_USED" });
    expect(store.claim(ID, ADDRESS_A)).toHaveProperty("inProgress");
  });

  it("refuses an unknown id with VOUCHER_UNKNOWN", async () => {
    const { store } = await storeWithVoucher();
    expect(store.claim(OTHER_ID, ADDRESS_A)).toEqual({ refuse: "VOUCHER_UNKNOWN" });
  });

  it("makes a released claim claimable again, by any address", async () => {
    const { store } = await storeWithVoucher();
    store.claim(ID, ADDRESS_A);
    store.release(ID);
    expect(store.claim(ID, ADDRESS_B)).toHaveProperty("claimed");
  });

  it("never releases a code that is sending or redeemed", async () => {
    const { store } = await storeWithVoucher();
    store.claim(ID, ADDRESS_A);
    await store.markSending(ID, TRANSFER);
    expect(
      storeError(() => {
        store.release(ID);
      }).code,
    ).toBe("VOUCHER_STATE_INVALID");
    await store.markRedeemed(ID, 2000);
    expect(
      storeError(() => {
        store.release(ID);
      }).code,
    ).toBe("VOUCHER_STATE_INVALID");
  });

  it("resumes a sending or redeemed record for the same address and refuses another", async () => {
    const { store } = await storeWithVoucher();
    store.claim(ID, ADDRESS_A);
    await store.markSending(ID, TRANSFER);
    expect(store.claim(ID, ADDRESS_A)).toMatchObject({
      resume: { state: "sending", txHash: TRANSFER.txHash },
    });
    expect(store.claim(ID, ADDRESS_B)).toEqual({ refuse: "VOUCHER_USED" });
  });
});

describe("voucher store listing", () => {
  it("lists every record, and changing the list changes nothing in the store", async () => {
    const store = createVoucherStore({ path: tempFile(), write: () => Promise.resolve() });
    await store.add([{ id: ID, valueUsdCents: 10n, issuedAtMs: 1000 }]);
    await store.add([{ id: OTHER_ID, valueUsdCents: 25n, issuedAtMs: 2000 }]);
    const listed = store.list() as unknown[];
    expect(listed).toHaveLength(2);
    listed.length = 0;
    expect(store.list()).toHaveLength(2);
    expect(store.get(ID)).toEqual({ state: "issued", valueUsdCents: 10n, issuedAtMs: 1000 });
  });

  it("lists nothing for an empty store", () => {
    expect(createVoucherStore({ path: tempFile() }).list()).toEqual([]);
  });
});

describe("voucher store file", () => {
  it("keeps sending and redeemed codes used after a reload", async () => {
    const path = tempFile();
    const { store } = await storeWithVoucher(path);
    await store.add([{ id: OTHER_ID, valueUsdCents: 5n, issuedAtMs: 1000 }]);
    store.claim(ID, ADDRESS_A);
    await store.markSending(ID, TRANSFER);
    store.claim(OTHER_ID, ADDRESS_A);
    await store.markSending(OTHER_ID, TRANSFER);
    await store.markRedeemed(OTHER_ID, 3000);

    const reloaded = createVoucherStore({ path, records: loadVoucherRecords(path) });
    expect(reloaded.claim(ID, ADDRESS_B)).toEqual({ refuse: "VOUCHER_USED" });
    expect(reloaded.claim(OTHER_ID, ADDRESS_B)).toEqual({ refuse: "VOUCHER_USED" });
    expect(reloaded.get(ID)).toEqual({
      state: "sending",
      valueUsdCents: 10n,
      issuedAtMs: 1000,
      address: ADDRESS_A,
      ...TRANSFER,
    });
    expect(reloaded.get(OTHER_ID)).toMatchObject({ state: "redeemed", redeemedAtMs: 3000 });
  });

  it("saves a claim not yet sending as issued, since nothing was broadcast", async () => {
    const path = tempFile();
    const { store } = await storeWithVoucher(path);
    store.claim(ID, ADDRESS_A);
    await store.add([{ id: OTHER_ID, valueUsdCents: 5n, issuedAtMs: 1000 }]);
    expect(loadVoucherRecords(path).get(ID)).toEqual({
      state: "issued",
      valueUsdCents: 10n,
      issuedAtMs: 1000,
    });
  });

  it("treats a missing file as an empty store", () => {
    expect(loadVoucherRecords(tempFile()).size).toBe(0);
  });

  it.each([
    ["truncated", '{"version":1,"vouchers":{'],
    ["of the wrong shape", '{"version":1,"vouchers":[]}'],
    ["holding a bad record", `{"version":1,"vouchers":{"${ID}":{"state":"sending"}}}`],
    ["of another version", '{"version":2,"vouchers":{}}'],
  ])("refuses a file that is %s with VOUCHER_FILE_CORRUPT", (_case, content) => {
    const path = tempFile();
    writeFileSync(path, content);
    expect(storeError(() => loadVoucherRecords(path)).code).toBe("VOUCHER_FILE_CORRUPT");
  });

  it("never writes a voucher id prefix as a code, and holds only ids and values", async () => {
    const path = tempFile();
    await storeWithVoucher(path);
    const text = readFileSync(path, "utf8");
    expect(text).not.toMatch(/PAYA/i);
    expect(JSON.parse(text)).toEqual({
      version: 1,
      vouchers: { [ID]: { state: "issued", valueUsdCents: "10", issuedAtMs: 1000 } },
    });
  });

  it("puts a claim back when saving the sending record fails, so it can be released", async () => {
    let shouldFail = false;
    const write: VoucherFileWriter = () =>
      shouldFail ? Promise.reject(new Error("disk full")) : Promise.resolve();
    const store = createVoucherStore({ path: tempFile(), write });
    await store.add([{ id: ID, valueUsdCents: 10n, issuedAtMs: 1000 }]);
    store.claim(ID, ADDRESS_A);
    shouldFail = true;
    await expect(store.markSending(ID, TRANSFER)).rejects.toMatchObject({
      code: "VOUCHER_FILE_UNWRITABLE",
    });
    expect(store.get(ID)?.state).toBe("claimed");
    store.release(ID);
    expect(store.get(ID)?.state).toBe("issued");
  });

  it("runs one write at a time and every write carries the latest records", async () => {
    const bodies: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const write: VoucherFileWriter = async (_path, body) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      bodies.push(body);
      inFlight -= 1;
    };
    const store = createVoucherStore({ path: tempFile(), write });
    await Promise.all([
      store.add([{ id: ID, valueUsdCents: 10n, issuedAtMs: 1 }]),
      store.add([{ id: OTHER_ID, valueUsdCents: 5n, issuedAtMs: 1 }]),
    ]);
    expect(maxInFlight).toBe(1);
    expect(bodies.at(-1)).toContain(ID);
    expect(bodies.at(-1)).toContain(OTHER_ID);
  });
});

describe("writing the voucher file", () => {
  function recordingFs(failOn?: string): {
    readonly fs: VoucherFileSystem;
    readonly calls: string[];
  } {
    const calls: string[] = [];
    const step = (name: string): Promise<void> =>
      name === failOn ? Promise.reject(new Error(name)) : Promise.resolve(void calls.push(name));
    const fs: VoucherFileSystem = {
      mkdir: (path) => step(`mkdir ${path}`),
      open: (path, flags, mode) =>
        step(`open ${path} ${flags} ${String(mode ?? "")}`.trim()).then(() => ({
          writeFile: (body: string) => step(`write ${body}`),
          sync: () => step(`sync ${path}`),
          close: () => step(`close ${path}`),
        })),
      rename: (from, to) => step(`rename ${from} ${to}`),
    };
    return { fs, calls };
  }

  it("flushes the temp file before the rename and the directory after it", async () => {
    const { fs, calls } = recordingFs();
    await createVoucherFileWriter(fs)("/data/vouchers.json", "{}");
    expect(calls).toEqual([
      "mkdir /data",
      `open /data/vouchers.json.tmp w ${String(0o600)}`,
      "write {}",
      "sync /data/vouchers.json.tmp",
      "close /data/vouchers.json.tmp",
      "rename /data/vouchers.json.tmp /data/vouchers.json",
      "open /data r",
      "sync /data",
      "close /data",
    ]);
  });

  it("never renames a temp file whose flush failed, and still closes it", async () => {
    const { fs, calls } = recordingFs("sync /data/vouchers.json.tmp");
    await expect(createVoucherFileWriter(fs)("/data/vouchers.json", "{}")).rejects.toThrow();
    expect(calls).toContain("close /data/vouchers.json.tmp");
    expect(calls.some((call) => call.startsWith("rename"))).toBe(false);
  });

  it("reports a failed flush through the store as VOUCHER_FILE_UNWRITABLE", async () => {
    const { fs } = recordingFs("sync /data/vouchers.json.tmp");
    const store = createVoucherStore({
      path: "/data/vouchers.json",
      write: createVoucherFileWriter(fs),
    });
    await expect(store.add([{ id: ID, valueUsdCents: 10n, issuedAtMs: 1 }])).rejects.toMatchObject({
      code: "VOUCHER_FILE_UNWRITABLE",
    });
  });
});
