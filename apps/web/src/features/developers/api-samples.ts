import type { Language } from "#src/features/developers/highlight.ts";

export const serviceBaseUrl = (origin: string): string => `${origin}/service`;

export type SampleId = "typescript" | "curl";
export const SAMPLE_IDS: readonly SampleId[] = ["typescript", "curl"];

export const SAMPLE_LABELS: Readonly<Record<SampleId, string>> = {
  typescript: "TypeScript",
  curl: "curl",
};

export const SAMPLE_LANGUAGES: Readonly<Record<SampleId, Language>> = {
  typescript: "typescript",
  curl: "shell",
};

export type StepId = "ask" | "pay" | "confirm" | "read";
export const STEP_IDS: readonly StepId[] = ["ask", "pay", "confirm", "read"];

/** What each step calls: the service, or the user's own node. */
export const STEP_CALLS: Readonly<Record<StepId, string>> = {
  ask: "POST /v1/chat",
  pay: "send_payment",
  confirm: "get_payment",
  read: "POST /v1/chat",
};

export type StepSample = {
  readonly code: string;
  readonly result?: { readonly code: string; readonly language: Language };
};

const PROMPT = "Explain Fiber Network in two sentences";
const FNN = "http://127.0.0.1:8227";

const CHALLENGE = {
  language: "http",
  code: `HTTP/1.1 402 Payment Required
www-authenticate: F402 token="<token>", invoice="<invoice>"`,
} as const;

const STREAM = {
  language: "json",
  code: `{"delta":"Fiber Network is a payment channel network on CKB..."}
{"done":true,"model":"claude-haiku-5.5"}`,
} as const;

const typescriptSteps = (base: string): Readonly<Record<StepId, StepSample>> => ({
  ask: {
    code: `const SERVICE = "${base}";
const headers = {
  "content-type": "application/json",
  "idempotency-key": crypto.randomUUID(),
};
const body = JSON.stringify({
  model: "auto",
  prompt: "${PROMPT}",
});

const challenge = await fetch(\`\${SERVICE}/v1/chat\`, {
  method: "POST",
  headers,
  body,
});
const auth = challenge.headers.get("www-authenticate") ?? "";
const token = /token="([0-9a-f]+)"/.exec(auth)?.[1];
const invoice = /invoice="([^"]+)"/.exec(auth)?.[1];`,
    result: CHALLENGE,
  },
  pay: {
    code: `const FNN = "${FNN}";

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

const sent = await rpc("send_payment", { invoice, max_fee_rate: "0x96" });`,
  },
  confirm: {
    code: `let payment = sent;
for (let i = 0; i < 60 && payment.status !== "Success"; i += 1) {
  if (payment.status === "Failed") throw new Error(payment.failed_error);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  payment = await rpc("get_payment", { payment_hash: sent.payment_hash });
}
if (payment.status !== "Success") {
  throw new Error(\`Not confirmed yet: keep \${token}\`);
}
const preimage = String(payment.payment_preimage).replace(/^0x/, "");`,
  },
  read: {
    code: `const answer = await fetch(\`\${SERVICE}/v1/chat\`, {
  method: "POST",
  headers: { ...headers, authorization: \`F402 \${token}:\${preimage}\` },
  body,
});

for (const line of (await answer.text()).split("\\n")) {
  if (line.trim() !== "") console.log(JSON.parse(line));
}`,
    result: STREAM,
  },
});

const curlSteps = (base: string): Readonly<Record<StepId, StepSample>> => ({
  ask: {
    code: `curl -i -X POST ${base}/v1/chat \\
  -H 'content-type: application/json' \\
  -H 'idempotency-key: my-request-1' \\
  -d '{"model":"auto","prompt":"${PROMPT}"}'`,
    result: CHALLENGE,
  },
  pay: {
    code: `curl -s -X POST ${FNN} \\
  -H 'content-type: application/json' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"send_payment",
       "params":[{"invoice":"<invoice>","max_fee_rate":"0x96"}]}'`,
  },
  confirm: {
    code: `curl -s -X POST ${FNN} \\
  -H 'content-type: application/json' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"get_payment",
       "params":[{"payment_hash":"<payment_hash>"}]}'`,
    result: {
      language: "json",
      code: `{"jsonrpc":"2.0","id":1,
 "result":{"status":"Success","payment_preimage":"0x<preimage>"}}`,
    },
  },
  read: {
    code: `curl -N -X POST ${base}/v1/chat \\
  -H 'content-type: application/json' \\
  -H 'idempotency-key: my-request-1' \\
  -H 'authorization: F402 <token>:<preimage>' \\
  -d '{"model":"auto","prompt":"${PROMPT}"}'`,
    result: STREAM,
  },
});

export function stepSamples(id: SampleId, base: string): Readonly<Record<StepId, StepSample>> {
  return id === "typescript" ? typescriptSteps(base) : curlSteps(base);
}

export const fullExample = (base: string): string => `const SERVICE = "${base}";
const FNN = "${FNN}";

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
  const headers = {
    "content-type": "application/json",
    "idempotency-key": crypto.randomUUID(),
  };
  const body = JSON.stringify({ model, prompt });

  const challenge = await fetch(\`\${SERVICE}/v1/chat\`, {
    method: "POST",
    headers,
    body,
  });
  if (challenge.status !== 402) {
    throw new Error(\`Expected 402, got \${challenge.status}\`);
  }
  const auth = challenge.headers.get("www-authenticate") ?? "";
  const token = /token="([0-9a-f]+)"/.exec(auth)?.[1];
  const invoice = /invoice="([^"]+)"/.exec(auth)?.[1];
  if (!token || !invoice) throw new Error("No F402 challenge");

  const sent = await rpc("send_payment", { invoice, max_fee_rate: "0x96" });
  let payment = sent;
  for (let i = 0; i < 60 && payment.status !== "Success"; i += 1) {
    if (payment.status === "Failed") {
      throw new Error(payment.failed_error ?? "Payment failed");
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
    payment = await rpc("get_payment", { payment_hash: sent.payment_hash });
  }
  if (payment.status !== "Success") {
    throw new Error(\`Not confirmed yet: keep \${token}\`);
  }
  const preimage = String(payment.payment_preimage).replace(/^0x/, "");

  const answer = await fetch(\`\${SERVICE}/v1/chat\`, {
    method: "POST",
    headers: { ...headers, authorization: \`F402 \${token}:\${preimage}\` },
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

console.log(await ask("Write a three-line summary of HTTP 402 Payment Required"));`;

export const cliExample = (base: string): string => `export PAYASYOUASK_SERVICE_URL=${base}
export FIBER_RPC_URL=${FNN}

pnpm --filter @payasyouask/agent-cli ask --max-ckb 5 \\
  "Explain HTTP 402 Payment Required in two sentences"

echo "Write a haiku about channels" \\
  | pnpm --filter @payasyouask/agent-cli ask --json`;

export type Endpoint = {
  readonly method: "GET" | "POST";
  readonly path: string;
};

export const ENDPOINTS: readonly Endpoint[] = [
  { method: "GET", path: "/v1/quotes" },
  { method: "POST", path: "/v1/chat" },
  { method: "POST", path: "/v1/images" },
];
