import react from "@vitejs/plugin-react";
import { loadEnv, type ProxyOptions } from "vite";
import { defineConfig } from "vitest/config";
import { CKB_RPC_PROXY_PATH, CROSS_ORIGIN_ISOLATION_HEADERS } from "./cross-origin-isolation.ts";

export default defineConfig(({ mode }) => {
  const { CKB_RPC_URL: ckbRpcUrl } = loadEnv(mode, import.meta.dirname, "");
  const proxy: Record<string, ProxyOptions> = ckbRpcUrl
    ? {
        [CKB_RPC_PROXY_PATH]: {
          target: ckbRpcUrl,
          changeOrigin: true,
          rewrite: (path) => path.slice(CKB_RPC_PROXY_PATH.length) || "/",
        },
      }
    : {};

  return {
    plugins: [react()],
    server: { headers: CROSS_ORIGIN_ISOLATION_HEADERS, proxy },
    preview: { headers: CROSS_ORIGIN_ISOLATION_HEADERS, proxy },
    build: { target: "es2023" },
    test: { environment: "node" },
  };
});
