
export const PROBEABLE_KINDS = new Set(["llm"]);
export const MAX_LIVE_PROBES = 0;

export function recommendationScore(model) {
  const requests = Number(model?.stats?.requests) || 0;
  const successes = Number(model?.stats?.successes) || 0;
  const successRate = Number(model?.stats?.successRate) || 0;
  if (requests <= 0 || successRate <= 0) return 0;
  return successes * (successRate / 100);
}

export function hasSuccessfulTelemetry(model) {
  const requests = Number(model?.stats?.requests) || 0;
  const successes = Number(model?.stats?.successes) || 0;
  const successRate = Number(model?.stats?.successRate) || 0;
  return requests > 0 && successes > 0 && successRate > 0;
}

export function liveProbeCandidates(models, limit = MAX_LIVE_PROBES) {
  const all = (models || [])
    .filter((model) => model && typeof model.id === "string" && PROBEABLE_KINDS.has(model.kind || "llm"))
    .slice()
    .sort((a, b) => recommendationScore(b) - recommendationScore(a) || a.name.localeCompare(b.name));
  return (limit > 0 ? all.slice(0, limit) : all).map((model) => model.id);
}

export function selectRecommendedModels(models, liveCheck) {
  const status = liveCheck?.status;
  const results = liveCheck?.data || {};

  if (status === "running" || status === "idle") {
    return { models: [], usedFallback: false };
  }

  if (status === "ready") {
    const recommended = (models || []).filter((model) => results[model.id]?.status === "ok");
    if (recommended.length > 0) return { models: recommended, usedFallback: false };
    const fallback = (models || []).filter(hasSuccessfulTelemetry);
    return { models: fallback, usedFallback: fallback.length > 0 };
  }

  const fallback = (models || []).filter(hasSuccessfulTelemetry);
  return { models: fallback, usedFallback: fallback.length > 0 };
}
