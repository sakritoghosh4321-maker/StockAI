import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateFinancialHealth,
  getKeyMetricsCount,
} from "./screenerMetrics.js";

test("counts all seven valid financial metrics", () => {
  assert.equal(
    getKeyMetricsCount({
      revenue: 100,
      netProfit: 20,
      profitMargin: 20,
      roe: 15,
      eps: 10,
      debtToEquity: 0.5,
      operatingCashFlow: 25,
    }),
    7
  );
});

test("counts zero as a valid metric", () => {
  assert.equal(
    getKeyMetricsCount({
      revenue: 0,
      netProfit: "0",
      profitMargin: null,
      roe: undefined,
      eps: "",
      debtToEquity: "invalid",
      operatingCashFlow: 0,
    }),
    3
  );
});

test("returns zero when no valid metrics are present", () => {
  assert.equal(
    getKeyMetricsCount({
      revenue: null,
      netProfit: undefined,
      profitMargin: "",
      roe: "invalid",
    }),
    0
  );
});

test("returns null score and zero coverage when no health indicators are available", () => {
  assert.deepEqual(calculateFinancialHealth({}), {
    score: null,
    indicators: [
      { label: "Revenue Growth", score: null },
      { label: "Profit Growth", score: null },
      { label: "Profit Margin", score: null },
      { label: "Debt / Equity", score: null },
      { label: "Operating Cash Flow Margin", score: null },
    ],
    coverage: "0/5",
  });
});

test("scores growth indicators using the existing score bands", () => {
  const result = calculateFinancialHealth({
    revenueGrowth: 4,
    profitGrowth: 7,
    profitMargin: 15,
  });

  assert.deepEqual(
    result.indicators.slice(0, 3).map((item) => item.score),
    [5, 10, 15]
  );
  assert.equal(result.coverage, "3/5");
  assert.equal(result.score, 50);
});

test("scores debt-to-equity using the existing thresholds", () => {
  const values = [-0.1, 0.25, 0.5, 1, 2, 2.1];
  const expected = [0, 20, 16, 12, 6, 0];

  for (let i = 0; i < values.length; i += 1) {
    const result = calculateFinancialHealth({ debtToEquity: values[i] });
    assert.equal(result.indicators[3].score, expected[i]);
  }
});

test("calculates operating cash flow margin when revenue is positive", () => {
  const result = calculateFinancialHealth({
    revenue: 200,
    operatingCashFlow: 40,
  });

  assert.equal(result.indicators[4].score, 20);
  assert.equal(result.coverage, "1/5");
  assert.equal(result.score, 100);
});

test("does not calculate operating cash flow margin without positive revenue", () => {
  const result = calculateFinancialHealth({
    revenue: 0,
    operatingCashFlow: 40,
  });

  assert.equal(result.indicators[4].score, null);
  assert.equal(result.coverage, "0/5");
});