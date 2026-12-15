// What the model catalog would offer now, read from OpenRouter's public lists: no key is sent and
// nothing is billed. Prints each model with its provider id and price at the default markup.
import process from "node:process";
import { priceFromCost, formatUsdMicrosAsCents } from "@payasyouask/core";
import { CHAT_MODELS, chatCostAtCapUsdMicros, OPENROUTER_BASE_URL } from "#src/chat/chat-models.ts";
import { IMAGE_MODELS, type ImageModel } from "#src/media/image-models.ts";
import {
  chatCatalog,
  DEFAULT_BLOCKED,
  imageCandidates,
  imageModelFromEndpoints,
  parseModelList,
} from "#src/catalog/model-catalog.ts";

const MARKUP_PERCENT = 20;

async function getJson(path: string): Promise<unknown> {
  const response = await fetch(`${OPENROUTER_BASE_URL}${path}`, {
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`HTTP ${String(response.status)} for ${path}`);
  return response.json();
}

const cents = (costUsdMicros: bigint): string =>
  formatUsdMicrosAsCents(priceFromCost({ costUsdMicros, markupPercent: MARKUP_PERCENT }));

async function main(): Promise<void> {
  const rules = { nowMs: Date.now(), blocked: new Set(DEFAULT_BLOCKED) };
  const chat = chatCatalog(parseModelList(await getJson("/models")), CHAT_MODELS, rules);
  console.log(`chat models: ${String(chat.length)}`);
  for (const model of chat) {
    console.log(
      `  ${model.name.padEnd(28)} ${model.providerModelId.padEnd(40)} ${cents(chatCostAtCapUsdMicros(model))}¢`,
    );
  }
  const listed = parseModelList(await getJson("/models?output_modalities=image"));
  const curatedById = new Map(IMAGE_MODELS.map((model) => [model.providerModelId, model]));
  const taken = new Set(chat.map((model) => model.name));
  const images: ImageModel[] = [];
  for (const id of imageCandidates(listed, IMAGE_MODELS, rules)) {
    const model = imageModelFromEndpoints(
      id,
      await getJson(`/images/models/${id}/endpoints`),
      curatedById.get(id),
      taken,
    );
    if (model === undefined) {
      console.log(`  skipped ${id}: no fixed price per image`);
      continue;
    }
    images.push(model);
    taken.add(model.name);
  }
  console.log(`image models: ${String(images.length)}`);
  for (const model of images) {
    console.log(
      `  ${model.name.padEnd(28)} ${model.providerModelId.padEnd(40)} ${cents(model.costUsdMicros)}¢`,
    );
  }
}

main().catch((error: unknown) => {
  console.log(`FAIL ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
