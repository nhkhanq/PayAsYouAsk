import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { loadServiceConfig, type ServiceConfig, ServiceConfigError } from "#src/config.ts";
import type { CreditState } from "#src/credit/credit-ledger.ts";
import { CreditStoreError, loadCreditState } from "#src/credit/credit-store.ts";
import type { SyncOptions } from "#src/http/routes/sync-route.ts";
import type { Logger } from "#src/logging/logger.ts";
import {
  loadServedTokens,
  type ServedToken,
  UsedTokensFileError,
} from "#src/payments/used-tokens.ts";
import {
  createShareFiles,
  createShareStore,
  DEFAULT_SHARE_LIMITS,
  MEMORY_SHARE_FILES,
  type ShareFiles,
  type ShareStore,
} from "#src/storage/share-store.ts";
import { createSyncFiles, createSyncStore, DEFAULT_SYNC_LIMITS } from "#src/storage/sync-store.ts";
import type { UsageState } from "#src/usage/usage-ledger.ts";
import { loadUsageState, UsageStoreError } from "#src/usage/usage-store.ts";

export function readConfig(): ServiceConfig | undefined {
  try {
    return loadServiceConfig(process.env);
  } catch (error) {
    if (!(error instanceof ServiceConfigError)) throw error;
    process.stderr.write(`Configuration error: ${error.message}\n`);
    process.exitCode = 1;
    return undefined;
  }
}

// A bad usage file stops the start: carrying on empty would silently lift every cap.
export function readUsageState(config: ServiceConfig): UsageState | undefined {
  try {
    return loadUsageState(config.usageFile);
  } catch (error) {
    if (!(error instanceof UsageStoreError)) throw error;
    process.stderr.write(
      `Usage file error (${error.code}): ${error.message}. ` +
        `Check or move USAGE_FILE ${config.usageFile}\n`,
    );
    process.exitCode = 1;
    return undefined;
  }
}

// A bad used tokens file stops the start: carrying on empty would serve served tokens again.
export function readServedTokens(config: ServiceConfig): readonly ServedToken[] | undefined {
  try {
    return loadServedTokens(config.usedTokensFile, Date.now());
  } catch (error) {
    if (!(error instanceof UsedTokensFileError)) throw error;
    process.stderr.write(
      `Used tokens file error (${error.code}): ${error.message}. ` +
        `Check or move USED_TOKENS_FILE ${config.usedTokensFile}\n`,
    );
    process.exitCode = 1;
    return undefined;
  }
}

// A bad credit file stops the start: carrying on empty would lose credit people paid for.
export function readCreditState(config: ServiceConfig): CreditState | undefined {
  try {
    return loadCreditState(config.creditFile);
  } catch (error) {
    if (!(error instanceof CreditStoreError)) throw error;
    process.stderr.write(
      `Credit file error (${error.code}): ${error.message}. ` +
        `Check or move CREDIT_FILE ${config.creditFile}\n`,
    );
    process.exitCode = 1;
    return undefined;
  }
}

// Without a usable folder, sync is not offered: snapshots kept only in memory would vanish on a
// restart while the devices believed them saved.
export function syncFor(config: ServiceConfig, logger: Logger): SyncOptions | undefined {
  try {
    mkdirSync(config.syncDir, { recursive: true, mode: 0o700 });
    return {
      store: createSyncStore({ files: createSyncFiles(config.syncDir) }),
      maxBytes: DEFAULT_SYNC_LIMITS.maxBytes,
    };
  } catch (error) {
    logger.error("sync folder unusable; sync not offered", { error });
    return undefined;
  }
}

// A folder that cannot be used only costs shared apps their life past a restart.
export function shareStoreFor(config: ServiceConfig, logger: Logger): ShareStore {
  let files: ShareFiles = MEMORY_SHARE_FILES;
  try {
    mkdirSync(config.shareDir, { recursive: true });
    const onDisk = createShareFiles(config.shareDir);
    files = {
      load: () => onDisk.load(),
      save: (share) => {
        try {
          onDisk.save(share);
        } catch (error) {
          logger.error("shared app not written; kept in memory only", { error });
        }
      },
      remove: (id) => {
        try {
          onDisk.remove(id);
        } catch (error) {
          logger.error("expired shared app not removed", { error });
        }
      },
    };
  } catch (error) {
    logger.error("SHARE_DIR cannot be used; shared apps are kept in memory only", { error });
  }
  return createShareStore({
    limits: DEFAULT_SHARE_LIMITS,
    now: () => Date.now(),
    randomId: () => randomBytes(16).toString("base64url").slice(0, 22),
    files,
  });
}
