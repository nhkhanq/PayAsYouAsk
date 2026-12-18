import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";
import react from "@vitejs/plugin-react";
import { loadEnv, type Connect, type Plugin, type ProxyOptions } from "vite";
import { defineConfig } from "vitest/config";
import {
  APP_PREVIEW_HEADERS,
  APP_PREVIEW_PATH,
  CKB_RPC_PROXY_PATH,
  CROSS_ORIGIN_ISOLATION_HEADERS,
} from "./cross-origin-isolation.ts";
import { SERVICE_PROXY_PATH } from "./src/shared/api/service-config.ts";

function proxyTo(path: string, target: string | undefined): Record<string, ProxyOptions> {
  if (!target) return {};
  return {
    [path]: {
      target,
      changeOrigin: true,
      rewrite: (requested) => requested.slice(path.length) || "/",
    },
  };
}

// Serves the built-app preview page itself, with its own headers in place of the isolation ones.
function appPreviewHeaders(): Plugin {
  const serveFrom =
    (dir: () => string): Connect.NextHandleFunction =>
    (request, response, next) => {
      if (request.url?.split("?")[0] !== APP_PREVIEW_PATH) {
        next();
        return;
      }
      readFile(resolve(dir(), APP_PREVIEW_PATH.slice(1)))
        .then((page) => {
          response.removeHeader("Document-Isolation-Policy");
          response.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            ...APP_PREVIEW_HEADERS,
          });
          response.end(page);
        })
        .catch(next);
    };
  let publicDir = "";
  let outDir = "";
  return {
    name: "app-preview-headers",
    configResolved(config) {
      publicDir = config.publicDir;
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use(serveFrom(() => publicDir));
    },
    configurePreviewServer(server) {
      server.middlewares.use(serveFrom(() => outDir));
    },
  };
}

const COMPRESS_MIN_BYTES = 256 * 1024;

// The node's file is over 16 MB: compressed here once, the web server sends a third of it.
function compressLargeFiles(): Plugin {
  return {
    name: "compress-large-files",
    apply: "build",
    async writeBundle({ dir }, bundle) {
      for (const output of Object.values(bundle)) {
        if (dir === undefined || output.type !== "chunk") continue;
        if (output.code.length < COMPRESS_MIN_BYTES) continue;
        const file = resolve(dir, output.fileName);
        const compressed = await promisify(brotliCompress)(await readFile(file), {
          params: {
            [constants.BROTLI_PARAM_QUALITY]: 9,
            [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS,
          },
        });
        await writeFile(`${file}.br`, compressed);
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, "");
  const proxy: Record<string, ProxyOptions> = {
    ...proxyTo(CKB_RPC_PROXY_PATH, env.CKB_RPC_URL),
    ...proxyTo(SERVICE_PROXY_PATH, env.SERVICE_URL),
  };

  return {
    plugins: [react(), appPreviewHeaders(), compressLargeFiles()],
    server: { headers: CROSS_ORIGIN_ISOLATION_HEADERS, proxy },
    preview: { headers: CROSS_ORIGIN_ISOLATION_HEADERS, proxy },
    build: {
      target: "es2023",
      rolldownOptions: { output: { chunkFileNames: "assets/[name].[hash].js" } },
    },
    test: { environment: "node" },
  };
});
