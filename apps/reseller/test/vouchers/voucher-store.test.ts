import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createVoucherFileWriter,
  createVoucherStore,
  creditDestination,
  loadVoucherFile,
  loadVoucherRecords,
  VoucherStoreError,
  type VoucherFileSystem,
  type VoucherFileWriter,
} from "#src/vouchers/voucher-store.ts";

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

describe("gift records", () => {
  const GIFT_ID = "c3".repeat(32);
  const GIFT = { id: GIFT_ID, voucherId: ID, createdAtMs: 1000, expiresAtMs: 9000 };
  // The atomic writer flushes the directory, which some systems refuse; these tests are about
  // the records, not the flush.
  const plainWrite: VoucherFileWriter = (path, body) => {
    writeFileSync(path, body);
    return Promise.resolve();
  };

  async function storeWithGift(path = tempFile()) {
    const store = createVoucherStore({ path, write: plainWrite });
    await store.add([{ id: ID, valueUsdCents: 10n, issuedAtMs: 1000 }]);
    await store.addGift(GIFT);
    return { store, path };
  }

  async function storeErrorOf(run: () => Promise<unknown>): Promise<VoucherStoreError> {
    try {
      await run();
    } catch (error) {
      if (error instanceof VoucherStoreError) return error;
      throw error;
    }
    throw new Error("expected a voucher store error");
  }

  it("returns a gift for an issued voucher with its voucher id and expiry", async () => {
    const { store } = await storeWithGift();
    expect(store.getGift(GIFT_ID)).toEqual({ voucherId: ID, createdAtMs: 1000, expiresAtMs: 9000 });
    expect(store.getGift(OTHER_ID)).toBeUndefined();
  });

  it("lists every gift with its id, as a copy", async () => {
    const { store } = await storeWithGift();
    expect(store.listGifts()).toEqual([GIFT]);
    (store.listGifts() as unknown[]).length = 0;
    expect(store.listGifts()).toHaveLength(1);
  });

  it("keeps a gift after a reload, and does not count it as a voucher", async () => {
    const { path } = await storeWithGift();
    const file = loadVoucherFile(path);
    expect(file.gifts.get(GIFT_ID)).toEqual({
      voucherId: ID,
      createdAtMs: 1000,
      expiresAtMs: 9000,
    });
    expect(file.vouchers.size).toBe(1);
    const reloaded = createVoucherStore({ path, ...{ records: file.vouchers, gifts: file.gifts } });
    expect(reloaded.list()).toHaveLength(1);
    expect(reloaded.getGift(GIFT_ID)?.voucherId).toBe(ID);
  });

  it("loads a file with no gifts key with no gifts", () => {
    const path = tempFile();
    writeFileSync(
      path,
      `{"version":1,"vouchers":{"${ID}":{"state":"issued","valueUsdCents":"10","issuedAtMs":1}}}`,
    );
    const file = loadVoucherFile(path);
    expect(file.gifts.size).toBe(0);
    expect(file.vouchers.size).toBe(1);
  });

  it.each([
    ["gifts that are not an object", "[]"],
    ["a gift with no expiry", `{"${"c3".repeat(32)}":{"voucherId":"${ID}","createdAtMs":1}}`],
    [
      "a gift for an unknown voucher",
      `{"${"c3".repeat(32)}":{"voucherId":"${OTHER_ID}","createdAtMs":1,"expiresAtMs":2}}`,
    ],
    [
      "a gift that expires before it was made",
      `{"${"c3".repeat(32)}":{"voucherId":"${ID}","createdAtMs":5,"expiresAtMs":2}}`,
    ],
    [
      "a gift under a voucher's id",
      `{"${ID}":{"voucherId":"${ID}","createdAtMs":1,"expiresAtMs":2}}`,
    ],
    ["a gift with a bad id", `{"nope":{"voucherId":"${ID}","createdAtMs":1,"expiresAtMs":2}}`],
  ])("refuses a file with %s with VOUCHER_FILE_CORRUPT", (_case, gifts) => {
    const path = tempFile();
    const voucher = `"${ID}":{"state":"issued","valueUsdCents":"10","issuedAtMs":1}`;
    writeFileSync(path, `{"version":1,"vouchers":{${voucher}},"gifts":${gifts}}`);
    expect(storeError(() => loadVoucherFile(path)).code).toBe("VOUCHER_FILE_CORRUPT");
  });

  it("refuses a gift id a voucher or gift already uses with VOUCHER_ID_DUPLICATE", async () => {
    const { store } = await storeWithGift();
    expect((await storeErrorOf(() => store.addGift(GIFT))).code).toBe("VOUCHER_ID_DUPLICATE");
    expect((await storeErrorOf(() => store.addGift({ ...GIFT, id: ID }))).code).toBe(
      "VOUCHER_ID_DUPLICATE",
    );
    const voucherOnGiftId = () => store.add([{ id: GIFT_ID, valueUsdCents: 1n, issuedAtMs: 1 }]);
    expect((await storeErrorOf(voucherOnGiftId)).code).toBe("VOUCHER_ID_DUPLICATE");
  });

  it("refuses a gift for a voucher that is not issued with VOUCHER_STATE_INVALID", async () => {
    const store = createVoucherStore({ path: tempFile(), write: plainWrite });
    await store.add([{ id: ID, valueUsdCents: 10n, issuedAtMs: 1000 }]);
    store.claim(ID, ADDRESS_A);
    expect((await storeErrorOf(() => store.addGift(GIFT))).code).toBe("VOUCHER_STATE_INVALID");
    expect((await storeErrorOf(() => store.addGift({ ...GIFT, voucherId: OTHER_ID }))).code).toBe(
      "VOUCHER_STATE_INVALID",
    );
    expect(store.getGift(GIFT_ID)).toBeUndefined();
  });

  it("keeps no gift in memory when saving it fails", async () => {
    let shouldFail = false;
    const write: VoucherFileWriter = () =>
      shouldFail ? Promise.reject(new Error("disk full")) : Promise.resolve();
    const store = createVoucherStore({ path: tempFile(), write });
    await store.add([{ id: ID, valueUsdCents: 10n, issuedAtMs: 1000 }]);
    shouldFail = true;
    expect((await storeErrorOf(() => store.addGift(GIFT))).code).toBe("VOUCHER_FILE_UNWRITABLE");
    expect(store.getGift(GIFT_ID)).toBeUndefined();
  });

  it("writes gifts by id only, never a code", async () => {
    const { path } = await storeWithGift();
    const text = readFileSync(path, "utf8");
    expect(text).not.toMatch(/PAYA/i);
    expect(JSON.parse(text)).toEqual({
      version: 1,
      vouchers: { [ID]: { state: "issued", valueUsdCents: "10", issuedAtMs: 1000 } },
      gifts: { [GIFT_ID]: { voucherId: ID, createdAtMs: 1000, expiresAtMs: 9000 } },
    });
  });
});

