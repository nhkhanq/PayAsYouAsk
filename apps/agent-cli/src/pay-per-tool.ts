// Paid tools over L402: list what the service sells, and call one, paid per call from the caller's
// own Fiber node. The flow is the same as a question's; only what is bought differs.
import {
  amountOf,
  isRecord,
  payPerUse,
  readJson,
  type FetchLike,
  type Payer,
  type UseResult,
} from "#src/pay-per-use.ts";

export type ToolListing = {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly priceShannons: bigint;
  /** Price plus the service's estimate of the routing fee. */
  readonly totalShannons: bigint;
  readonly priceUsdMicros: bigint;
};

export type ToolCallInput = {
  readonly serviceUrl: string;
  readonly tool: string;
  readonly input: unknown;
  readonly maxTotalShannons: bigint;
  readonly idempotencyKey: string;
  readonly resumeToken?: string | undefined;
};

const TOOL_NAME_PATTERN = /^[a-z0-9-]{1,64}$/;

const baseOf = (serviceUrl: string): string => serviceUrl.replace(/\/+$/, "");

function listingOf(value: unknown): ToolListing | undefined {
  if (!isRecord(value)) return undefined;
  const { name, description, inputSchema } = value;
  const priceShannons = amountOf(value.priceShannons);
  const totalShannons = amountOf(value.totalShannons);
  const priceUsdMicros = amountOf(value.priceUsdMicros);
  if (
    typeof name !== "string" ||
    !TOOL_NAME_PATTERN.test(name) ||
    typeof description !== "string" ||
    !isRecord(inputSchema) ||
    priceShannons === undefined ||
    totalShannons === undefined ||
    priceUsdMicros === undefined
  ) {
    return undefined;
  }
  return { name, description, inputSchema, priceShannons, totalShannons, priceUsdMicros };
}

export async function listTools(
  serviceUrl: string,
  fetch: FetchLike,
): Promise<
  { readonly ok: readonly ToolListing[] } | { readonly refused: string; readonly message: string }
> {
  const response = await fetch(`${baseOf(serviceUrl)}/v1/tools`, { method: "GET" });
  const json = await readJson(response);
  if (response.status !== 200 || !Array.isArray(json.tools)) {
    const code = typeof json.error === "string" ? json.error : `HTTP_${String(response.status)}`;
    return { refused: code, message: "The service's tools could not be listed." };
  }
  return { ok: json.tools.flatMap((tool) => listingOf(tool) ?? []) };
}

async function readOutput(response: Response): Promise<{ readonly output: unknown } | undefined> {
  const json = await readJson(response);
  return "output" in json ? { output: json.output } : undefined;
}

export async function payPerTool(
  call: ToolCallInput,
  payer: Payer,
  fetch: FetchLike,
): Promise<UseResult<{ readonly output: unknown }>> {
  if (!TOOL_NAME_PATTERN.test(call.tool)) {
    return { refused: "TOOL_UNKNOWN", message: "That is not a tool name. Not paid." };
  }
  return payPerUse(
    {
      url: `${baseOf(call.serviceUrl)}/v1/tools/${call.tool}`,
      body: JSON.stringify(call.input ?? {}),
      headers: { "content-type": "application/json", "idempotency-key": call.idempotencyKey },
      maxTotalShannons: call.maxTotalShannons,
      resumeToken: call.resumeToken,
    },
    payer,
    fetch,
    readOutput,
  );
}
