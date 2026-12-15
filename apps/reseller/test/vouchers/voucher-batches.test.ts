import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  cookieValue,
  createLoginThrottle,
  createOperatorSessions,
} from "#src/dashboard/operator-sessions.ts";
import { openBatchStore, openCodes, sealCodes } from "#src/vouchers/voucher-batches.ts";

const TOKEN = "an-operator-token-of-at-least-32-characters";
const CODES = [
  "PAYA-AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GG00",
  "PAYA-1111-2222-3333-4444-5555-6666-7700",
];

describe("sealed voucher sheets", () => {
  it("opens with the token it was sealed with, and with no other", () => {
    const sealed = sealCodes(CODES, TOKEN);
    expect(sealed.data).not.toContain("PAYA");
    expect(openCodes(sealed, TOKEN)).toEqual(CODES);
    expect(openCodes(sealed, `${TOKEN}-changed`)).toBeUndefined();
    expect(openCodes({ ...sealed, data: sealed.tag }, TOKEN)).toBeUndefined();
  });

  it("keeps batches in a file, newest first, and never the codes in the clear", () => {
    const path = join(mkdtempSync(join(tmpdir(), "batches-")), "batches.json");
    const store = openBatchStore(path);
    store.add({
      id: "a",
      createdAtMs: 1,
      valueUsdCents: 200n,
      voucherIds: ["v1"],
      sealed: sealCodes(CODES, TOKEN),
    });
    store.add({
      id: "b",
      createdAtMs: 2,
      valueUsdCents: 50n,
      voucherIds: ["v2"],
      sealed: sealCodes(CODES, TOKEN),
    });
    expect(readFileSync(path, "utf8")).not.toContain("PAYA");
    const reopened = openBatchStore(path);
    expect(reopened.list().map((batch) => batch.id)).toEqual(["b", "a"]);
    expect(reopened.get("a")?.valueUsdCents).toBe(200n);
  });
});

describe("operator sessions", () => {
  it("lets a session in until it expires or ends", () => {
    let now = 0;
    const sessions = createOperatorSessions({ now: () => now, randomId: () => "s1", ttlMs: 100 });
    const id = sessions.create();
    expect(sessions.isValid(id)).toBe(true);
    expect(sessions.isValid("other")).toBe(false);
    now = 100;
    expect(sessions.isValid(id)).toBe(false);
    const again = sessions.create();
    sessions.end(again);
    expect(sessions.isValid(again)).toBe(false);
  });

  it("makes a client wait after too many wrong passwords", () => {
    let now = 0;
    const throttle = createLoginThrottle({ now: () => now, max: 2, windowMs: 1000 });
    throttle.failed("ip");
    expect(throttle.isAllowed("ip")).toBe(true);
    throttle.failed("ip");
    expect(throttle.isAllowed("ip")).toBe(false);
    expect(throttle.isAllowed("other")).toBe(true);
    now = 1001;
    expect(throttle.isAllowed("ip")).toBe(true);
  });

  it("reads one cookie out of a header", () => {
    expect(cookieValue("a=1; paya_operator=xyz; b=2", "paya_operator")).toBe("xyz");
    expect(cookieValue(undefined, "paya_operator")).toBeUndefined();
  });
});