describe("voucher store credit", () => {
  const ACCOUNT = "c3".repeat(32);
  const TO_CREDIT = creditDestination(ACCOUNT);
  const TOPUP = {
    paymentHashHex: `0x${"ef".repeat(32)}`,
    invoice: "fibt1example",
    amountShannons: 1_000_000_000n,
  };

  it("keeps crediting and credited records used after a reload", async () => {
    const { store, path } = await storeWithVoucher();
    await store.add([{ id: OTHER_ID, valueUsdCents: 5n, issuedAtMs: 1000 }]);
    store.claim(ID, TO_CREDIT);
    store.claim(OTHER_ID, TO_CREDIT);
    await store.markCrediting(ID, TOPUP);
    await store.markCrediting(OTHER_ID, { ...TOPUP, paymentHashHex: `0x${"01".repeat(32)}` });
    await store.markCredited(OTHER_ID, 2000);
    const records = loadVoucherRecords(path);
    expect(records.get(ID)).toEqual({
      state: "crediting",
      valueUsdCents: 10n,
      issuedAtMs: 1000,
      address: TO_CREDIT,
      accountId: ACCOUNT,
      ...TOPUP,
    });
    expect(records.get(OTHER_ID)).toMatchObject({ state: "credited", creditedAtMs: 2000 });
  });

  it("resumes a crediting code for its account; refuses another account or address", async () => {
    const { store } = await storeWithVoucher();
    store.claim(ID, TO_CREDIT);
    await store.markCrediting(ID, TOPUP);
    expect(store.claim(ID, TO_CREDIT)).toMatchObject({ resume: { state: "crediting" } });
    expect(store.claim(ID, creditDestination("d4".repeat(32)))).toEqual({ refuse: "VOUCHER_USED" });
    expect(store.claim(ID, ADDRESS_A)).toEqual({ refuse: "VOUCHER_USED" });
  });

  it("makes a code redeemable again once its failed top-up is released", async () => {
    const { store, path } = await storeWithVoucher();
    store.claim(ID, TO_CREDIT);
    await store.markCrediting(ID, TOPUP);
    await store.releaseCrediting(ID);
    expect(loadVoucherRecords(path).get(ID)?.state).toBe("issued");
    expect(store.claim(ID, ADDRESS_A)).toHaveProperty("claimed");
  });

  it("puts the claim back and pays nothing when saving the crediting record fails", async () => {
    let shouldFail = false;
    const write: VoucherFileWriter = () =>
      shouldFail ? Promise.reject(new Error("disk full")) : Promise.resolve();
    const store = createVoucherStore({ path: tempFile(), write });
    await store.add([{ id: ID, valueUsdCents: 10n, issuedAtMs: 1000 }]);
    store.claim(ID, TO_CREDIT);
    shouldFail = true;
    await expect(store.markCrediting(ID, TOPUP)).rejects.toMatchObject({
      code: "VOUCHER_FILE_UNWRITABLE",
    });
    expect(store.get(ID)?.state).toBe("claimed");
  });

  it("refuses to mark crediting a code claimed for an address", async () => {
    const { store } = await storeWithVoucher();
    store.claim(ID, ADDRESS_A);
    await expect(store.markCrediting(ID, TOPUP)).rejects.toMatchObject({
      code: "VOUCHER_STATE_INVALID",
    });
  });

  it("refuses a crediting record missing its payment hash with VOUCHER_FILE_CORRUPT", async () => {
    const { store, path } = await storeWithVoucher();
    store.claim(ID, TO_CREDIT);
    await store.markCrediting(ID, TOPUP);
    const text = readFileSync(path, "utf8");
    writeFileSync(path, text.replace(`"paymentHashHex":"${TOPUP.paymentHashHex}",`, ""));
    expect(storeError(() => loadVoucherRecords(path)).code).toBe("VOUCHER_FILE_CORRUPT");
    writeFileSync(path, text.replace(`"address":"${TO_CREDIT}"`, `"address":"${ADDRESS_A}"`));
    expect(storeError(() => loadVoucherRecords(path)).code).toBe("VOUCHER_FILE_CORRUPT");
  });
});
