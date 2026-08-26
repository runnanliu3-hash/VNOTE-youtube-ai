const inputCostPerMillion = optionalNumber(process.env.AI_INPUT_COST_PER_1M_TOKENS);
const outputCostPerMillion = optionalNumber(process.env.AI_OUTPUT_COST_PER_1M_TOKENS);

export function estimateAiCost(usage) {
  if (!usage || inputCostPerMillion == null || outputCostPerMillion == null) return null;

  const inputTokens = optionalNumber(usage.prompt_tokens);
  const outputTokens = optionalNumber(usage.completion_tokens);

  if (inputTokens == null || outputTokens == null) return null;

  return roundCost((inputTokens / 1_000_000) * inputCostPerMillion + (outputTokens / 1_000_000) * outputCostPerMillion);
}

export function estimateTotalCost({ estimatedAiCost, transcriptCost }) {
  if (estimatedAiCost == null && transcriptCost == null) return null;
  return roundCost(Number(estimatedAiCost || 0) + Number(transcriptCost || 0));
}

export function transcriptCostEstimate() {
  return null;
}

function optionalNumber(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function roundCost(value) {
  return Math.round(Number(value || 0) * 1_000_000) / 1_000_000;
}
