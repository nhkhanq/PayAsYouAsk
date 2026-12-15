export type NodeReachability = "reachable" | "unreachable" | "unknown";
export type NodeProbe = () => Promise<NodeReachability>;

export type NodeInfoProbeOptions = {
  readonly url: string;
  readonly authToken?: string;
  readonly timeoutMs: number;
  readonly fetch?: typeof fetch;
};

function isJsonRpcReply(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    "jsonrpc" in body &&
    body.jsonrpc === "2.0" &&
    ("result" in body || "error" in body)
  );
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === "TimeoutError";
}

export function createNodeInfoProbe(options: NodeInfoProbeOptions): NodeProbe {
  const fetchImpl = options.fetch ?? fetch;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.authToken !== undefined) headers.authorization = `Bearer ${options.authToken}`;
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "node_info", params: [] });

  return async () => {
    try {
      const response = await fetchImpl(options.url, {
        method: "POST",
        headers,
        body,
        redirect: "error",
        signal: AbortSignal.timeout(options.timeoutMs),
      });
      if (!response.ok) return "unreachable";
      // Any JSON-RPC reply, even an error, shows the node answers: this does not depend on the
      // params shape fnn accepts for node_info.
      return isJsonRpcReply(await response.json()) ? "reachable" : "unreachable";
    } catch (error) {
      // A probe reports what it saw instead of throwing; a timeout is "we can't confirm yet".
      return isTimeout(error) ? "unknown" : "unreachable";
    }
  };
}
