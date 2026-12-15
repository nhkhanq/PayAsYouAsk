import type { Server } from "node:http";
import type { Logger } from "#src/logging/logger.ts";
import type { ImageJobs } from "#src/media/image-jobs.ts";
import type { UsageWriter } from "#src/usage/usage-writer.ts";

// For requests already running at a stop.
const SHUTDOWN_GRACE_MS = 5000;
// A stuck disk must not keep the process from exiting.
const SHUTDOWN_FLUSH_MS = 5000;
const SHUTDOWN_IMAGES_MS = 10_000;

type StopOptions = {
  readonly server: Server;
  readonly images: Pick<ImageJobs, "drain" | "stop">;
  readonly usageWriter: UsageWriter;
  readonly tokenWriter: UsageWriter;
  readonly creditWriter: UsageWriter;
  readonly logger: Logger;
};

export function createGracefulStop(options: StopOptions): () => void {
  const { server, images, usageWriter, tokenWriter, creditWriter, logger } = options;
  return () => {
    const closed = new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
      server.closeIdleConnections();
    });
    const within = (ms: number): Promise<void> =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms).unref();
      });
    const saved = (writer: UsageWriter): Promise<boolean> =>
      Promise.race([writer.flush(), within(SHUTDOWN_FLUSH_MS).then(() => false)]);
    void Promise.race([closed, within(SHUTDOWN_GRACE_MS)])
      // A settle under way is waited for, so no payer is charged for an image the stop would lose.
      .then(() => Promise.race([images.drain(), within(SHUTDOWN_IMAGES_MS)]))
      .then(async () => {
        images.stop();
        const [isCountsSaved, isTokensSaved, isCreditSaved] = await Promise.all([
          saved(usageWriter),
          saved(tokenWriter),
          saved(creditWriter),
        ]);
        if (!isCountsSaved) {
          logger.error("usage counts not saved at stop; the last changes are lost");
          process.exitCode = 1;
        }
        if (!isCreditSaved) {
          logger.error("credit not saved at stop; the last uses may not be deducted");
          process.exitCode = 1;
        }
        if (!isTokensSaved) {
          logger.error("used tokens not saved at stop; the last served tokens may be served again");
          process.exitCode = 1;
        }
      })
      .finally(() => process.exit());
  };
}
