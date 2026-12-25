// US dollars per 1M tokens, standard (paid) tier, from https://ai.google.dev/gemini-api/docs/pricing
// as listed on 24 Dec 2026. Output includes thinking tokens. We run on the free tier, so this is
// what the same run would cost on a paid key. A model missing here reports cost as null, never a guess.
export const PRICES: Record<string, { inputPerM: number; outputPerM: number }> = {
  "google:gemini-3.5-flash-lite": { inputPerM: 0.3, outputPerM: 2.5 },
  "google:gemini-3.1-flash-lite": { inputPerM: 0.25, outputPerM: 1.5 },
};

export function costUsd(model: string, inputTokens: number, outputTokens: number): number | null {
  const price = PRICES[model];
  if (!price) return null;
  return (inputTokens * price.inputPerM + outputTokens * price.outputPerM) / 1_000_000;
}
