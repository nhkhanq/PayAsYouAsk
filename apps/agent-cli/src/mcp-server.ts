// An MCP server over stdio (JSON-RPC 2.0, one message per line) that offers the service's paid tools
// to an AI agent. Each call is paid from the caller's own Fiber node, within a per-call maximum and a
// budget for the whole session. A call whose payment cannot be confirmed is remembered: calling the
// same tool with the same arguments again checks that payment and never pays a second time.
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { isRecord, type FetchLike, type Payer, type UseResult } from "#src/pay-per-use.ts";
import { listTools, payPerTool } from "#src/pay-per-tool.ts";

// MCP revisions this server answers in; a client asking for another gets the newest.
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const SHANNONS_PER_CKB = 100_000_000n;
const BUDGET_TOOL = "session-budget";

export type McpOptions = {
  readonly serviceUrl: string;
  readonly fetch: FetchLike;
  readonly payer: Payer;
  readonly maxCallShannons: bigint;
  readonly budgetShannons: bigint;
  readonly newKey: () => string;
  /** Diagnostics only, to stderr: stdout carries the protocol. */
  readonly log: (line: string) => void;
};

type JsonRpcId = string | number;
type JsonRpcResponse =
  | { readonly jsonrpc: "2.0"; readonly id: JsonRpcId | null; readonly result: unknown }
  | {
      readonly jsonrpc: "2.0";
      readonly id: JsonRpcId | null;
      readonly error: { readonly code: number; readonly message: string };
    };

type ToolResult = {
  readonly content: readonly { readonly type: "text"; readonly text: string }[];
  readonly isError: boolean;
};

type Pending = {
  readonly token: string;
  readonly idempotencyKey: string;
  /** Counted against the budget while the payment is in doubt. */
  readonly reservedShannons: bigint;
};

export function formatCkb(shannons: bigint): string {
  const whole = shannons / SHANNONS_PER_CKB;
  const fraction = (shannons % SHANNONS_PER_CKB).toString().padStart(8, "0").replace(/0+$/, "");
  return fraction === "" ? whole.toString() : `${whole.toString()}.${fraction}`;
}

const text = (body: string, isError = false): ToolResult => ({
  content: [{ type: "text", text: body }],
  isError,
});

const isJsonRpcId = (value: unknown): value is JsonRpcId =>
  typeof value === "string" || (typeof value === "number" && Number.isInteger(value));

// The same tool and arguments make the same key, so a repeated call resumes an unsure payment.
const callKeyOf = (tool: string, args: unknown): string => `${tool} ${JSON.stringify(args ?? {})}`;

