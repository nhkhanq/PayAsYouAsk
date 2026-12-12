/** Fields of the "service started" line: prices are placeholders, the rate may be real. */
export function startupLogFields(input: {
  readonly host: string;
  readonly port: number;
  readonly isRateSimulated: boolean;
  readonly chatModels: readonly { readonly name: string; readonly simulated: boolean }[];
  readonly moderation?: object;
}): Record<string, string | number | boolean | readonly string[]> {
  return {
    host: input.host,
    port: input.port,
    simulated: true,
    simulatedRate: input.isRateSimulated,
    chatModels: input.chatModels.map((model) => model.name),
    simulatedChatModels: input.chatModels.filter((model) => model.simulated).map((m) => m.name),
    moderation: input.moderation !== undefined,
  };
}
