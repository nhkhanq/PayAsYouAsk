import react from "@vitejs/plugin-react";
import { loadEnv, type ProxyOptions } from "vite";
import { defineConfig } from "vitest/config";
import { CKB_RPC_PROXY_PATH, CROSS_ORIGIN_ISOLATION_HEADERS } from "./cross-origin-isolation.ts";
import { SERVICE_PROXY_PATH } from "./src/chat/service-config.ts";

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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, "");
  const proxy: Record<string, ProxyOptions> = {
    ...proxyTo(CKB_RPC_PROXY_PATH, env.CKB_RPC_URL),
    ...proxyTo(SERVICE_PROXY_PATH, env.SERVICE_URL),
  };

  return {
    plugins: [react()],
    server: { headers: CROSS_ORIGIN_ISOLATION_HEADERS, proxy },
    preview: { headers: CROSS_ORIGIN_ISOLATION_HEADERS, proxy },
    build: { target: "es2023" },
    test: { environment: "node" },
  };
});
