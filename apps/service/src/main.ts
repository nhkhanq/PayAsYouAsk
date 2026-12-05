import { loadServiceConfig, ServiceConfigError, type ServiceConfig } from "#src/config.ts";
import { createLogger } from "#src/logger.ts";
import { createNodeInfoProbe } from "#src/node-probe.ts";
import { createServiceServer } from "#src/server.ts";

const NODE_PROBE_TIMEOUT_MS = 2000;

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
  const server = createServiceServer({ logger, probeNode });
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
