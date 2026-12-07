/** Fields of the "service started" line: prices are placeholders, the rate may be real. */
export function startupLogFields(input: {
  readonly host: string;
  readonly port: number;
  readonly isRateSimulated: boolean;
}): Record<string, string | number | boolean> {
  return {
    host: input.host,
    port: input.port,
    simulated: true,
    simulatedRate: input.isRateSimulated,
  };
}
