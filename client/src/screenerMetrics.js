export function getKeyMetricsCount(financials = {}) {
  return [
    financials.revenue,
    financials.netProfit,
    financials.profitMargin,
    financials.roe,
    financials.eps,
    financials.debtToEquity,
    financials.operatingCashFlow,
  ].filter((value) =>
    value !== null &&
    value !== undefined &&
    value !== "" &&
    Number.isFinite(Number(value))
  ).length;
}

export function calculateFinancialHealth(financials = {}) {
  const scoreGrowth = (value) => {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    if (number <= 0) return 0;
    if (number < 5) return 5;
    if (number < 10) return 10;
    if (number < 20) return 15;
    return 20;
  };

  const debtValue = financials.debtToEquity;
  const debtNumber = Number(debtValue);

  const debtScore =
    debtValue === null || debtValue === undefined || debtValue === "" ||
    !Number.isFinite(debtNumber)
      ? null
      : debtNumber < 0
        ? 0
        : debtNumber <= 0.25
          ? 20
          : debtNumber <= 0.5
            ? 16
            : debtNumber <= 1
              ? 12
              : debtNumber <= 2
                ? 6
                : 0;

  const revenue = Number(financials.revenue);
  const operatingCashFlow = Number(financials.operatingCashFlow);

  const operatingCashFlowMargin =
    financials.revenue !== null &&
    financials.revenue !== undefined &&
    financials.revenue !== "" &&
    financials.operatingCashFlow !== null &&
    financials.operatingCashFlow !== undefined &&
    financials.operatingCashFlow !== "" &&
    Number.isFinite(revenue) &&
    revenue > 0 &&
    Number.isFinite(operatingCashFlow)
      ? (operatingCashFlow / revenue) * 100
      : null;

  const indicators = [
    { label: "Revenue Growth", score: scoreGrowth(financials.revenueGrowth) },
    { label: "Profit Growth", score: scoreGrowth(financials.profitGrowth) },
    { label: "Profit Margin", score: scoreGrowth(financials.profitMargin) },
    { label: "Debt / Equity", score: debtScore },
    { label: "Operating Cash Flow Margin", score: scoreGrowth(operatingCashFlowMargin) },
  ];

  const available = indicators.filter((item) => item.score !== null);

  const score = available.length
    ? Math.round(
        (available.reduce((sum, item) => sum + item.score, 0) /
          (available.length * 20)) * 100
      )
    : null;

  return {
    score,
    indicators,
    coverage: `${available.length}/5`,
  };
}