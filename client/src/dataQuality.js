export function getRequiredMetricsForQualityScore(score) {
  const numericScore = Number(score);

  if (
    !Number.isInteger(numericScore) ||
    numericScore < 0 ||
    numericScore > 100
  ) {
    return undefined;
  }

  return Array.from({ length: 8 }, (_, count) => count)
    .find((count) => Math.round((count / 7) * 100) >= numericScore);
}

export function buildScreenerApiFilters(nextFilters) {
  const apiFilters = { ...nextFilters };
  const minQualityScore = apiFilters.minDataQualityScore;

  delete apiFilters.minDataQualityScore;

  if (minQualityScore !== "" && minQualityScore !== null && minQualityScore !== undefined) {
    const requiredMetrics = getRequiredMetricsForQualityScore(minQualityScore);

    if (requiredMetrics !== undefined) {
      apiFilters.minKeyMetrics = String(
        Math.max(Number(apiFilters.minKeyMetrics || 0), requiredMetrics)
      );
    }
  }

  return apiFilters;
}
