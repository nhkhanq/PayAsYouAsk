import { describe, expect, it } from "vitest";
import { createLogger } from "#src/logging/logger.ts";

const TEST_SECRETS = ["test-secret-alpha", 'test-secret-with-"quote"', "test-secret-beta"];
const FIXED_TIME = new Date("2026-12-05T00:00:00.000Z");

function capture(secrets: readonly string[] = TEST_SECRETS) {
  const lines: string[] = [];
  const logger = createLogger({
    secrets,
    write: (line) => lines.push(line),
    now: () => FIXED_TIME,
  });
  return { lines, logger };
}

class CodedTestError extends Error {
  readonly code = "TEST_CODE";
}

describe("createLogger", () => {
  it("writes one JSON object per line with time, level, msg and the fields", () => {
    const { lines, logger } = capture();
    logger.warn("node slow", { durationMs: 1200 });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toEqual({
      time: "2026-12-05T00:00:00.000Z",
      level: "warn",
      msg: "node slow",
      durationMs: 1200,
    });
  });

  it("keeps time, level and msg when a field has the same name", () => {
    const { lines, logger } = capture();
    logger.info("started", { level: "error", msg: "other" });
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ level: "info", msg: "started" });
  });

  it("logs an error as its name, code and message only", () => {
    const { lines, logger } = capture();
    logger.error("failed", { error: new CodedTestError("boom", { cause: "inner" }) });
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({
      error: { name: "Error", code: "TEST_CODE", message: "boom" },
    });
    expect(lines[0]).not.toContain("inner");
  });

  it("never writes a secret value in any line", () => {
    const { lines, logger } = capture();
    for (const secret of TEST_SECRETS) {
      logger.info(secret);
      logger.info(`prefix ${secret} suffix`);
      logger.warn("field", { value: secret });
      logger.warn("nested", { outer: { inner: [secret] } });
      logger.error("error", { error: new Error(`failed with ${secret}`) });
      logger.child({ requestId: secret }).info("child");
    }
    expect(lines).toHaveLength(TEST_SECRETS.length * 6);
    for (const line of lines) {
      expect(() => JSON.parse(line) as unknown).not.toThrow();
      for (const secret of TEST_SECRETS) {
        expect(line).not.toContain(secret);
        expect(line).not.toContain(JSON.stringify(secret).slice(1, -1));
      }
      expect(line).toContain("[redacted]");
    }
  });

  it("redacts a secret that contains another secret", () => {
    const { lines, logger } = capture(["test-short", "test-short-and-longer"]);
    logger.info("test-short-and-longer");
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ msg: "[redacted]" });
  });

  it("adds the child fields to each line", () => {
    const { lines, logger } = capture();
    const child = logger.child({ requestId: "req-1" });
    child.info("one");
    child.child({ path: "/health" }).warn("two", { status: 503 });
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      expect.objectContaining({ requestId: "req-1", msg: "one" }),
      expect.objectContaining({ requestId: "req-1", path: "/health", status: 503, msg: "two" }),
    ]);
  });

  it("writes a bigint field as a decimal string", () => {
    const { lines, logger } = capture();
    logger.info("priced", { priceShannons: 12345678901234567890n });
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ priceShannons: "12345678901234567890" });
  });
});
