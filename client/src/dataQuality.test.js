import test from "node:test";
import assert from "node:assert/strict";
import {
  getRequiredMetricsForQualityScore,
  buildScreenerApiFilters,
} from "./dataQuality.js";

test("70 score requires at least 5 of 7 metrics", () => {
  assert.equal(getRequiredMetricsForQualityScore(70), 5);
});

test("85 score requires at least 6 of 7 metrics", () => {
  assert.equal(getRequiredMetricsForQualityScore(85), 6);
});

test("100 score requires all 7 metrics", () => {
  assert.equal(getRequiredMetricsForQualityScore(100), 7);
});

test("quality score is combined with an existing minimum metric filter", () => {
  const result = buildScreenerApiFilters({
    minDataQualityScore: "70",
    minKeyMetrics: "6",
    exchange: "ALL",
  });

  assert.equal(result.minKeyMetrics, "6");
  assert.equal(result.exchange, "ALL");
  assert.equal("minDataQualityScore" in result, false);
});

test("quality score is translated into the API filter", () => {
  const result = buildScreenerApiFilters({
    minDataQualityScore: "85",
    exchange: "NSE",
  });

  assert.equal(result.minKeyMetrics, "6");
  assert.equal(result.exchange, "NSE");
  assert.equal("minDataQualityScore" in result, false);
});


test("zero score requires zero metrics", () => {
  assert.equal(getRequiredMetricsForQualityScore(0), 0);
});

test("invalid scores do not produce a metric requirement", () => {
  assert.equal(getRequiredMetricsForQualityScore(-1), undefined);
  assert.equal(getRequiredMetricsForQualityScore(101), undefined);
  assert.equal(getRequiredMetricsForQualityScore("invalid"), undefined);
});

test("decimal scores do not produce a metric requirement", () => {
  assert.equal(getRequiredMetricsForQualityScore(70.5), undefined);
});

test("empty quality score is removed without changing other API filters", () => {
  const result = buildScreenerApiFilters({
    minDataQualityScore: "",
    exchange: "NSE",
  });

  assert.deepEqual(result, {
    exchange: "NSE",
  });
});
