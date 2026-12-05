import { randomBytes } from "node:crypto";
import { createFiberRpcClient } from "@payasyouask/fiber";
import { loadServiceConfig, ServiceConfigError, type ServiceConfig } from "#src/config.ts";
import { createFiberInvoiceNode } from "#src/invoice-node.ts";
import { createL402Gate } from "#src/l402-gate.ts";
import { createLogger } from "#src/logger.ts";
import { createNodeInfoProbe } from "#src/node-probe.ts";
import { PLACEHOLDER_QUOTE_TABLE } from "#src/quote.ts";
import { createServiceServer, type ServeUse } from "#src/server.ts";
import { createMemoryUsedTokenStore } from "#src/used-tokens.ts";

const NODE_PROBE_TIMEOUT_MS = 2000;

// Simulated: no model is called until the providers are connected.
const simulatedUse: ServeUse = (grant) =>
  Promise.resolve({ model: grant.model, reply: "Simulated reply.", simulated: true });

function readConfig(): ServiceConfig | undefined {
  try {
    return loadServiceConfig(process.env);
  } catch (error) {
    if (!(error instanceof ServiceConfigError)) throw error;
    process.stderr.write(`Configuration error: ${error.message}\n`);
    process.exitCode = 1;
    return undefined;
  }
}

function main(): void {
  const config = readConfig();
  if (config === undefined) return;
  const logger = createLogger({
    secrets: config.secretValues,
    write: (line) => process.stdout.write(`${line}\n`),
  });
  // TODO(#14): probe through the Fiber RPC client's nodeInfo once it is merged.
  const probeNode = createNodeInfoProbe({
    url: config.fiberRpcUrl,
    timeoutMs: NODE_PROBE_TIMEOUT_MS,
    ...(config.fiberRpcToken === undefined ? {} : { authToken: config.fiberRpcToken }),
  });
  const client = createFiberRpcClient({
    url: config.fiberRpcUrl,
    ...(config.fiberRpcToken === undefined ? {} : { authToken: config.fiberRpcToken }),
  });
  const gate = createL402Gate({
    l402RootKey: config.l402RootKey,
    node: createFiberInvoiceNode({ client, currency: config.fiberCurrency }),
    usedTokens: createMemoryUsedTokenStore(),
    quotes: PLACEHOLDER_QUOTE_TABLE,
    now: () => Date.now(),
    randomBytes: (size) => new Uint8Array(randomBytes(size)),
  });
  const server = createServiceServer({ logger, probeNode, gate, serveUse: simulatedUse });
  server.once("error", (error: NodeJS.ErrnoException) => {
    const where = `${config.host}:${String(config.port)}`;
    process.stderr.write(
      `Cannot listen on SERVICE_HOST:SERVICE_PORT ${where}: ${error.code ?? error.message}\n`,
    );
    process.exitCode = 1;
  });
  server.listen(config.port, config.host, () => {
    logger.info("service started", { host: config.host, port: config.port });
  });
}

main();
