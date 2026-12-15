import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCreditLedger, type CreditState } from "#src/credit/credit-ledger.ts";
import { CreditStoreError, loadCreditState, saveCreditState } from "#src/credit/credit-store.ts";

const ACCOUNT = "a".repeat(64);
const NOW = 1_000_000;
const HASH = `0x${"1".repeat(64)}`;

const tempFile = (): string => join(mkdtempSync(join(tmpdir(), "credit-")), "data", "credit.json");

function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof CreditStoreError) return error.code;
    throw error;
  }
  throw new Error("expected a CreditStoreError");
}

function sampleState(): CreditState {
  const ledger = createCreditLedger({});
  ledger.reserveTopUp(
    { redemptionId: "1".repeat(64), accountId: ACCOUNT, valueUsdCents: 500n, capUsdCents: 1000n },
    NOW + 60_000,
    NOW,
  );
  ledger.attachInvoice("1".repeat(64), {
    paymentHashHex: HASH,
    invoiceAddress: "fibt1example",
    amountShannons: 50_000_000_000n,
  });
  ledger.creditTopUp(HASH, NOW);
  ledger.reserveUse(ACCOUNT, "use-1", 40_000n);
  ledger.commitUse("use-1", "test-image-model", NOW + 1);
  return ledger.exportState();
}

describe("credit store", () => {
  it("loads the same state it saved, amounts written as strings", async () => {
    const file = tempFile();
    const state = sampleState();
    await saveCreditState(file, state);
    expect(readFileSync(file, "utf8")).toContain('"balanceUsdMicros":"4960000"');
    expect(loadCreditState(file)).toEqual(state);
    expect(readdirSync(join(file, ".."))).toEqual(["credit.json"]);
  });

  it("reads a file written in whole cents as millionths of a dollar", () => {
    const file = tempFile();
    mkdirSync(join(file, ".."), { recursive: true });
    const history = [
      { kind: "topup", amountUsdCents: "500", atMs: NOW, balanceAfterUsdCents: "500" },
      { kind: "use", amountUsdCents: "4", model: "m", atMs: NOW, balanceAfterUsdCents: "496" },
    ];
    writeFileSync(
      file,
      JSON.stringify({ accounts: { [ACCOUNT]: { balanceUsdCents: "496", history } }, topUps: [] }),
    );
    const account = loadCreditState(file).accounts[ACCOUNT];
    expect(account?.balanceUsdMicros).toBe(4_960_000n);
    expect(account?.history.map((entry) => entry.amountUsdMicros)).toEqual([5_000_000n, 40_000n]);
    expect(account?.history.map((entry) => entry.balanceAfterUsdMicros)).toEqual([
      5_000_000n,
      4_960_000n,
    ]);
  });

  it("starts empty when the file is missing", () => {
    expect(loadCreditState(tempFile())).toEqual({ accounts: {}, topUps: [] });
  });

  it("refuses to start on bad JSON, a wrong shape, or a number or negative amount", async () => {
    const file = tempFile();
    await saveCreditState(file, sampleState());
    const saved = readFileSync(file, "utf8");
    for (const content of [
      "{not json",
      '{"accounts":[],"topUps":[]}',
      saved.replace('"balanceUsdMicros":"4960000"', '"balanceUsdMicros":4960000'),
      saved.replace('"balanceUsdMicros":"4960000"', '"balanceUsdMicros":"-4960000"'),
      saved.replace(`"paymentHashHex":"${HASH}",`, ""),
      saved.replace('"status":"credited"', '"status":"maybe"'),
      saved.replace(ACCOUNT, "not-an-account"),
    ]) {
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, content);
      expect(codeOf(() => loadCreditState(file))).toBe("CREDIT_FILE_CORRUPT");
      expect(readFileSync(file, "utf8")).toBe(content);
    }
  });

  it("reports an unwritable location as CREDIT_FILE_UNWRITABLE", async () => {
    const file = tempFile();
    mkdirSync(file, { recursive: true });
    await expect(saveCreditState(file, { accounts: {}, topUps: [] })).rejects.toMatchObject({
      code: "CREDIT_FILE_UNWRITABLE",
    });
  });
});