export function createMcpHandler(
  options: McpOptions,
): (message: unknown) => Promise<JsonRpcResponse | undefined> {
  let spentShannons = 0n;
  const pending = new Map<string, Pending>();
  // Calls are paid one at a time, so two at once cannot both fit in what is left of the budget.
  let queue: Promise<unknown> = Promise.resolve();

  const remaining = (): bigint =>
    options.budgetShannons > spentShannons ? options.budgetShannons - spentShannons : 0n;

  const budgetText = (): string =>
    `Spent this session: ${formatCkb(spentShannons)} CKB of ${formatCkb(options.budgetShannons)} ` +
    `CKB (at most ${formatCkb(options.maxCallShannons)} CKB a call).`;

  const listed = async (): Promise<unknown> => {
    const result = await listTools(options.serviceUrl, options.fetch);
    if ("refused" in result) throw new Error(`${result.refused}: ${result.message}`);
    return {
      tools: [
        ...result.ok.map((tool) => ({
          name: tool.name,
          description:
            `${tool.description} Costs about ${formatCkb(tool.totalShannons)} CKB a call with ` +
            "the routing fee, paid from your own Fiber node (testnet).",
          inputSchema: tool.inputSchema,
        })),
        {
          name: BUDGET_TOOL,
          description: "What this session has spent on paid tools and what is left. Free.",
          inputSchema: { type: "object", properties: {}, additionalProperties: false },
        },
      ],
    };
  };

  const reportOf = (
    tool: string,
    callKey: string,
    result: UseResult<{ readonly output: unknown }>,
    allowance: bigint,
    isResume: boolean,
  ): ToolResult => {
    if ("ok" in result) {
      pending.delete(callKey);
      const { priceShannons, feeShannons, paymentHash } = result.ok.receipt;
      // A resumed call was counted when its payment was first in doubt.
      if (!isResume) spentShannons += priceShannons + feeShannons;
      const receipt = isResume
        ? `Paid earlier (payment ${paymentHash}).`
        : `Paid ${formatCkb(priceShannons)} CKB + ${formatCkb(feeShannons)} CKB routing fee ` +
          `(payment ${paymentHash}).`;
      return {
        content: [
          { type: "text", text: JSON.stringify(result.ok.served.output, null, 2) },
          { type: "text", text: `${receipt} ${budgetText()}` },
        ],
        isError: false,
      };
    }
    if ("refused" in result) {
      // A payment in doubt that turned out failed was never spent.
      spentShannons -= pending.get(callKey)?.reservedShannons ?? 0n;
      pending.delete(callKey);
      return text(`${result.refused}: ${result.message}`, true);
    }
    const unsure = "unconfirmed" in result ? result.unconfirmed : result.unanswered;
    if (!pending.has(callKey)) {
      pending.set(callKey, {
        token: unsure.token,
        idempotencyKey: options.newKey(),
        reservedShannons: allowance,
      });
      // It may have been paid: counted at the most it could cost, so the budget is never passed.
      spentShannons += allowance;
    }
    options.log(`${tool}: payment ${unsure.paymentHash} not finished`);
    return text(
      "unconfirmed" in result
        ? "We can't confirm the payment yet. Call this tool again with the same arguments: it " +
            "checks that payment and does not pay again."
        : "Paid, but the service did not answer yet. Call this tool again with the same " +
            "arguments; nothing more is charged.",
      true,
    );
  };

  const call = async (tool: string, args: unknown): Promise<ToolResult> => {
    if (tool === BUDGET_TOOL) return text(budgetText());
    const callKey = callKeyOf(tool, args);
    const resumed = pending.get(callKey);
    const left = remaining();
    const allowance = left < options.maxCallShannons ? left : options.maxCallShannons;
    if (resumed === undefined && allowance === 0n) {
      return text(`BUDGET_USED: ${budgetText()} Not paid.`, true);
    }
    let result: UseResult<{ readonly output: unknown }>;
    try {
      result = await payPerTool(
        {
          serviceUrl: options.serviceUrl,
          tool,
          input: args,
          maxTotalShannons: allowance,
          idempotencyKey: resumed?.idempotencyKey ?? options.newKey(),
          resumeToken: resumed?.token,
        },
        options.payer,
        options.fetch,
      );
    } catch (error) {
      // Before a payment this is a failed request; after one, the token is still kept for a retry.
      options.log(`${tool}: ${error instanceof Error ? error.message : "request failed"}`);
      return text(
        "The service could not be reached. If a payment was sent, calling again with the same " +
          "arguments resumes it.",
        true,
      );
    }
    return reportOf(tool, callKey, result, allowance, resumed !== undefined);
  };

  const serialized = (tool: string, args: unknown): Promise<ToolResult> => {
    const next = queue.then(() => call(tool, args));
    queue = next.catch(() => undefined);
    return next;
  };

  return async (message) => {
    if (!isRecord(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
      return undefined;
    }
    // A notification has no id and gets no answer.
    if (!("id" in message)) return undefined;
    const id = isJsonRpcId(message.id) ? message.id : null;
    const params = isRecord(message.params) ? message.params : {};
    const ok = (result: unknown): JsonRpcResponse => ({ jsonrpc: "2.0", id, result });
    const fail = (code: number, reason: string): JsonRpcResponse => ({
      jsonrpc: "2.0",
      id,
      error: { code, message: reason },
    });
    switch (message.method) {
      case "initialize": {
        const asked = params.protocolVersion;
        const version =
          typeof asked === "string" && PROTOCOL_VERSIONS.includes(asked)
            ? asked
            : PROTOCOL_VERSIONS[0];
        return ok({
          protocolVersion: version,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "payasyouask-tools", version: "0.1.0" },
          instructions:
            "Paid tools: each call is paid from the user's own Fiber node (testnet), within " +
            `${formatCkb(options.maxCallShannons)} CKB a call and ` +
            `${formatCkb(options.budgetShannons)} CKB a session. Call ${BUDGET_TOOL} to see what is left.`,
        });
      }
      case "ping":
        return ok({});
      case "tools/list":
        try {
          return ok(await listed());
        } catch (error) {
          return fail(-32603, error instanceof Error ? error.message : "tools could not be listed");
        }
      case "tools/call": {
        const { name } = params;
        if (typeof name !== "string") return fail(-32602, "tools/call needs a tool name");
        return ok(await serialized(name, params.arguments));
      }
      default:
        return fail(-32601, `Method not found: ${message.method}`);
    }
  };
}

/** Reads one JSON-RPC message a line and writes each answer as one line. */
export function serveStdio(
  handle: (message: unknown) => Promise<JsonRpcResponse | undefined>,
  input: Readable,
  output: Writable,
): Promise<void> {
  const lines = createInterface({ input, crlfDelay: Infinity });
  const writes: Promise<void>[] = [];
  const write = (response: JsonRpcResponse): void => {
    output.write(`${JSON.stringify(response)}\n`);
  };
  lines.on("line", (line) => {
    if (line.trim() === "") return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      // Answered as the protocol says: a parse error with no id.
      write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    writes.push(
      handle(message).then((response) => {
        if (response !== undefined) write(response);
      }),
    );
  });
  return new Promise((resolve) => {
    lines.on("close", () => {
      void Promise.allSettled(writes).then(() => {
        resolve();
      });
    });
  });
}
