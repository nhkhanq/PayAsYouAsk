// One real answer per provider model through the service's chat route (a free try), and one cut
// at a small cap. Prints statuses, finish reasons and sizes only: never the key, prompt or answer.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import process from "node:process";
import { createChatGateway, type AnswerSink } from "#src/chat/chat-gateway.ts";
import { CHAT_MODELS, chatQuoteTable, offeredChatModels } from "#src/chat/chat-models.ts";
import { createF402Gate } from "#src/payments/f402-gate.ts";
import { createLogger } from "#src/logging/logger.ts";
import { createOpenAiCompatibleChatProvider } from "#src/chat/openai-compatible-chat-provider.ts";
import { createQuoteBook } from "#src/pricing/quote-book.ts";
import { createServiceServer } from "#src/http/server.ts";
import { serveFromGateway } from "#src/http/routes/chat-routes.ts";
import { createUsageLedger } from "#src/usage/usage-ledger.ts";
import { createMemoryUsedTokenStore } from "#src/payments/used-tokens.ts";

const TIMEOUTS = { firstDeltaTimeoutMs: 30_000, idleTimeoutMs: 30_000, answerTimeoutMs: 120_000 };
const SMALL_CAP_TOKENS = 16;
const SHORT_PROMPT = "Answer in one short sentence: what is a payment channel?";
const LONG_PROMPT = "Write a detailed essay of at least 600 words about the history of money.";
const DEVICE_ID = randomBytes(24).toString("base64url");

function check(isPassed: boolean, label: string): void {
  console.log(`${isPassed ? "PASS" : "FAIL"} ${label}`);
  if (!isPassed) process.exitCode = 1;
}

function providerApiKeys(): Record<string, string> {
  const keys: Record<string, string> = {};
  for (const { providerName } of CHAT_MODELS) {
    const value = process.env[`PROVIDER_${providerName.toUpperCase()}_API_KEY`];
    if (value !== undefined && value !== "") keys[providerName] = value;
  }
  return keys;
}

async function main(): Promise<void> {
  const keys = providerApiKeys();
  const offered = offeredChatModels(CHAT_MODELS, keys, 0).filter((model) => !model.simulated);
  if (offered.length === 0) {
    console.log("FAIL no provider key set: set PROVIDER_OPENROUTER_API_KEY");
    process.exitCode = 1;
    return;
  }
  const secrets = Object.values(keys);
  const logLines: string[] = [];
  const logger = createLogger({ secrets, write: (line) => logLines.push(line) });
  for (const { name, connection } of offered) {
    if (connection === undefined) continue;
    const provider = createOpenAiCompatibleChatProvider({
      baseUrl: connection.model.baseUrl,
      providerApiKey: connection.providerApiKey,
      fetch,
      maxTokensField: connection.model.maxTokensField,
      extraBody: connection.model.extraBody,
      timeouts: TIMEOUTS,
    });
    const gateway = createChatGateway({
      routes: new Map([
        [name, { provider, providerModelId: connection.model.providerModelId, simulated: false }],
      ]),
    });
    const prices = chatQuoteTable(offered);
    const ledger = createUsageLedger({
      limits: {
        freeTriesPerDevicePerDay: 5,
        freeTryDailyCap: 5,
        freeTryModel: name,
        modelDailyCaps: new Map(),
        defaultModelDailyCap: 5,
        globalDailyCap: 5,
        maxDevicesPerDay: 5,
        unpaidChallengesPerClient: 1,
      },
    });
    const server = createServiceServer({
      logger,
      probeNode: () => Promise.resolve("reachable"),
      gate: createF402Gate({
        f402RootKey: new Uint8Array(randomBytes(32)),
        node: {
          createInvoice: () => Promise.reject(new Error("this run issues no invoice")),
          readInvoiceStatus: () => Promise.reject(new Error("this run reads no invoice")),
        },
        usedTokens: createMemoryUsedTokenStore(),
        quotes: createQuoteBook({
          prices,
          rate: () => undefined,
          feeRatePpm: 0n,
          now: () => Date.now(),
          maxRateAgeMs: 1,
          validitySec: 60,
          isSimulated: true,
        }),
        now: () => Date.now(),
        randomBytes: (size) => new Uint8Array(randomBytes(size)),
      }),
      serveUse: serveFromGateway(gateway),
      freeTries: {
        ledger,
        deviceKey: new Uint8Array(randomBytes(32)),
        serve: (request, sink, signal) =>
          gateway.answer(
            { ...request, outputCapTokens: connection.model.outputCapTokens },
            sink,
            signal,
          ),
      },
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    try {
      const response = await fetch(`${base}/v1/chat`, {
        method: "POST",
        headers: { "free-try-device": DEVICE_ID },
        body: JSON.stringify({ model: name, prompt: SHORT_PROMPT }),
      });
      const text = await response.text();
      const lines = text
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      const deltas = lines.filter((line) => typeof line.delta === "string").length;
      const last = lines.at(-1);
      const headers = JSON.stringify([...response.headers]);
      check(
        response.status === 200 &&
          response.headers.get("content-type")?.startsWith("application/x-ndjson") === true,
        `${name}: stream status=${String(response.status)} deltas=${String(deltas)}`,
      );
      check(
        last?.done === true,
        `${name}: finishReason=${String(last?.finishReason ?? last?.error)}`,
      );
      check(
        secrets.every((secret) => !text.includes(secret) && !headers.includes(secret)),
        `${name}: no provider key in the response`,
      );
    } finally {
      server.close();
    }

    let chars = 0;
    const sink: AnswerSink = {
      begin: () => undefined,
      write: (delta) => {
        chars += delta.length;
      },
    };
    const cut = await gateway.answer(
      { model: name, prompt: LONG_PROMPT, outputCapTokens: SMALL_CAP_TOKENS },
      sink,
      AbortSignal.timeout(TIMEOUTS.answerTimeoutMs),
    );
    // A model whose reasoning is mandatory may spend a cap this small before writing any text: the
    // cut is what is checked, the text count is shown.
    check(
      cut.finishReason === "length",
      `${name}: cap ${String(SMALL_CAP_TOKENS)} -> ${cut.finishReason} chars=${String(chars)}`,
    );
  }
  const log = logLines.join("\n");
  check(
    secrets.every((secret) => !log.includes(secret)) &&
      !log.includes(SHORT_PROMPT) &&
      !log.includes(LONG_PROMPT),
    `no key or prompt in ${String(logLines.length)} log lines`,
  );
}

main().catch((error: unknown) => {
  const code = error instanceof Error && "code" in error ? String(error.code) : "UNKNOWN";
  console.log(`FAIL smoke stopped: ${code}`);
  process.exitCode = 1;
});
