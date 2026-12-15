#!/usr/bin/env node
// payasyouask-mcp: the service's paid tools for an AI agent, as an MCP server over stdio, paid from
// the caller's own Fiber node.
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { createFnnPayer } from "#src/fnn-payer.ts";
import { createMcpHandler, serveStdio } from "#src/mcp-server.ts";

const SHANNONS_PER_CKB = 100_000_000;
const USAGE = `Usage: payasyouask-mcp [options]   (speaks MCP on stdin and stdout)

  --service <url>            the service, default $PAYASYOUASK_SERVICE_URL
  --rpc <url>                your fnn node's JSON-RPC, default $FIBER_RPC_URL or http://127.0.0.1:8227
  --max-ckb-per-call <n>     the most one call may cost, fee included, default 5
  --budget-ckb <n>           the most this session may spend in all, default 50
  --max-fee-per-thousand <n> the routing fee your node may pay, default 150
  --wait-sec <n>             how long to wait for a payment, default 60`;

function fail(message: string): never {
  process.stderr.write(`${message}\n\n${USAGE}\n`);
  process.exit(2);
}

const shannonsOf = (ckb: number): bigint => BigInt(Math.floor(ckb * SHANNONS_PER_CKB));

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      service: { type: "string" },
      rpc: { type: "string" },
      "max-ckb-per-call": { type: "string", default: "5" },
      "budget-ckb": { type: "string", default: "50" },
      "max-fee-per-thousand": { type: "string", default: "150" },
      "wait-sec": { type: "string", default: "60" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    process.stderr.write(`${USAGE}\n`);
    return;
  }
  const serviceUrl = values.service ?? process.env.PAYASYOUASK_SERVICE_URL;
  if (serviceUrl === undefined || serviceUrl === "") fail("No service: pass --service.");
  const perCall = Number(values["max-ckb-per-call"]);
  const budget = Number(values["budget-ckb"]);
  const feeRate = Number(values["max-fee-per-thousand"]);
  const waitSec = Number(values["wait-sec"]);
  if (!(perCall > 0 && perCall <= 10_000))
    fail("--max-ckb-per-call must be above 0, at most 10000.");
  if (!(budget > 0 && budget <= 100_000)) fail("--budget-ckb must be above 0, at most 100000.");
  if (!Number.isInteger(feeRate) || feeRate < 0 || feeRate > 1000) {
    fail("--max-fee-per-thousand: 0 to 1000.");
  }
  if (!Number.isInteger(waitSec) || waitSec < 1 || waitSec > 3600) fail("--wait-sec: 1 to 3600.");
  const rpcToken = process.env.FIBER_RPC_TOKEN;
  const payer = createFnnPayer({
    rpcUrl: values.rpc ?? process.env.FIBER_RPC_URL ?? "http://127.0.0.1:8227",
    ...(rpcToken === undefined || rpcToken === "" ? {} : { authToken: rpcToken }),
    maxFeeRatePerThousand: BigInt(feeRate),
    waitMs: waitSec * 1000,
    pollMs: 500,
  });
  const handle = createMcpHandler({
    serviceUrl,
    fetch: (url, init) => fetch(url, init),
    payer,
    maxCallShannons: shannonsOf(perCall),
    budgetShannons: shannonsOf(budget),
    newKey: randomUUID,
    log: (line) => {
      process.stderr.write(`${line}\n`);
    },
  });
  await serveStdio(handle, process.stdin, process.stdout);
}

await main();
