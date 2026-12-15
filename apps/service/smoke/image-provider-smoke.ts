// One real image per provider image model, with what the provider billed against the cost the
// price is set from. Prints formats, sizes and costs only: never the key, prompt or image.
import process from "node:process";
import { IMAGE_MODELS, offeredImageModels } from "#src/media/image-models.ts";
import { createOpenRouterImageGenerator } from "#src/media/openrouter-image-generator.ts";

const PROMPT = "A watercolor painting of a lighthouse on a cliff at sunrise";
const TIMEOUT_MS = 180_000;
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
  const keys: Record<string, string> = key === undefined || key === "" ? {} : { openrouter: key };
  const offered = offeredImageModels(IMAGE_MODELS, keys, 0).flatMap((model) =>
    model.connection === undefined ? [] : [model.connection],
  );
  if (offered.length === 0) {
    console.log("FAIL no provider key set: set PROVIDER_OPENROUTER_API_KEY");
    process.exitCode = 1;
    return;
  }
  const costs = new Map<string, number>();
  const generate = createOpenRouterImageGenerator({
    models: offered,
    fetch,
    onCost: (model, costUsd) => costs.set(model, costUsd),
  });
  for (const { model } of offered) {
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
      const size = String(result.ok.bytes.length);
      check(
        result.ok.bytes.length > 0,
        `${model.name}: ${result.ok.mimeType} ${size} B, ${seconds}s`,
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
