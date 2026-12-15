// One real clip per chosen video model, with what the provider billed against the cost the price is
// set from. Prints formats, sizes, times and costs only: never the key, prompt or clip.
// VIDEO_SMOKE_MODELS picks the models (comma-separated); by default only the cheapest one.
import process from "node:process";
import { createOpenRouterVideoGenerator } from "#src/media/openrouter-video-generator.ts";
import type { VideoRoute } from "#src/media/openrouter-video-generator.ts";
import { VIDEO_MODELS } from "#src/media/video-models.ts";

const PROMPT = "A paper boat drifting on a calm lake at sunrise, slow camera pan";
const DEFAULT_MODELS = "grok-video-lite";
const TIMEOUT_MS = 600_000;
const USD_MICROS_PER_USD = 1_000_000;

function check(isPassed: boolean, label: string): void {
  console.log(`${isPassed ? "PASS" : "FAIL"} ${label}`);
  if (!isPassed) process.exitCode = 1;
}

function failureOf(error: unknown): string {
  const code = error instanceof Error && "code" in error ? String(error.code) : "UNKNOWN";
  const status =
    error instanceof Error && "httpStatus" in error ? String(error.httpStatus) : "none";
  return `${code} HTTP ${status}`;
}

async function main(): Promise<void> {
  const key = process.env.PROVIDER_OPENROUTER_API_KEY;
  if (key === undefined || key === "") {
    console.log("FAIL no provider key set: set PROVIDER_OPENROUTER_API_KEY");
    process.exitCode = 1;
    return;
  }
  const wanted = new Set((process.env.VIDEO_SMOKE_MODELS ?? DEFAULT_MODELS).split(","));
  const chosen = VIDEO_MODELS.filter((model) => wanted.has(model.name));
  if (chosen.length === 0) {
    console.log("FAIL VIDEO_SMOKE_MODELS names no known video model");
    process.exitCode = 1;
    return;
  }
  const routes = new Map<string, VideoRoute>(
    chosen.map((model) => [model.name, { model, providerApiKey: key }]),
  );
  const costs = new Map<string, number>();
  const generate = createOpenRouterVideoGenerator({
    models: routes,
    fetch,
    onCost: (model, costUsd) => costs.set(model, costUsd),
  });
  for (const model of chosen) {
    const startedAt = Date.now();
    try {
      const result = await generate(
        { model: model.name, prompt: PROMPT },
        AbortSignal.timeout(TIMEOUT_MS),
      );
      const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
      if (!("ok" in result)) {
        check(false, `${model.name}: refused ${result.refuse}`);
        continue;
      }
      check(
        result.ok.mimeType === "video/mp4" && result.ok.bytes.length > 0,
        `${model.name}: ${result.ok.mimeType} ${String(result.ok.bytes.length)} B, ${seconds}s`,
      );
      const billed = costs.get(model.name);
      const expected = Number(model.costUsdMicros) / USD_MICROS_PER_USD;
      check(
        billed !== undefined && billed <= expected,
        `${model.name}: billed $${String(billed ?? "unknown")}, priced from $${String(expected)}`,
      );
    } catch (error) {
      check(false, `${model.name}: ${failureOf(error)}`);
    }
  }
}

main().catch((error: unknown) => {
  console.log(`FAIL smoke stopped: ${failureOf(error)}`);
  process.exitCode = 1;
});
