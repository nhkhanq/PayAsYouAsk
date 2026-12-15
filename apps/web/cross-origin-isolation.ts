export const CROSS_ORIGIN_ISOLATION_HEADERS = {
  "Document-Isolation-Policy": "isolate-and-require-corp",
} as const;

export const CKB_RPC_PROXY_PATH = "/ckb";

/** The page a built app runs in, inside a sandboxed frame of the builder. */
export const APP_PREVIEW_PATH = "/preview.html";

// A built app is someone's own code: it gets no origin (sandbox without allow-same-origin), no
// isolation, so it can load packages from a CDN, and only this site may frame it.
export const APP_PREVIEW_HEADERS = {
  "Content-Security-Policy":
    "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads; frame-ancestors 'self'",
  "Cache-Control": "no-cache",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
} as const;
