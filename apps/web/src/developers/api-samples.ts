// Code shown on the API page, kept out of the screen so it reads as code, not as UI copy. Every
// sample pays from the caller's own Fiber node: the service never holds anyone's money.

export const serviceBaseUrl = (origin: string): string => `${origin}/service`;

export type SampleId = "curl" | "typescript" | "cli";
export const SAMPLE_IDS: readonly SampleId[] = ["typescript", "curl", "cli"];

const curl = (
  base: string,
): string => `# 1. Ask. The service answers 402 with the price and an L402 challenge.
curl -i -X POST ${base}/v1/chat \\
  -H 'content-type: application/json' \\
  -H 'idempotency-key: my-request-1' \\
  -d '{"model":"auto","prompt":"Explain Fiber Network in two sentences"}'
# www-authenticate: L402 token="<TOKEN>", invoice="<INVOICE>"

# 2. Pay the invoice from your own Fiber node (fnn JSON-RPC).
#    max_fee_rate 0x96 = 150 per thousand: the reseller's fee is its commission.
curl -s -X POST http://127.0.0.1:8227 -H 'content-type: application/json' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"send_payment",
       "params":[{"invoice":"<INVOICE>","max_fee_rate":"0x96"}]}'

# 3. Poll until "status": "Success", then read "payment_preimage".
curl -s -X POST http://127.0.0.1:8227 -H 'content-type: application/json' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"get_payment","params":[{"payment_hash":"<HASH>"}]}'

# 4. Ask again with the proof of payment. The answer streams as JSON lines.
curl -N -X POST ${base}/v1/chat \\
  -H 'content-type: application/json' \\
  -H 'idempotency-key: my-request-1' \\
  -H 'authorization: L402 <TOKEN>:<PREIMAGE without 0x>' \\
  -d '{"model":"auto","prompt":"Explain Fiber Network in two sentences"}'
# {"delta":"Fiber Network is ..."}
# {"done":true,"model":"claude-haiku-5.5"}`;

const typescript = (
  base: string,
): string => `// Node 22+ or any runtime with fetch. FNN is your own Fiber node's JSON-RPC.
const SERVICE = "${base}";
const FNN = "http://127.0.0.1:8227";

async function rpc(method: string, params: unknown) {
  const response = await fetch(FNN, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [params] }),
  });
  const { result, error } = await response.json();
  if (error) throw new Error(error.message);
  return result;
}

export async function ask(prompt: string, model = "auto"): Promise<string> {
  const headers = { "content-type": "application/json", "idempotency-key": crypto.randomUUID() };
  const body = JSON.stringify({ model, prompt });

  // 1. The price and the L402 challenge.
  const challenge = await fetch(\`\${SERVICE}/v1/chat\`, { method: "POST", headers, body });
  if (challenge.status !== 402) throw new Error(\`Expected 402, got \${challenge.status}\`);
  const auth = challenge.headers.get("www-authenticate") ?? "";
  const token = /token="([0-9a-f]+)"/.exec(auth)?.[1];
  const invoice = /invoice="([^"]+)"/.exec(auth)?.[1];
  if (!token || !invoice) throw new Error("No L402 challenge");

  // 2. Pay from your own node; a reseller's fee is its commission, so allow 150 per thousand.
  const sent = await rpc("send_payment", { invoice, max_fee_rate: "0x96" });

  // 3. Fiber pushes no events: poll. A timeout is "not confirmed yet", never "failed":
  //    keep the token and check the same payment again, never pay a second time.
  let payment = sent;
  for (let i = 0; i < 60 && payment.status !== "Success"; i += 1) {
    if (payment.status === "Failed") throw new Error(payment.failed_error ?? "Payment failed");
    await new Promise((resolve) => setTimeout(resolve, 1000));
    payment = await rpc("get_payment", { payment_hash: sent.payment_hash });
  }
  if (payment.status !== "Success") throw new Error(\`Not confirmed yet; token \${token}\`);
  const preimage = String(payment.payment_preimage).replace(/^0x/, "");

  // 4. The same request with the proof of payment; the answer streams as JSON lines.
  const answer = await fetch(\`\${SERVICE}/v1/chat\`, {
    method: "POST",
    headers: { ...headers, authorization: \`L402 \${token}:\${preimage}\` },
    body,
  });
  let text = "";
  for (const line of (await answer.text()).split("\\n")) {
    if (line.trim() === "") continue;
    const event = JSON.parse(line);
    if (typeof event.delta === "string") text += event.delta;
  }
  return text;
}

// An agent tool: let your agent call ask() whenever it needs a model; each call is paid once.
console.log(await ask("Write a three-line summary of the L402 protocol"));`;

const cli = (
  base: string,
): string => `# The agent CLI in this project's repository does the whole flow, with a price
# ceiling and resume. Run it from the repository root.
export PAYASYOUASK_SERVICE_URL=${base}
export FIBER_RPC_URL=http://127.0.0.1:8227        # your own fnn node

pnpm --filter @payasyouask/agent-cli ask --max-ckb 5 "Summarise L402 in two sentences"
echo "Write a haiku about channels" | pnpm --filter @payasyouask/agent-cli ask --json

# --json prints {"status":"answered","answer":...,"receipt":{...}}.
# Exit 2 = refused, nothing paid. Exit 3 = not confirmed yet: run again with
# --resume <token>; it checks that payment and never pays twice.`;

export function sampleOf(id: SampleId, base: string): string {
  switch (id) {
    case "curl":
      return curl(base);
    case "typescript":
      return typescript(base);
    case "cli":
      return cli(base);
  }
}

export const SAMPLE_LABELS: Readonly<Record<SampleId, string>> = {
  typescript: "TypeScript",
  curl: "curl",
  cli: "CLI",
};

export type Endpoint = {
  readonly method: "GET" | "POST";
  readonly path: string;
};

export const ENDPOINTS: readonly Endpoint[] = [
  { method: "GET", path: "/v1/quotes" },
  { method: "POST", path: "/v1/chat" },
  { method: "POST", path: "/v1/images" },
];
