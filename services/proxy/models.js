// Cost per 1K tokens (input/output) for each model
// These are OpenAI's actual costs — we multiply by MARKUP for user pricing
const MODELS = {
  'gpt-4o-mini': {
    inputCostPer1K: 0.00015,
    outputCostPer1K: 0.0006,
    maxTokens: 4096,
    type: 'chat'
  },
  'gpt-4o': {
    inputCostPer1K: 0.005,
    outputCostPer1K: 0.015,
    maxTokens: 4096,
    type: 'chat'
  },
  'text-embedding-3-small': {
    inputCostPer1K: 0.00002,
    outputCostPer1K: 0,
    maxTokens: 8191,
    type: 'embedding'
  }
};

function estimateCost(model, inputTokens, outputTokens, markup) {
  const m = MODELS[model];
  if (!m) return 0;
  const raw = (inputTokens / 1000) * m.inputCostPer1K + (outputTokens / 1000) * m.outputCostPer1K;
  return Math.max(raw * (markup || 5), 0.001); // minimum $0.001 per call
}

function isAllowedModel(model) {
  return !!MODELS[model];
}

module.exports = { MODELS, estimateCost, isAllowedModel };
