#!/usr/bin/env node
// payasyouask: one paid question from a script or an AI agent, paid from its own Fiber node.
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { createFnnPayer } from "#src/fnn-payer.ts";
import { payPerAsk, type AskResult } from "#src/pay-per-ask.ts";

const SHANNONS_PER_CKB = 100_000_000;
const USAGE = `Usage: payasyouask [options] <prompt...>   (or the prompt on stdin)

  --model <name>             a model from GET /v1/quotes, default auto
  --max-ckb <n>              the most this question may cost, fee included, default 5
  --service <url>            the service, default $PAYASYOUASK_SERVICE_URL
  --rpc <url>                your fnn node's JSON-RPC, default $FIBER_RPC_URL or http://127.0.0.1:8227
  --max-fee-per-thousand <n> the routing fee your node may pay, default 150
  --wait-sec <n>             how long to wait for the payment, default 60
  --resume <token>           finish a question whose payment could not be confirmed
  --json                     print one JSON object instead of the answer

Exit codes: 0 answered, 2 refused and not paid, 3 paid or maybe paid but not answered yet.`;

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function fail(message: string): never {
  process.stderr.write(`${message}\n\n${USAGE}\n`);
  process.exit(2);
}

function report(result: AskResult, isJson: boolean): number {
  const json = (value: unknown): void => {
    process.stdout.write(
      `${JSON.stringify(value, (_key, field: unknown) => (typeof field === "bigint" ? field.toString() : field))}\n`,
    );
  };
  if ("ok" in result) {
    const { answer, receipt } = result.ok;
    if (isJson) json({ status: "answered", answer, receipt });
    else {
      process.stdout.write(`${answer}\n`);
      process.stderr.write(
        `paid ${String(receipt.priceShannons)} + fee ${String(receipt.feeShannons)} shannons, ` +
          `answered by ${receipt.model}, payment ${receipt.paymentHash}\n`,
      );
    }
    return 0;
  }
  if ("refused" in result) {
    if (isJson) json({ status: "refused", code: result.refused, message: result.message });
    else process.stderr.write(`${result.refused}: ${result.message}\n`);
    return 2;
  }
  const { token, paymentHash } = "unconfirmed" in result ? result.unconfirmed : result.unanswered;
  const status = "unconfirmed" in result ? "unconfirmed" : "unanswered";
  const message =
    status === "unconfirmed"
      ? "We can't confirm the payment yet. Do not pay again: run once more with --resume."
      : "Paid, but the service did not answer yet. Run once more with --resume; nothing more is charged.";
  if (isJson) json({ status, message, token, paymentHash });
  else process.stderr.write(`${message}\n--resume ${token}\npayment ${paymentHash}\n`);
  return 3;
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      model: { type: "string", default: "auto" },
      "max-ckb": { type: "string", default: "5" },
      service: { type: "string" },
      rpc: { type: "string" },
      "max-fee-per-thousand": { type: "string", default: "150" },
      "wait-sec": { type: "string", default: "60" },
      resume: { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const prompt = positionals.length > 0 ? positionals.join(" ") : (await readStdin()).trim();
  if (prompt === "") fail("No prompt.");
  const serviceUrl = values.service ?? process.env.PAYASYOUASK_SERVICE_URL;
  if (serviceUrl === undefined || serviceUrl === "") fail("No service: pass --service.");
  const maxCkb = Number(values["max-ckb"]);
  const feeRate = Number(values["max-fee-per-thousand"]);
  const waitSec = Number(values["wait-sec"]);
  if (!(maxCkb > 0 && maxCkb <= 10_000)) fail("--max-ckb must be above 0 and at most 10000.");
  if (!Number.isInteger(feeRate) || feeRate < 0 || feeRate > 1000)
    fail("--max-fee-per-thousand: 0 to 1000.");
  if (!Number.isInteger(waitSec) || waitSec < 1 || waitSec > 3600) fail("--wait-sec: 1 to 3600.");
  const rpcToken = process.env.FIBER_RPC_TOKEN;
  const payer = createFnnPayer({
    rpcUrl: values.rpc ?? process.env.FIBER_RPC_URL ?? "http://127.0.0.1:8227",
    ...(rpcToken === undefined || rpcToken === "" ? {} : { authToken: rpcToken }),
    maxFeeRatePerThousand: BigInt(feeRate),
    waitMs: waitSec * 1000,
    pollMs: 500,
  });
  const result = await payPerAsk(
    {
      serviceUrl,
      model: values.model,
      prompt,
      maxTotalShannons: BigInt(Math.floor(maxCkb * SHANNONS_PER_CKB)),
      idempotencyKey: randomUUID(),
      ...(values.resume === undefined ? {} : { resumeToken: values.resume }),
    },
    payer,
    (url, init) => fetch(url, init),
  );
  return report(result, values.json);
}

process.exitCode = await main();
