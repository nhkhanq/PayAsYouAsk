/** Fields of the "service started" line: which models and rate are simulated, never a key. */
export function startupLogFields(input: {
  readonly host: string;
  readonly port: number;
  readonly isRateSimulated: boolean;
  readonly chatModels: readonly { readonly name: string; readonly simulated: boolean }[];
  readonly imageModels: readonly { readonly name: string; readonly simulated: boolean }[];
  readonly moderation?: object;
}): Record<string, string | number | boolean | readonly string[]> {
  return {
    host: input.host,
    port: input.port,
    simulated: [...input.chatModels, ...input.imageModels].some((model) => model.simulated),
    simulatedRate: input.isRateSimulated,
    chatModels: input.chatModels.map((model) => model.name),
    simulatedChatModels: input.chatModels.filter((model) => model.simulated).map((m) => m.name),
    imageModels: input.imageModels.map((model) => model.name),
    moderation: input.moderation !== undefined,
  };
}
