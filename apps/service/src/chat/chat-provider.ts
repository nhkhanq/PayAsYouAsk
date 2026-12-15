export type ChatFinishReason = "stop" | "length";
export type ChatChunk = { readonly delta: string } | { readonly finishReason: ChatFinishReason };
export type ChatProviderRequest = {
  readonly providerModelId: string;
  readonly prompt: string;
  readonly maxOutputTokens: number;
};
export type ChatProvider = (
  request: ChatProviderRequest,
  signal: AbortSignal,
) => AsyncIterable<ChatChunk>;

export type ChatProviderErrorCode =
  "PROVIDER_UNAVAILABLE" | "PROVIDER_REJECTED" | "PROVIDER_STREAM_INVALID";

/** Its message is fixed text: never the provider's body, the prompt or the key. */
export class ChatProviderError extends Error {
  override readonly name = "ChatProviderError";
  readonly code: ChatProviderErrorCode;
  readonly httpStatus: number | undefined;

  constructor(code: ChatProviderErrorCode, options: { httpStatus?: number; cause?: unknown } = {}) {
    super(
      options.httpStatus === undefined
        ? `provider error ${code}`
        : `provider error ${code} (HTTP ${String(options.httpStatus)})`,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.code = code;
    this.httpStatus = options.httpStatus;
  }
}

const SIMULATED_WORDS = ["Simulated", " reply", " from", " the", " test", " model."];

// Simulated: a fixed answer, so the service can be tried end to end without a provider key.
export function createSimulatedChatProvider(): ChatProvider {
  return async function* simulated(_request, signal) {
    signal.throwIfAborted();
    for (const delta of SIMULATED_WORDS) {
      yield { delta };
      await Promise.resolve();
      signal.throwIfAborted();
    }
    yield { finishReason: "stop" };
  };
}

const SIMULATED_APP = [
  "--- FILE: index.html ---",
  "<!doctype html>",
  '<html lang="en">',
  "<head>",
  '<meta charset="utf-8" />',
  '<meta name="viewport" content="width=device-width, initial-scale=1" />',
  "<title>Simulated app</title>",
  "<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0}button{font-size:1.25rem;padding:.75rem 1.5rem}</style>",
  "</head>",
  "<body>",
  "<main>",
  "<h1>Simulated app from the test model</h1>",
  '<button id="count" type="button">Clicked 0 times</button>',
  "</main>",
  "<script>",
  "let clicks = 0;",
  'const button = document.getElementById("count");',
  'button.addEventListener("click", () => { clicks += 1; button.textContent = `Clicked ${clicks} times`; });',
  "</script>",
  "</body>",
  "</html>",
  "--- END FILE ---",
  "",
].join("\n");

export function createSimulatedAppProvider(): ChatProvider {
  return async function* simulatedApp(_request, signal) {
    signal.throwIfAborted();
    for (const line of SIMULATED_APP.split(/(?<=\n)/)) {
      yield { delta: line };
      await Promise.resolve();
      signal.throwIfAborted();
    }
    yield { finishReason: "stop" };
  };
}
