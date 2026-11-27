import { useEffect, useMemo, useState } from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  LabelList,
} from "recharts";

const API = "http://localhost:5000";

const initialFilters = {
  exchange: "ALL",
  search: "",
  sector: "",
  profitTrend: "",
  minRevenueGrowth: "",
  maxRevenueGrowth: "",
  minProfitGrowth: "",
  maxProfitGrowth: "",
  minProfitMargin: "",
  maxDebtToEquity: "",
  minEps: "",
  minROE: "",
  minKeyMetrics: "",
  maxKeyMetrics: "",
  minDataCoverage: "",
  minDataQualityScore: "",
  missingMetric: "",
};

function formatNumber(value) {
  if (value === null || value === undefined || value === "") {
    return "N/A";
  }

  const number = Number(value);

  if (!Number.isFinite(number)) return "N/A";

  return number.toLocaleString("en-IN", {
    maximumFractionDigits: 2,
  });
}

function formatPercent(value) {
  const formatted = formatNumber(value);
  return formatted === "N/A" ? "N/A" : `${formatted}%`;
}
function getKeyMetricsCount(financials = {}) {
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

function calculateFinancialHealth(financials = {}) {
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

function formatDate(value) {
  if (!value) return "N/A";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "N/A";

  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

const inputStyle = {
  width: "100%",
  minWidth: 0,
  padding: "10px 12px",
  borderRadius: 8,
  border: "1px solid var(--border-color, #334155)",
  background: "var(--card-bg, #111827)",
  color: "inherit",
  fontSize: 13,
  boxSizing: "border-box",
};

const labelStyle = {
  display: "block",
  fontSize: 12,
  marginBottom: 6,
  color: "var(--muted, #94a3b8)",
};

function FilterField({ label, name, value, onChange, placeholder, min, max, step = "any" }) {
  return (
    <label style={{ display: "block", minWidth: 0 }}>
      <span style={labelStyle}>{label}</span>
      <input
        style={inputStyle}
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        placeholder={placeholder || "Any"}
        onChange={(event) => onChange(name, event.target.value)}
      />
    </label>
  );
}

export default function Screener() {
  const [filters, setFilters] = useState(initialFilters);
  const [appliedFilters, setAppliedFilters] = useState(initialFilters);
  const [results, setResults] = useState([]);
  const [total, setTotal] = useState(0);
  const [eligibleCompanies, setEligibleCompanies] = useState(0);
  const [dataStatus, setDataStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hasLoaded, setHasLoaded] = useState(false);
  const [sortConfig, setSortConfig] = useState({
    key: "symbol",
    direction: "asc",
  });
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selectedCompanies, setSelectedCompanies] = useState([]);
  function toggleCompanySelection(symbol) {
    setSelectedCompanies((current) => {
      if (current.includes(symbol)) {
        return current.filter((item) => item !== symbol);
      }

      if (current.length >= 3) {
        return current;
      }

      return [...current, symbol];
    });
  }

  useEffect(() => {
    const availableSymbols = new Set(
      results.map((item) => item.symbol)
    );

    setSelectedCompanies((current) =>
      current.filter((symbol) => availableSymbols.has(symbol))
    );
  }, [results]);
  const sectors = useMemo(() => {
    return [...new Set(results.map((item) => item.sector).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
  }, [results]);

  const activeFilters = useMemo(() => {
    const labels = {
      search: "Company",
      sector: "Sector",
      profitTrend: "Profit Trend",
      minRevenueGrowth: "Min Revenue Growth",
      maxRevenueGrowth: "Max Revenue Growth",
      minProfitGrowth: "Min Profit Growth",
      maxProfitGrowth: "Max Profit Growth",
      minProfitMargin: "Min Profit Margin",
      maxDebtToEquity: "Max Debt / Equity",
      minEps: "Min EPS",
      minROE: "Min ROE (%)",
      minKeyMetrics: "Min Key Metrics",
      maxKeyMetrics: "Max Key Metrics",
      minDataCoverage: "Min Data Coverage (%)",
      minDataQualityScore: "Min Data Quality Score",
      missingMetric: "Missing Metric",
    };

    return Object.entries(labels)
      .filter(([key]) => String(appliedFilters[key] ?? "").trim() !== "")
      .map(([key, label]) => ({
        label,
        value: appliedFilters[key],
      }));
  }, [appliedFilters]);
  const screenerInsights = useMemo(() => {
    const getValidValues = (key) =>
      results
        .map((item) => item.financials?.[key])
        .filter(
          (value) =>
            value !== null &&
            value !== undefined &&
            value !== "" &&
            Number.isFinite(Number(value))
        )
        .map(Number);

    const average = (key) => {
      const values = getValidValues(key);

      if (values.length === 0) return null;

      return values.reduce((sum, value) => sum + value, 0) / values.length;
    };

    const profitMargins = getValidValues("profitMargin");

    return {
      totalListings: results.length,
      uniqueCompanies: new Set(results.map((item) => item.symbol).filter(Boolean)).size,
      averageRevenueGrowth: average("revenueGrowth"),
      averageProfitGrowth: average("profitGrowth"),
      highestProfitMargin: profitMargins.length
        ? Math.max(...profitMargins)
        : null,
    };
  }, [results]);
  const comparisonCompanies = useMemo(() => {
    const companies = selectedCompanies
      .map((symbol) => results.find((item) => item.symbol === symbol))
      .filter(Boolean)
      .map((company) => ({
        ...company,
        financialHealth: calculateFinancialHealth(company.financials || {}),
      }));

    const scoredCompanies = companies
      .filter((company) => company.financialHealth.score !== null)
      .sort((a, b) => b.financialHealth.score - a.financialHealth.score);

    return companies.map((company) => {
      const score = company.financialHealth.score;

      const rank = score === null
        ? null
        : 1 + scoredCompanies.filter(
            (item) => item.financialHealth.score > score
          ).length;

      const category = score === null
        ? "Insufficient Data"
        : score >= 75
          ? "Strong"
          : score >= 50
            ? "Moderate"
            : "Weak";

      return {
        ...company,
        financialHealthRank: rank,
        financialHealthCategory: category,
      };
    });
  }, [selectedCompanies, results]);

  const comparisonMetrics = [
    { label: "Revenue (₹ Crore)", key: "revenue", format: formatNumber },
    { label: "Revenue Growth", key: "revenueGrowth", format: formatPercent },
    { label: "Net Profit (₹ Crore)", key: "netProfit", format: formatNumber },
    { label: "Profit Growth", key: "profitGrowth", format: formatPercent },
    { label: "Profit Margin", key: "profitMargin", format: formatPercent },
    { label: "EPS (₹ / Share)", key: "eps", format: formatNumber },
    { label: "Debt / Equity (Ratio)", key: "debtToEquity", format: formatNumber },
    { label: "Operating Cash Flow (₹ Crore)", key: "operatingCashFlow", format: formatNumber },
  ];
  const comparisonInsights = useMemo(() => {
    const definitions = [
      { label: "Highest Revenue", key: "revenue", direction: "max", unit: "₹ Crore" },
      { label: "Highest Net Profit", key: "netProfit", direction: "max", unit: "₹ Crore" },
      { label: "Highest EPS", key: "eps", direction: "max", unit: "₹ / Share" },
      { label: "Lowest Debt / Equity", key: "debtToEquity", direction: "min", unit: "Ratio" },
      { label: "Highest Operating Cash Flow", key: "operatingCashFlow", direction: "max", unit: "₹ Crore" },
    ];

    return definitions.map((definition) => {
      const available = comparisonCompanies
        .map((company) => {
          const rawValue = company.financials?.[definition.key];
          const value =
            rawValue === null || rawValue === undefined || rawValue === ""
              ? null
              : Number(rawValue);

          return {
            symbol: company.symbol,
            value: Number.isFinite(value) ? value : null,
          };
        })
        .filter((item) =>
          item.value !== null &&
          (definition.key !== "debtToEquity" || item.value >= 0)
        );

      if (available.length === 0) {
        return { ...definition, companies: [], value: null };
      }

      const bestValue = definition.direction === "min"
        ? Math.min(...available.map((item) => item.value))
        : Math.max(...available.map((item) => item.value));

      return {
        ...definition,
        value: bestValue,
        companies: available
          .filter((item) => item.value === bestValue)
          .map((item) => item.symbol),
      };
    });
  }, [comparisonCompanies]);

  const sortedResults = useMemo(() => {
    const fields = {
      symbol: (item) => item.symbol,
      sector: (item) => item.sector,
      exchange: (item) => item.exchange,
      revenue: (item) => item.financials?.revenue,
      revenueGrowth: (item) => item.financials?.revenueGrowth,
      netProfit: (item) => item.financials?.netProfit,
      profitGrowth: (item) => item.financials?.profitGrowth,
      profitTrend: (item) => item.financials?.profitTrend,
      profitMargin: (item) => item.financials?.profitMargin,
      roe: (item) => item.financials?.roe,
      eps: (item) => item.financials?.eps,
      debtToEquity: (item) => item.financials?.debtToEquity,
      operatingCashFlow: (item) => item.financials?.operatingCashFlow,
      keyMetrics: (item) => getKeyMetricsCount(item.financials),
      dataQualityScore: (item) =>
        Math.round((getKeyMetricsCount(item.financials) / 7) * 100),
      financialHealthScore: (item) =>
        calculateFinancialHealth(item.financials || {}).score,
      financialHealthCoverage: (item) =>
        Number(calculateFinancialHealth(item.financials || {}).coverage.split("/")[0]),

    };

    const getValue = fields[sortConfig.key];

    return [...results].sort((a, b) => {
      const aValue = getValue(a);
      const bValue = getValue(b);

      const aMissing = aValue === null || aValue === undefined || (typeof aValue === "string" && aValue.trim() === "");
      const bMissing = bValue === null || bValue === undefined || (typeof bValue === "string" && bValue.trim() === "");

      if (aMissing && bMissing) return 0;
      if (aMissing) return 1;
      if (bMissing) return -1;

      let comparison;

      if (typeof aValue === "string") {
        comparison = aValue.localeCompare(bValue, "en", {
          numeric: true,
          sensitivity: "base",
        });
      } else {
        comparison = Number(aValue) - Number(bValue);
      }

      return sortConfig.direction === "asc"
        ? comparison
        : -comparison;
    });
  }, [results, sortConfig]);

  const totalPages = Math.max(1, Math.ceil(sortedResults.length / pageSize));

  const paginatedResults = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    return sortedResults.slice(startIndex, startIndex + pageSize);
  }, [sortedResults, currentPage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [results, sortConfig]);

  async function loadScreener(nextFilters = appliedFilters) {
    setLoading(true);
    setError("");

    try {
      const params = new URLSearchParams();

      const apiFilters = { ...nextFilters };
      const minQualityScore = apiFilters.minDataQualityScore;

      delete apiFilters.minDataQualityScore;

      if (minQualityScore !== "" && minQualityScore !== null && minQualityScore !== undefined) {
        const requiredMetrics = Array.from({ length: 8 }, (_, count) => count)
          .find((count) => Math.round((count / 7) * 100) >= Number(minQualityScore));

        if (requiredMetrics !== undefined) {
          apiFilters.minKeyMetrics = String(
            Math.max(Number(apiFilters.minKeyMetrics || 0), requiredMetrics)
          );
        }
      }

      Object.entries(apiFilters).forEach(([key, value]) => {
        if (value !== "" && value !== null && value !== undefined) {
          params.set(key, value);
        }
      });

      const response = await fetch(
        `${API}/api/screener?${params.toString()}`
      );

      const payload = await response.json();

      if (!response.ok || payload.status !== "success") {
        throw new Error(
          payload.message || "Unable to load screener results."
        );
      }

      setResults(Array.isArray(payload.results) ? payload.results : []);
      setTotal(payload.total ?? 0);
      setEligibleCompanies(payload.eligibleCompanies ?? 0);
      setDataStatus(payload.dataStatus || "");
      setAppliedFilters(nextFilters);
      setHasLoaded(true);
    } catch (err) {
      setError(err.message || "Unable to connect to the StockAI backend.");
      setResults([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadScreener(initialFilters);
  }, []);

  function updateFilter(name, value) {
    setFilters((current) => ({
      ...current,
      [name]: value,
    }));
  }

  function clearCoverageFilters() {
    const nextFilters = {
      ...filters,
      minKeyMetrics: "",
      maxKeyMetrics: "",
      minDataCoverage: "",
      minDataQualityScore: "",
      missingMetric: "",
    };

    setFilters(nextFilters);
    loadScreener(nextFilters);
  }
  function applyMissingMetricFilter(metricKey) {
    const allowedMetrics = [
      "revenue",
      "netProfit",
      "profitMargin",
      "roe",
      "eps",
      "debtToEquity",
      "operatingCashFlow",
    ];

    if (!allowedMetrics.includes(metricKey)) return;

    const nextFilters = {
      ...filters,
      minKeyMetrics: "",
      maxKeyMetrics: "",
      minDataCoverage: "",
      minDataQualityScore: "",
      missingMetric: metricKey,
    };

    setFilters(nextFilters);
    loadScreener(nextFilters);
  }
  function applyCoverageRange(label) {
    let minKeyMetrics = "";
    let maxKeyMetrics = "";

    if (label === "Complete (100%)") {
      minKeyMetrics = "7";
      maxKeyMetrics = "7";
    } else if (label === "85–99%") {
      minKeyMetrics = "6";
      maxKeyMetrics = "6";
    } else if (label === "Medium (70–84%)") {
      minKeyMetrics = "5";
      maxKeyMetrics = "5";
    } else if (label === "Low (Below 70%)") {
      minKeyMetrics = "0";
      maxKeyMetrics = "4";
    } else {
      return;
    }

    const nextFilters = {
      ...filters,
      minKeyMetrics,
      maxKeyMetrics,
      minDataCoverage: "",
      minDataQualityScore: "",
    };

    setFilters(nextFilters);
    loadScreener(nextFilters);
  }
  function applyFilters(event) {
    event.preventDefault();

    const minKeyMetrics = filters.minKeyMetrics === ""
      ? null
      : Number(filters.minKeyMetrics);

    const maxKeyMetrics = filters.maxKeyMetrics === ""
      ? null
      : Number(filters.maxKeyMetrics);

    if (
      minKeyMetrics !== null &&
      maxKeyMetrics !== null &&
      minKeyMetrics > maxKeyMetrics
    ) {
      setError("Minimum Key Metrics cannot exceed Maximum Key Metrics.");
      return;
    }

    if (filters.minDataQualityScore !== "") {
      const score = Number(filters.minDataQualityScore);

      if (!Number.isInteger(score) || score < 0 || score > 100) {
        setError("Minimum Data Quality Score must be a whole number between 0 and 100.");
        return;
      }
    }

    if (filters.minDataQualityScore !== "" && maxKeyMetrics !== null) {
      const score = Number(filters.minDataQualityScore);
      const requiredMetrics = Array.from({ length: 8 }, (_, count) => count)
        .find((count) => Math.round((count / 7) * 100) >= score);
      const effectiveMinimum = Math.max(minKeyMetrics ?? 0, requiredMetrics ?? 0);

      if (effectiveMinimum > maxKeyMetrics) {
        setError("Minimum Data Quality Score conflicts with Maximum Key Metrics. Increase Maximum Key Metrics or lower the minimum score.");
        return;
      }
    }

    loadScreener({ ...filters });
  }

  function resetFilters() {
    setFilters(initialFilters);
    loadScreener(initialFilters);
  }

  function exportComparisonCsv() {
    if (comparisonCompanies.length < 2) return;

    const headers = [
      "Company Symbol",
      "Company Name",
      "Exchange",
      "Reporting Period",
      "Reporting Basis",
      "Verification Status",
      ...comparisonMetrics.map((metric) => metric.label),
      "Financial Health Score / 100",
      "Financial Health Rank",
      "Financial Health Category",
      "Health Score Data Coverage",
      "Revenue Growth Score / 20",
      "Profit Growth Score / 20",
      "Profit Margin Score / 20",
      "Debt / Equity Score / 20",
      "Operating Cash Flow Margin Score / 20",
    ];

    const csvRows = comparisonCompanies.map((company) => [
      company.symbol,
      company.name,
      company.exchange,
      formatDate(company.financials?.periodEnd),
      company.financials?.reportingBasis,
      company.verificationStatus,
      ...comparisonMetrics.map(
        (metric) => company.financials?.[metric.key]
      ),
      company.financialHealth?.score,
      company.financialHealthRank ?? "Unranked",
      company.financialHealthCategory ?? "Insufficient Data",
      company.financialHealth?.coverage,
      ...company.financialHealth.indicators.map(
        (indicator) => indicator.score
      ),
    ]);

    const escapeCsv = (value) => {
      const text = value == null ? "" : String(value);
      return '"' + text.replace(/"/g, '""') + '"';
    };

    const csvContent = [headers, ...csvRows]
      .map((row) => row.map(escapeCsv).join(","))
      .join("\r\n");

    const blob = new Blob(["\uFEFF", csvContent], {
      type: "text/csv;charset=utf-8;",
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `stockai-company-comparison-${new Date().toISOString().slice(0, 10)}.csv`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);
  }
  function exportCsv() {
    const headers = [
      "Company Symbol",
      "Company Name",
      "Sector",
      "Exchange",
      "Key Metrics Coverage",
      "Data Coverage (%)",
      "Data Quality Score (0–100)",
      "Data Quality Classification",
      "Financial Health Score (0–100)",
      "Health Category",
      "Health Data Coverage",
      "Revenue",
      "Revenue Growth",
      "Net Profit",
      "Profit Growth",
      "Profit Trend",
      "Profit Margin",
      "ROE (%)",
      "EPS",
      "Debt / Equity",
      "Operating Cash Flow",
    ];

    const csvRows = sortedResults.map((item) => [
      item.symbol,
      item.name,
      item.sector,
      item.exchange,
      getKeyMetricsCount(item.financials) + " / 7",
      formatPercent((getKeyMetricsCount(item.financials) / 7) * 100),
      Math.round((getKeyMetricsCount(item.financials) / 7) * 100),
      getKeyMetricsCount(item.financials) >= 7
        ? "Excellent"
        : getKeyMetricsCount(item.financials) >= 5
          ? "Good"
          : getKeyMetricsCount(item.financials) >= 3
            ? "Moderate"
            : "Low",
      calculateFinancialHealth(item.financials || {}).score,
      (() => {
        const score = calculateFinancialHealth(item.financials || {}).score;
        return score === null ? "Insufficient Data" : score >= 75 ? "Strong" : score >= 50 ? "Moderate" : "Weak";
      })(),
      calculateFinancialHealth(item.financials || {}).coverage,
      item.financials?.revenue,
      item.financials?.revenueGrowth,
      item.financials?.netProfit,
      item.financials?.profitGrowth,
      item.financials?.profitTrend,
      item.financials?.profitMargin,
      item.financials?.roe,
      item.financials?.eps,
      item.financials?.debtToEquity,
      item.financials?.operatingCashFlow,
    ]);

    const escapeCsv = (value) => {
      const text = value == null ? "" : String(value);
      return '"' + text.replace(/"/g, '""') + '"';
    };

    const csvContent = [headers, ...csvRows]
      .map((row) => row.map(escapeCsv).join(","))
      .join("\r\n");

    const blob = new Blob(["\uFEFF", csvContent], {
      type: "text/csv;charset=utf-8;",
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `stockai-screener-${new Date().toISOString().slice(0, 10)}.csv`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);
  }
  const columns = [
    { label: "Company", render: (item) => (
      <div>
        <strong>{item.symbol}</strong>
        <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 4 }}>
          {item.name}
        </div>
      </div>
    ) },
    { label: "Sector", render: (item) => item.sector || "N/A" },
    { label: "Exchange", render: (item) => item.exchange || "N/A" },
    { label: "Key Metrics Coverage", render: (item) => {
      const f = item.financials || {};
      const metricDefinitions = [
        { key: "revenue", label: "Revenue" },
        { key: "netProfit", label: "Net Profit" },
        { key: "profitMargin", label: "Profit Margin" },
        { key: "roe", label: "ROE" },
        { key: "eps", label: "EPS" },
        { key: "debtToEquity", label: "Debt / Equity" },
        { key: "operatingCashFlow", label: "Operating Cash Flow" },
      ];

      const isAvailable = (value) =>
        value !== null &&
        value !== undefined &&
        value !== "" &&
        Number.isFinite(Number(value));

      const availableMetrics = metricDefinitions
        .filter((metric) => isAvailable(f[metric.key]))
        .map((metric) => metric.label);

      const missingMetrics = metricDefinitions
        .filter((metric) => !isAvailable(f[metric.key]))
        .map((metric) => metric.label);

      const available = getKeyMetricsCount(f);

      const coverageColor = available >= 6
        ? "#22c55e"
        : available >= 4
          ? "#f59e0b"
          : "#f87171";

      const tooltip = [
        `Available (${available}/7): ${availableMetrics.join(", ") || "None"}`,
        `Missing (${missingMetrics.length}/7): ${missingMetrics.join(", ") || "None"}`,
        "This indicates data availability, not investment quality.",
      ].join("\n");

      return (
        <span
          style={{
            color: coverageColor,
            background: `${coverageColor}18`,
            border: `1px solid ${coverageColor}55`,
            borderRadius: 6,
            padding: "4px 8px",
            fontSize: 11,
            fontWeight: 600,
            cursor: "help",
          }}
          title={tooltip}
        >
          {available} / 7
        </span>
      );
    }},
    {
      label: "Data Quality Classification",
      render: (item) => {
        const score = Math.round((getKeyMetricsCount(item.financials) / 7) * 100);
        const classification = score >= 90
          ? { label: "Excellent", color: "#22c55e" }
          : score >= 70
            ? { label: "Good", color: "#38bdf8" }
            : score >= 40
              ? { label: "Moderate", color: "#f59e0b" }
              : { label: "Low", color: "#f87171" };

        return (
          <span
            title={`Data completeness: ${score}/100. This is not an investment-quality rating.`}
            style={{
              color: classification.color,
              background: `${classification.color}18`,
              border: `1px solid ${classification.color}55`,
              borderRadius: 6,
              padding: "4px 8px",
              fontSize: 11,
              fontWeight: 600,
            }}
          >
            {classification.label}
          </span>
        );
      },
    },
    {
      label: "Data Quality Score (0–100)",
      render: (item) => {
        const score = Math.round(
          (getKeyMetricsCount(item.financials) / 7) * 100
        );

        return (
          <span
            title={`Data completeness score: ${score}/100. Not an investment-quality rating.`}
            style={{
              fontWeight: 600,
              color: score >= 90 ? "#22c55e" : score >= 70 ? "#38bdf8" : score >= 40 ? "#f59e0b" : "#f87171",
            }}
          >
            {score}
          </span>
        );
      },
    },
    {
      label: "Financial Health Score (0–100)",
      render: (item) => {
        const health = calculateFinancialHealth(item.financials || {});
        const score = health.score;
        const color = score === null
          ? "#94a3b8"
          : score >= 75
            ? "#22c55e"
            : score >= 50
              ? "#f59e0b"
              : "#f87171";

        return (
          <span
            title={`Financial Health Score: ${score === null ? "Insufficient Data" : `${score}/100`}. Coverage: ${health.coverage}. Analytical score, not investment advice.`}
            style={{ color, fontWeight: 700 }}
          >
            {score === null ? "N/A" : score}
          </span>
        );
      },
    },
    {
      label: "Health Category",
      render: (item) => {
        const score = calculateFinancialHealth(item.financials || {}).score;
        const category = score === null
          ? "Insufficient Data"
          : score >= 75
            ? "Strong"
            : score >= 50
              ? "Moderate"
              : "Weak";
        const color = category === "Strong"
          ? "#22c55e"
          : category === "Moderate"
            ? "#f59e0b"
            : category === "Weak"
              ? "#f87171"
              : "#94a3b8";

        return (
          <span style={{
            color,
            background: `${color}18`,
            border: `1px solid ${color}55`,
            borderRadius: 6,
            padding: "4px 8px",
            fontSize: 11,
            fontWeight: 600,
            whiteSpace: "nowrap",
          }}>
            {category}
          </span>
        );
      },
    },
    {
      label: "Health Data Coverage",
      render: (item) =>
        calculateFinancialHealth(item.financials || {}).coverage,
    },
    { label: "Data Coverage (%)", render: (item) => formatPercent((getKeyMetricsCount(item.financials) / 7) * 100) },
    { label: "Revenue", render: (item) => formatNumber(item.financials.revenue) },
    { label: "Revenue Growth", render: (item) => formatPercent(item.financials.revenueGrowth) },
    { label: "Net Profit", render: (item) => formatNumber(item.financials.netProfit) },
    { label: "Profit Growth", render: (item) => formatPercent(item.financials.profitGrowth) },
    { label: "Profit Trend", render: (item) => {
      const trend = item.financials?.profitTrend || "No Comparable Data";
      const color = trend === "Growing Profit" || trend === "Turned Profitable"
        ? "#22c55e"
        : trend === "Declining Profit" || trend === "Moved to Loss" || trend === "Continued Loss"
          ? "#f87171"
          : trend === "Stable Profit"
            ? "#60a5fa"
            : "#94a3b8";

      return (
        <span style={{
          color,
          background: `${color}18`,
          border: `1px solid ${color}55`,
          borderRadius: 6,
          padding: "4px 8px",
          fontSize: 11,
          whiteSpace: "nowrap",
        }}>
          {trend}
        </span>
      );
    }},
    { label: "Profit Margin", render: (item) => formatPercent(item.financials.profitMargin) },
    { label: "ROE", render: (item) => formatPercent(item.financials.roe) },
    { label: "EPS", render: (item) => formatNumber(item.financials.eps) },
    { label: "Debt / Equity", render: (item) => formatNumber(item.financials.debtToEquity) },
    { label: "Operating Cash Flow", render: (item) => formatNumber(item.financials.operatingCashFlow) },
  ];

  return (
    <section className="section" id="screener">
      <div style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 12,
      }}>
        <div>
          <span className="section-label">FUNDAMENTAL STOCK DISCOVERY</span>
          <h2 style={{ marginTop: 8 }}>Stock Screener</h2>
          <p className="data-status">
            Screen companies using verified consolidated annual financial statements.
          </p>
        </div>

        <span className="data-status">
          {dataStatus || "Verified data only"}
        </span>
      </div>

      <form
        onSubmit={applyFilters}
        style={{
          marginTop: 22,
          padding: 18,
          border: "1px solid var(--border-color, #334155)",
          borderRadius: 12,
          background: "var(--card-bg, rgba(15, 23, 42, 0.55))",
        }}
      >
        <h3 style={{ marginTop: 0 }}>Screening filters</h3>

        <div style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
          gap: 14,
        }}>
          <label>
            <span style={labelStyle}>Exchange</span>
            <select
              style={inputStyle}
              value={filters.exchange}
              onChange={(event) => updateFilter("exchange", event.target.value)}
            >
              <option value="NSE">NSE</option>
              <option value="BSE">BSE</option>
              <option value="ALL">NSE + BSE</option>
            </select>
          </label>

          <label>
            <span style={labelStyle}>Company / Symbol</span>
            <input
              style={inputStyle}
              value={filters.search}
              placeholder="e.g. BEL"
              onChange={(event) => updateFilter("search", event.target.value)}
            />
          </label>

          <label>
            <span style={labelStyle}>Sector</span>
            <input
              style={inputStyle}
              list="screener-sectors"
              value={filters.sector}
              placeholder="Any sector"
              onChange={(event) => updateFilter("sector", event.target.value)}
            />
            <datalist id="screener-sectors">
              {sectors.map((sector) => (
                <option value={sector} key={sector} />
              ))}
            </datalist>
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span>Profit Trend</span>
            <select
              style={inputStyle}
              value={filters.profitTrend}
              onChange={(event) => updateFilter("profitTrend", event.target.value)}
            >
              <option value="">All Profit Trends</option>
              <option value="Growing Profit">Growing Profit</option>
              <option value="Turned Profitable">Turned Profitable</option>
              <option value="Declining Profit">Declining Profit</option>
              <option value="Moved to Loss">Moved to Loss</option>
              <option value="Continued Loss">Continued Loss</option>
              <option value="Stable Profit">Stable Profit</option>
              <option value="No Comparable Data">No Comparable Data</option>
            </select>
          </label>          <FilterField label="Minimum Revenue Growth (%)" name="minRevenueGrowth" value={filters.minRevenueGrowth} onChange={updateFilter} />
          <FilterField label="Maximum Revenue Growth (%)" name="maxRevenueGrowth" value={filters.maxRevenueGrowth} onChange={updateFilter} />
          <FilterField label="Minimum Profit Growth (%)" name="minProfitGrowth" value={filters.minProfitGrowth} onChange={updateFilter} />
          <FilterField label="Maximum Profit Growth (%)" name="maxProfitGrowth" value={filters.maxProfitGrowth} onChange={updateFilter} />
          <FilterField label="Minimum Profit Margin (%)" name="minProfitMargin" value={filters.minProfitMargin} onChange={updateFilter} />
          <FilterField label="Maximum Debt / Equity" name="maxDebtToEquity" value={filters.maxDebtToEquity} onChange={updateFilter} />
          <FilterField label="Minimum EPS (₹)" name="minEps" value={filters.minEps} onChange={updateFilter} />
          <FilterField label="Minimum ROE (%)" name="minROE" value={filters.minROE} onChange={updateFilter} />
          <label>
            <span style={labelStyle}>Key Metrics Coverage Preset</span>
            <select
              style={inputStyle}
              value={
                filters.minKeyMetrics === "0" && filters.maxKeyMetrics === "3"
                  ? "low"
                  : filters.minKeyMetrics === "6" && filters.maxKeyMetrics === ""
                  ? "high"
                  : filters.minKeyMetrics === "4" && filters.maxKeyMetrics === ""
                    ? "medium"
                    : filters.minKeyMetrics === "" && filters.maxKeyMetrics === ""
                      ? "any"
                      : "custom"
              }
              onChange={(event) => {
                const preset = event.target.value;

                if (preset !== "custom") {
                  updateFilter("minDataQualityScore", "");
                }

                if (preset === "low") {
                  updateFilter("minKeyMetrics", "0");
                  updateFilter("maxKeyMetrics", "3");
                } else if (preset === "high") {
                  updateFilter("minKeyMetrics", "6");
                  updateFilter("maxKeyMetrics", "");
                } else if (preset === "medium") {
                  updateFilter("minKeyMetrics", "4");
                  updateFilter("maxKeyMetrics", "");
                } else if (preset === "any") {
                  updateFilter("minKeyMetrics", "");
                  updateFilter("maxKeyMetrics", "");
                }
              }}
            >
              <option value="low">Low Coverage (0–3)</option>
              <option value="any">Any Coverage</option>
              <option value="medium">Medium or Better (4+)</option>
              <option value="high">High Coverage (6+)</option>
              <option value="custom">Custom Range</option>
            </select>
          </label>
          <label>
            <span style={labelStyle}>Data Quality Classification</span>
            <select
              style={inputStyle}
              value={
                filters.minKeyMetrics === "" && filters.maxKeyMetrics === ""
                  ? "any"
                  : filters.minKeyMetrics === "7" && filters.maxKeyMetrics === "7"
                    ? "excellent"
                    : filters.minKeyMetrics === "5" && filters.maxKeyMetrics === "6"
                      ? "good"
                      : filters.minKeyMetrics === "3" && filters.maxKeyMetrics === "4"
                        ? "moderate"
                        : filters.minKeyMetrics === "0" && filters.maxKeyMetrics === "2"
                          ? "low"
                          : "custom"
              }
              onChange={(event) => {
                const ranges = {
                  any: ["", ""],
                  excellent: ["7", "7"],
                  good: ["5", "6"],
                  moderate: ["3", "4"],
                  low: ["0", "2"],
                };

                const range = ranges[event.target.value];

                if (range) {
                  updateFilter("minDataQualityScore", "");
                  updateFilter("minKeyMetrics", range[0]);
                  updateFilter("maxKeyMetrics", range[1]);
                }
              }}
            >
              <option value="any">Any Classification</option>
              <option value="excellent">Excellent (7/7)</option>
              <option value="good">Good (5–6/7)</option>
              <option value="moderate">Moderate (3–4/7)</option>
              <option value="low">Low (0–2/7)</option>
              <option value="custom">Custom Range</option>
            </select>
          </label>
          <FilterField label="Minimum Key Metrics (out of 7)" name="minKeyMetrics" value={filters.minKeyMetrics} onChange={updateFilter} min="0" max="7" step="1" />
          <FilterField label="Maximum Key Metrics (out of 7)" name="maxKeyMetrics" value={filters.maxKeyMetrics} onChange={updateFilter} min="0" max="7" step="1" />
          <label>
            <span style={labelStyle}>Data Coverage Preset</span>
            <select
              style={inputStyle}
              value={
                filters.minDataCoverage === ""
                  ? "any"
                  : filters.minDataCoverage === "70"
                    ? "70"
                    : filters.minDataCoverage === "85"
                      ? "85"
                      : filters.minDataCoverage === "100"
                        ? "100"
                        : "custom"
              }
              onChange={(event) => {
                const preset = event.target.value;

                if (preset === "any") {
                  updateFilter("minDataQualityScore", "");
                  updateFilter("minDataCoverage", "");
                } else if (preset !== "custom") {
                  updateFilter("minDataQualityScore", "");
                  updateFilter("minDataCoverage", preset);
                }
              }}
            >
              <option value="any">Any Coverage</option>
              <option value="70">70% or Higher</option>
              <option value="85">85% or Higher</option>
              <option value="100">100% (Complete Data)</option>
              <option value="custom">Custom Percentage</option>
            </select>
          </label>
          <FilterField label="Minimum Data Coverage (%)" name="minDataCoverage" value={filters.minDataCoverage} onChange={updateFilter} min="0" max="100" step="1" />
          <FilterField label="Minimum Data Quality Score (0–100)" name="minDataQualityScore" value={filters.minDataQualityScore} onChange={updateFilter} min="0" max="100" step="1" />
        </div>

        <div style={{
          display: "flex",
          gap: 10,
          flexWrap: "wrap",
          marginTop: 18,
        }}>
          <button type="submit" className="primary-button" disabled={loading}>
            {loading ? "Screening..." : "Apply Filters"}
          </button>
          <button
            type="button"
            onClick={resetFilters}
            disabled={loading}
            style={{
              padding: "10px 16px",
              borderRadius: 8,
              cursor: "pointer",
            }}
          >
            Reset Filters
          </button>
        </div>
      </form>

      {error && (
        <p role="alert" style={{ color: "#fb7185", marginTop: 18 }}>
          {error}
        </p>
      )}

      <div style={{
        display: "flex",
        gap: 12,
        flexWrap: "wrap",
        margin: "22px 0 14px",
      }}>
        <div className="stat-card">
          <span>Matching Companies</span>
          <strong>{loading ? "..." : total}</strong>
        </div>
        <div className="stat-card">
          <span>Verified Companies Available</span>
          <strong>{loading ? "..." : eligibleCompanies}</strong>
        </div>
      </div>

      <div style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 10,
        marginBottom: 12,
      }}>
        <h3 style={{ margin: 0 }}>Screening Results</h3>
        <button
          type="button"
          onClick={exportCsv}
          disabled={loading || sortedResults.length === 0}
          style={{ marginRight: 8 }}
        >
          Export CSV
        </button>        <button
          type="button"
          onClick={() => loadScreener(appliedFilters)}
          disabled={loading}
        >
          Refresh Results
        </button>
      </div>

      <div style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 10,
        padding: "10px 12px",
        marginBottom: 14,
        border: "1px solid var(--border-color, #334155)",
        borderRadius: 8,
      }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <strong style={{ fontSize: 12 }}>Active Filters:</strong>
          {activeFilters.length === 0 ? (
            <span style={{ fontSize: 12, color: "var(--muted, #94a3b8)" }}>
              No additional filters applied
            </span>
          ) : (
            activeFilters.map((filter) => (
              <span
                key={filter.label}
                style={{
                  fontSize: 11,
                  padding: "5px 8px",
                  borderRadius: 6,
                  background: "var(--card-bg, #1e293b)",
                  border: "1px solid var(--border-color, #334155)",
                }}
              >
                {filter.label}: {filter.value}
              </span>
            ))
          )}
        </div>

        <button
          type="button"
          onClick={resetFilters}
          disabled={loading || activeFilters.length === 0}
        >
          Clear Filters
        </button>
      </div>

      {!loading && hasLoaded && results.length > 0 && (
        <div style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
          gap: 12,
          marginBottom: 16,
        }}>
          {[
            {
              label: "Matching Listings",
              value: screenerInsights.totalListings,
            },
            {
              label: "Unique Companies",
              value: screenerInsights.uniqueCompanies,
            },
            {
              label: "Avg. Revenue Growth",
              value: formatPercent(screenerInsights.averageRevenueGrowth),
            },
            {
              label: "Avg. Profit Growth",
              value: formatPercent(screenerInsights.averageProfitGrowth),
            },
            {
              label: "Highest Profit Margin",
              value: formatPercent(screenerInsights.highestProfitMargin),
            },
          ].map((metric) => (
            <div
              key={metric.label}
              style={{
                padding: "14px 15px",
                border: "1px solid var(--border-color, #334155)",
                borderRadius: 10,
                background: "var(--card-bg, #1e293b)",
                minWidth: 0,
              }}
            >
              <div style={{
                fontSize: 11,
                color: "var(--muted, #94a3b8)",
                marginBottom: 8,
              }}>
                {metric.label}
              </div>
              <strong style={{
                fontSize: 20,
                fontWeight: 700,
                overflowWrap: "anywhere",
              }}>
                {metric.value}
              </strong>
            </div>
          ))}
        </div>
      )}

      {loading && (
        <p className="data-status">Loading verified financial data...</p>
      )}

      {!loading && hasLoaded && results.length === 0 && !error && (
        <p className="data-status">
          No companies match these filters, or no verified annual data is available.
        </p>
      )}

      {selectedCompanies.length > 0 && (
        <div style={{
          marginBottom: 18,
          padding: 16,
          border: "1px solid var(--border-color, #334155)",
          borderRadius: 10,
          overflowX: "auto",
        }}>
          <div style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            marginBottom: 12,
          }}>
            <div>
              <h3 style={{ margin: 0 }}>Company Comparison</h3>
              <p style={{ fontSize: 12, color: "#94a3b8", marginBottom: 0 }}>
                {selectedCompanies.length} of 3 companies selected
              </p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={exportComparisonCsv}
                disabled={comparisonCompanies.length < 2}
              >
                Export Comparison CSV
              </button>
              <button
                type="button"
                onClick={() => setSelectedCompanies([])}
              >
                Clear Selection
              </button>
            </div>
          </div>

          {comparisonCompanies.length < 2 ? (
            <p className="data-status">
              Select at least one more company to compare financial performance.
            </p>
          ) : (
            <>
              {comparisonCompanies.some((company) => company.financialHealthRank === 1) && (
                <div style={{
                  marginBottom: 18,
                  padding: 16,
                  borderRadius: 10,
                  border: "1px solid rgba(34,197,94,0.45)",
                  background: "var(--card-bg, #1e293b)",
                }}>
                  <div style={{
                    color: "#22c55e",
                    fontSize: 12,
                    fontWeight: 700,
                    marginBottom: 8,
                  }}>
                    ★ BEST OVERALL COMPANY
                  </div>
                  <div style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 10,
                  }}>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {comparisonCompanies
                        .filter((company) => company.financialHealthRank === 1)
                        .map((company) => (
                          <strong key={company.symbol} style={{ fontSize: 18 }}>
                            {company.symbol}
                          </strong>
                        ))}
                    </div>
                    <strong style={{ color: "#22c55e", fontSize: 18 }}>
                      {comparisonCompanies.find(
                        (company) => company.financialHealthRank === 1
                      ).financialHealth.score}/100
                    </strong>
                  </div>
                  <div style={{
                    marginTop: 8,
                    color: "#94a3b8",
                    fontSize: 12,
                  }}>
                    Analytical category: {
                      comparisonCompanies.find(
                        (company) => company.financialHealthRank === 1
                      ).financialHealthCategory
                    }
                    {" · "}Based on available financial indicators only; not an investment recommendation.
                  </div>
                </div>
              )}
              <div style={{
                marginBottom: 22,
              }}>
                <h3 style={{ marginBottom: 12 }}>Financial Health Score</h3>
                <div style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                  gap: 12,
                }}>
                  {comparisonCompanies.map((company) => {
                    const health = company.financialHealth;
                    const scoreColor =
                      health.score === null ? "#94a3b8"
                        : health.score >= 75 ? "#22c55e"
                        : health.score >= 50 ? "#f59e0b"
                        : "#ef4444";

                    return (
                      <div key={company.symbol} style={{
                        padding: 16,
                        borderRadius: 10,
                        border: "1px solid var(--border-color, #334155)",
                        background: "var(--card-bg, #1e293b)",
                      }}>
                        <div style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                        }}>
                          <strong>{company.symbol}</strong>
                          <strong style={{
                            color: scoreColor,
                            fontSize: 22,
                          }}>
                            {health.score === null ? "N/A" : `${health.score}/100`}
                          </strong>
                        </div>
                        <div style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                          marginTop: 8,
                          marginBottom: 10,
                          fontSize: 12,
                        }}>
                          <strong style={{
                            color: company.financialHealthRank === 1
                              ? "#22c55e"
                              : "#94a3b8",
                          }}>
                            {company.financialHealthRank === null
                              ? "Unranked"
                              : `Rank #${company.financialHealthRank}`}
                            {company.financialHealthRank === 1 ? " ★ Top Score" : ""}
                          </strong>
                          <strong style={{
                            color: company.financialHealthCategory === "Strong"
                              ? "#22c55e"
                              : company.financialHealthCategory === "Moderate"
                                ? "#f59e0b"
                                : company.financialHealthCategory === "Weak"
                                  ? "#ef4444"
                                  : "#94a3b8",
                          }}>
                            {company.financialHealthCategory}
                          </strong>
                        </div>
                        <div style={{
                          marginTop: 8,
                          height: 7,
                          borderRadius: 10,
                          background: "#334155",
                          overflow: "hidden",
                        }}>
                          <div style={{
                            width: `${health.score ?? 0}%`,
                            height: "100%",
                            background: scoreColor,
                            borderRadius: 10,
                          }} />
                        </div>
                        <div style={{
                          marginTop: 12,
                          borderTop: "1px solid rgba(148,163,184,0.15)",
                          paddingTop: 10,
                        }}>
                          {health.indicators.map((indicator) => (
                            <div key={indicator.label} style={{
                              display: "flex",
                              justifyContent: "space-between",
                              gap: 8,
                              fontSize: 11,
                              marginBottom: 7,
                            }}>
                              <span style={{ color: "#94a3b8" }}>
                                {indicator.label}
                              </span>
                              <strong style={{
                                color: indicator.score === null
                                  ? "#64748b"
                                  : indicator.score >= 15
                                    ? "#22c55e"
                                    : indicator.score >= 10
                                      ? "#f59e0b"
                                      : "#ef4444",
                              }}>
                                {indicator.score === null
                                  ? "N/A"
                                  : `${indicator.score}/20`}
                              </strong>
                            </div>
                          ))}
                        </div>
                        <div style={{
                          marginTop: 8,
                          color: "#94a3b8",
                          fontSize: 11,
                        }}>
                          Data coverage: {health.coverage} indicators
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p style={{
                  color: "#94a3b8",
                  fontSize: 11,
                  marginTop: 10,
                }}>
                  Analytical score based on available financial indicators. Not an investment recommendation.
                </p>
                <details style={{
                  marginTop: 14,
                  padding: 14,
                  borderRadius: 8,
                  border: "1px solid var(--border-color, #334155)",
                  background: "var(--card-bg, #1e293b)",
                }}>
                  <summary style={{
                    cursor: "pointer",
                    fontWeight: 600,
                    fontSize: 13,
                  }}>
                    How is the Financial Health Score calculated?
                  </summary>
                  <div style={{
                    marginTop: 12,
                    fontSize: 12,
                    lineHeight: 1.7,
                    color: "#cbd5e1",
                  }}>
                    <p>Each indicator contributes up to 20 points. The final score is normalized to 100 using only indicators with available data.</p>
                    <strong>Growth and margin indicators</strong>
                    <ul style={{ paddingLeft: 20 }}>
                      <li>0 or negative: 0 points</li>
                      <li>Above 0% and below 5%: 5 points</li>
                      <li>5% to below 10%: 10 points</li>
                      <li>10% to below 20%: 15 points</li>
                      <li>20% or above: 20 points</li>
                    </ul>
                    <strong>Debt / Equity</strong>
                    <ul style={{ paddingLeft: 20 }}>
                      <li>Below 0: 0 points</li>
                      <li>0 to 0.25: 20 points</li>
                      <li>Above 0.25 to 0.5: 16 points</li>
                      <li>Above 0.5 to 1: 12 points</li>
                      <li>Above 1 to 2: 6 points</li>
                      <li>Above 2: 0 points</li>
                    </ul>
                    <strong>Important notes</strong>
                    <ul style={{ paddingLeft: 20 }}>
                      <li>Operating Cash Flow Margin = Operating Cash Flow / Revenue × 100.</li>
                      <li>Missing or invalid indicators are excluded, not treated as zero. Data coverage shows how many of the five indicators are available.</li>
                      <li>The final score is the average of available indicator scores, converted to a 100-point scale.</li>
                      <li>Categories: Strong (75–100), Moderate (50–74), Weak (0–49).</li>
                    </ul>
                    <p style={{ color: "#94a3b8", marginBottom: 0 }}>
                      This is a simplified analytical model, not a credit rating, financial audit, or investment recommendation.
                    </p>
                  </div>
                </details>
              </div>
              <div style={{
                marginBottom: 24,
              }}>
                <h3 style={{ marginBottom: 12 }}>Automated Comparison Insights</h3>
                <div style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                  gap: 12,
                }}>
                  {comparisonInsights.map((insight) => (
                    <div key={insight.key} style={{
                      padding: 14,
                      borderRadius: 9,
                      border: "1px solid var(--border-color, #334155)",
                      background: "var(--card-bg, #1e293b)",
                      minWidth: 0,
                    }}>
                      <div style={{
                        fontSize: 12,
                        color: "#94a3b8",
                        marginBottom: 9,
                      }}>
                        {insight.label}
                      </div>
                      {insight.value === null ? (
                        <strong style={{ color: "#64748b", fontSize: 13 }}>
                          Data unavailable
                        </strong>
                      ) : (
                        <>
                          <strong style={{
                            color: "#22c55e",
                            fontSize: 14,
                            display: "block",
                            overflowWrap: "anywhere",
                          }}>
                            {insight.companies.join(", ")}
                          </strong>
                          <div style={{
                            marginTop: 6,
                            fontSize: 12,
                            color: "#cbd5e1",
                          }}>
                            {formatNumber(insight.value)} {insight.unit}
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
                <p style={{
                  color: "#94a3b8",
                  fontSize: 11,
                  marginTop: 9,
                }}>
                  Winners are determined separately for each metric using available data. Tied companies are all shown. These comparisons are not investment recommendations.
                </p>
              </div>
              <div style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                gap: 18,
                marginBottom: 24,
              }}>
                {[
                  { label: "Revenue (₹ Crore)", key: "revenue", color: "#38bdf8" },
                  { label: "Net Profit (₹ Crore)", key: "netProfit", color: "#22c55e" },
                  { label: "EPS (₹ / Share)", key: "eps", color: "#a78bfa" },
                ].map((metric) => {
                  const chartData = comparisonCompanies.map((company) => {
                    const rawValue = company.financials?.[metric.key];
                    const value =
                      rawValue === null || rawValue === undefined || rawValue === ""
                        ? null
                        : Number(rawValue);

                    return {
                      symbol: company.symbol,
                      value: Number.isFinite(value) ? value : null,
                    };
                  });

                  return (
                    <div
                      key={metric.key}
                      style={{
                        background: "var(--card-bg, #1e293b)",
                        border: "1px solid var(--border-color, #334155)",
                        borderRadius: 10,
                        padding: 14,
                        minWidth: 0,
                      }}
                    >
                      <h4 style={{ margin: "0 0 14px", fontSize: 13 }}>
                        {metric.label}
                      </h4>

                      <ResponsiveContainer width="100%" height={230}>
                        <BarChart
                          data={chartData}
                          layout="vertical"
                          margin={{ top: 5, right: 15, left: 5, bottom: 5 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                          <XAxis
                            type="number"
                            tick={{ fill: "#94a3b8", fontSize: 10 }}
                          />
                          <YAxis
                            type="category"
                            dataKey="symbol"
                            tick={{ fill: "#94a3b8", fontSize: 11 }}
                            width={75}
                          />
                          <Tooltip
                            formatter={(value) =>
                              value == null
                                ? "N/A"
                                : Number(value).toLocaleString("en-IN", {
                                    maximumFractionDigits: 2,
                                  })
                            }
                          />
                          <Bar
                            dataKey="value"
                            name={metric.label}
                            fill={metric.color}
                            radius={[0, 5, 5, 0]}
                            maxBarSize={32}
                          >
                            <LabelList
                              dataKey="value"
                              position="right"
                              formatter={(value) =>
                                value == null
                                  ? ""
                                  : Number(value).toLocaleString("en-IN", {
                                      maximumFractionDigits: 2,
                                    })
                              }
                              style={{ fill: "#e2e8f0", fontSize: 10 }}
                            />
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  );
                })}
              </div>

              <table style={{
                width: "100%",
                minWidth: 550,
              borderCollapse: "collapse",
              fontSize: 12,
              textAlign: "left",
            }}>
              <thead>
                <tr>
                  <th style={{ padding: 10, borderBottom: "1px solid #334155" }}>
                    Financial Metric
                  </th>
                  {comparisonCompanies.map((company) => (
                    <th
                      key={company.symbol}
                      style={{ padding: 10, borderBottom: "1px solid #334155" }}
                    >
                      {company.symbol}
                      <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 3 }}>
                        {company.exchange}
                      </div>
                      <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 3 }}>
                        Period: {formatDate(company.financials?.periodEnd)}
                      </div>
                      <div style={{
                        fontSize: 10,
                        color: company.verificationStatus === "VERIFIED" ? "#22c55e" : "#f59e0b",
                        marginTop: 3,
                      }}>
                        {company.verificationStatus || "UNVERIFIED"}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {comparisonMetrics.map((metric) => {
                  const values = comparisonCompanies
                    .map((company) => company.financials?.[metric.key])
                    .filter((value) => value !== null && value !== undefined && value !== "")
                    .map(Number)
                    .filter(Number.isFinite);

                  const bestValue = values.length
                    ? metric.key === "debtToEquity"
                      ? Math.min(...values)
                      : Math.max(...values)
                    : null;

                  return (
                    <tr key={metric.key}>
                      <th style={{
                        padding: 10,
                        borderBottom: "1px solid rgba(148,163,184,0.12)",
                      }}>
                        {metric.label}
                      </th>
                      {comparisonCompanies.map((company) => {
                        const rawValue = company.financials?.[metric.key];
                        const numericValue = Number(rawValue);
                        const isBest =
                          rawValue !== null &&
                          rawValue !== undefined &&
                          rawValue !== "" &&
                          Number.isFinite(numericValue) &&
                          numericValue === bestValue;

                        return (
                          <td
                            key={company.symbol}
                            style={{
                              padding: 10,
                              borderBottom: "1px solid rgba(148,163,184,0.12)",
                              background: isBest ? "rgba(34,197,94,0.12)" : "transparent",
                              fontWeight: isBest ? 700 : 400,
                            }}
                          >
                            {metric.format(rawValue)}
                            {isBest ? " ★" : ""}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </>
          )}
          <p style={{ fontSize: 10, color: "#94a3b8", marginBottom: 0 }}>
            ★ Strongest available value in that metric. Lower Debt / Equity is preferred.
          </p>
        </div>
      )}

      {!loading && (() => {
        const min = String(appliedFilters.minKeyMetrics ?? "");
        const max = String(appliedFilters.maxKeyMetrics ?? "");
        const minCoverage = String(appliedFilters.minDataCoverage ?? "");

        let coverageLabel = "";

        if (min === "7" && max === "7") {
          coverageLabel = "Complete Data (7/7)";
        } else if (min === "6" && max === "6") {
          coverageLabel = "85–99% Coverage (6/7)";
        } else if (min === "0" && max === "5") {
          coverageLabel = "Below 85% Coverage (0–5/7)";
        } else if (min === "6" && max === "") {
          coverageLabel = "85% or Higher (6–7/7)";
        } else if (min === "5" && max === "5") {
          coverageLabel = "Medium Coverage (70–84%, 5/7)";
        } else if (min === "0" && max === "4") {
          coverageLabel = "Low Coverage (0–4/7)";
        } else if (min === "0" && max === "6") {
          coverageLabel = "Incomplete Data (0–6/7)";
        } else if (min !== "" || max !== "") {
          coverageLabel = `Custom Key Metrics Range (${min || "0"}–${max || "7"}/7)`;
        }

        if (minCoverage !== "") {
          const percentageLabel = {
            "70": "70% or Higher",
            "85": "85% or Higher",
            "100": "100% (Complete Data)",
          }[minCoverage] || `Custom Minimum ${minCoverage}%`;

          coverageLabel += `${coverageLabel ? " · " : ""}${percentageLabel}`;
        }

        if (!coverageLabel) return null;

        return (
          <div style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
            marginBottom: 12,
            fontSize: 11,
            color: "#94a3b8",
          }}>
            <span>Active Coverage Filter:</span>
            <span style={{
              padding: "5px 9px",
              borderRadius: 6,
              border: "1px solid #38bdf855",
              background: "#38bdf80d",
              color: "#38bdf8",
              fontWeight: 600,
            }}>
              {coverageLabel}
            </span>
          </div>
        );
      })()}
      {!loading && results.length > 0 && (() => {
        const coverageStats = results.reduce((stats, item) => {
          const count = getKeyMetricsCount(item.financials);
          const percentage = (count / 7) * 100;

          stats.totalCoverage += percentage;

          if (count === 7) stats.complete += 1;
          if (percentage >= 85) stats.highCoverage += 1;
          if (count < 7) stats.incomplete += 1;
          if (percentage < 70) stats.lowCoverage += 1;

          return stats;
        }, {
          totalCoverage: 0,
          complete: 0,
          highCoverage: 0,
          incomplete: 0,
          lowCoverage: 0,
        });

        const averageCoverage = coverageStats.totalCoverage / results.length;
        const highCoverage = results.filter((item) =>
          getKeyMetricsCount(item.financials) === 6
        ).length;
        const mediumCoverage = results.filter((item) =>
          getKeyMetricsCount(item.financials) === 5
        ).length;

        const distribution = [
          { label: "Complete (100%)", count: coverageStats.complete, color: "#22c55e" },
          { label: "85–99%", count: highCoverage, color: "#a78bfa" },
          { label: "Medium (70–84%)", count: mediumCoverage, color: "#f59e0b" },
          { label: "Low (Below 70%)", count: coverageStats.lowCoverage, color: "#ef4444" },
        ];

        const classificationStats = results.reduce((stats, item) => {
          const count = getKeyMetricsCount(item.financials);

          if (count === 7) stats.excellent += 1;
          else if (count >= 5) stats.good += 1;
          else if (count >= 3) stats.moderate += 1;
          else stats.low += 1;

          return stats;
        }, {
          excellent: 0,
          good: 0,
          moderate: 0,
          low: 0,
        });

        const classificationCards = [
          { label: "Excellent", count: classificationStats.excellent, color: "#22c55e", range: "7/7 metrics" },
          { label: "Good", count: classificationStats.good, color: "#38bdf8", range: "5–6/7 metrics" },
          { label: "Moderate", count: classificationStats.moderate, color: "#f59e0b", range: "3–4/7 metrics" },
          { label: "Low", count: classificationStats.low, color: "#f87171", range: "0–2/7 metrics" },
        ];
        const summaryCards = [
          { label: "Average Coverage", value: `${averageCoverage.toFixed(1)}%`, color: "#38bdf8", description: "Across displayed companies" },
          { label: "Complete Data", value: coverageStats.complete, color: "#22c55e", description: "All 7 metrics available" },
          { label: "85% or Higher", value: coverageStats.highCoverage, color: "#a78bfa", description: "At least 6 of 7 metrics" },
          { label: "Incomplete Data", value: coverageStats.incomplete, color: "#f59e0b", description: "At least 1 metric missing" },
          { label: "Low Coverage", value: coverageStats.lowCoverage, color: "#ef4444", description: "Below 70% (0–4 of 7 metrics)" },
        ];

        return (
          <>
          <div style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            marginBottom: 14,
          }}>
            {summaryCards.map((card) => {
              const isClickable = card.label !== "Average Coverage";

              return (
              <div
                key={card.label}
                role={isClickable ? "button" : undefined}
                tabIndex={isClickable ? 0 : undefined}
                onClick={isClickable ? () => {
                  if (card.label === "Complete Data") {
                    applyCoverageRange("Complete (100%)");
                  } else if (card.label === "85% or Higher") {
                    const nextFilters = {
                      ...filters,
                      minKeyMetrics: "6",
                      maxKeyMetrics: "",
                      minDataCoverage: "",
                      minDataQualityScore: "",
                    };
                    setFilters(nextFilters);
                    loadScreener(nextFilters);
                  } else if (card.label === "Incomplete Data") {
                    const nextFilters = {
                      ...filters,
                      minKeyMetrics: "0",
                      maxKeyMetrics: "6",
                      minDataCoverage: "",
                      minDataQualityScore: "",
                    };
                    setFilters(nextFilters);
                    loadScreener(nextFilters);
                  } else if (card.label === "Low Coverage") {
                    const nextFilters = {
                      ...filters,
                      minKeyMetrics: "0",
                      maxKeyMetrics: "4",
                      minDataCoverage: "",
                      minDataQualityScore: "",
                    };
                    setFilters(nextFilters);
                    loadScreener(nextFilters);
                  }
                } : undefined}
                onKeyDown={isClickable ? (event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    event.currentTarget.click();
                  }
                } : undefined}
                style={{
                  flex: "1 1 150px",
                  padding: "12px 14px",
                  border: `1px solid ${card.color}55`,
                  borderRadius: 9,
                  background: `${card.color}0d`,
                  cursor: isClickable ? "pointer" : "default",
                }}
              >
                <div style={{ fontSize: 11, color: "#94a3b8" }}>
                  {card.label}
                </div>
                <div style={{
                  fontSize: 22,
                  fontWeight: 700,
                  color: card.color,
                  margin: "4px 0",
                }}>
                  {card.value}
                </div>
                <div style={{ fontSize: 10, color: "#94a3b8" }}>
                  {card.description}
                </div>
              </div>
              );
            })}
          </div>
          <div style={{
            padding: "12px 14px",
            marginBottom: 14,
            border: "1px solid var(--border-color, #334155)",
            borderRadius: 9,
          }}>
            <div style={{
              fontSize: 12,
              fontWeight: 600,
              color: "#cbd5e1",
              marginBottom: 10,
            }}>
              Data Quality Summary
            </div>
            <div style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 10,
            }}>
              {classificationCards.map((card) => (
                <button
                  type="button"
                  key={card.label}
                  onClick={() => {
                    const ranges = {
                      Excellent: ["7", "7"],
                      Good: ["5", "6"],
                      Moderate: ["3", "4"],
                      Low: ["0", "2"],
                    };

                    const range = ranges[card.label];
                    if (!range) return;

                    const nextFilters = {
                      ...filters,
                      minKeyMetrics: range[0],
                      maxKeyMetrics: range[1],
                      minDataCoverage: "",
                      missingMetric: "",
                    };

                    setFilters(nextFilters);
                    loadScreener(nextFilters);
                  }}
                  style={{
                    flex: "1 1 130px",
                    padding: "10px 12px",
                    border: `1px solid ${card.color}55`,
                    borderRadius: 8,
                    background: `${card.color}0d`,
                  }}
                >
                  <div style={{
                    fontSize: 11,
                    color: "#94a3b8",
                  }}>
                    {card.label}
                  </div>
                  <div style={{
                    fontSize: 22,
                    fontWeight: 700,
                    color: card.color,
                    margin: "4px 0",
                  }}>
                    {card.count}
                  </div>
                  <div style={{
                    fontSize: 10,
                    color: "#94a3b8",
                  }}>
                    {card.range}
                  </div>
                </button>
              ))}
            </div>
            <p style={{
              color: "#94a3b8",
              fontSize: 10,
              margin: "10px 0 0",
            }}>
              Classification reflects financial data completeness, not investment quality.
              Counts update with the displayed Screener results.
            </p>
          </div>
          <div style={{
            padding: "12px 14px",
            marginBottom: 14,
            border: "1px solid var(--border-color, #334155)",
            borderRadius: 9,
          }}>
            <div style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              marginBottom: 10,
            }}>
              <div style={{
                fontSize: 12,
                fontWeight: 600,
                color: "#cbd5e1",
              }}>
                Data Coverage Distribution
              </div>
              <button
                type="button"
                onClick={clearCoverageFilters}
                title="Clear coverage filters while keeping other filters"
                style={{
                  fontSize: 10,
                  color: "#38bdf8",
                  background: "transparent",
                  border: "1px solid #38bdf855",
                  borderRadius: 6,
                  padding: "5px 9px",
                  cursor: "pointer",
                }}
              >
                Clear Coverage Filter
              </button>
            </div>
            <div style={{
              display: "flex",
              width: "100%",
              height: 12,
              overflow: "hidden",
              borderRadius: 20,
              background: "#334155",
            }}>
              {distribution.map((item) => (
                item.count > 0 && (
                  <button
                    type="button"
                    key={item.label}
                    onClick={() => applyCoverageRange(item.label)}
                    title={`Show ${item.count} companies: ${item.label}`}
                    aria-label={`Filter by ${item.label} coverage`}
                    style={{
                      flex: `0 0 ${(item.count / results.length) * 100}%`,
                      height: "12px",
                      padding: 0,
                      border: "none",
                      borderRadius: 0,
                      background: item.color,
                      cursor: "pointer",
                    }}
                  />
                )
              ))}
            </div>
            <div style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 14,
              marginTop: 10,
            }}>
              {distribution.map((item) => (
                <button
                  type="button"
                  key={item.label}
                  onClick={() => applyCoverageRange(item.label)}
                  title={`Show companies in ${item.label} coverage range`}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 11,
                    color: "#94a3b8",
                    background: "transparent",
                    border: "none",
                    padding: 0,
                    cursor: "pointer",
                  }}
                >
                  <span style={{
                    width: 8,
                    height: 8,
                    borderRadius: "50%",
                    background: item.color,
                  }} />
                  {item.label}: <strong style={{ color: "#e2e8f0" }}>{item.count}</strong>
                </button>
              ))}
            </div>
          </div>
          <div style={{
            padding: "12px 14px",
            marginBottom: 14,
            border: "1px solid var(--border-color, #334155)",
            borderRadius: 9,
          }}>
            <div style={{
              fontSize: 12,
              fontWeight: 600,
              color: "#cbd5e1",
              marginBottom: 10,
            }}>
              Missing Metrics Breakdown
            </div>
            {[
              { key: "revenue", label: "Revenue" },
              { key: "netProfit", label: "Net Profit" },
              { key: "profitMargin", label: "Profit Margin" },
              { key: "roe", label: "ROE" },
              { key: "eps", label: "EPS" },
              { key: "debtToEquity", label: "Debt / Equity" },
              { key: "operatingCashFlow", label: "Operating Cash Flow" },
            ].map((metric) => {
              const missingCount = results.filter((item) => {
                const value = item.financials?.[metric.key];
                return value === null ||
                  value === undefined ||
                  value === "" ||
                  !Number.isFinite(Number(value));
              }).length;

              const missingPercentage = (missingCount / results.length) * 100;

              return (
                <button
                  key={metric.key}
                  type="button"
                  disabled={missingCount === 0}
                  onClick={() => applyMissingMetricFilter(metric.key)}
                  title={missingCount > 0 ? `Show companies missing ${metric.label}` : `No companies are missing ${metric.label}`}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "130px 1fr 75px",
                    alignItems: "center",
                    gap: 10,
                    marginBottom: 9,
                    fontSize: 11,
                    width: "100%",
                    padding: "5px 6px",
                    textAlign: "left",
                    border: "none",
                    borderRadius: 6,
                    background: "transparent",
                    cursor: missingCount > 0 ? "pointer" : "default",
                    opacity: missingCount > 0 ? 1 : 0.65,
                  }}
                >
                  <span style={{ color: "#cbd5e1" }}>{metric.label}</span>
                  <div style={{
                    height: 7,
                    background: "#334155",
                    borderRadius: 10,
                    overflow: "hidden",
                  }}>
                    <div style={{
                      width: `${missingPercentage}%`,
                      height: "100%",
                      background: missingCount === 0 ? "#22c55e" : "#f59e0b",
                      borderRadius: 10,
                    }} />
                  </div>
                  <span style={{
                    color: missingCount === 0 ? "#22c55e" : "#fbbf24",
                    textAlign: "right",
                  }}>
                    {missingCount} / {results.length} missing
                  </span>
                </button>
              );
            })}
            <p style={{
              fontSize: 10,
              color: "#94a3b8",
              margin: "8px 0 0",
            }}>
              Counts reflect the companies currently displayed after applying Screener filters.
            </p>
          </div>

          <div style={{
            padding: "12px 14px",
            marginBottom: 14,
            border: "1px solid var(--border-color, #334155)",
            borderRadius: 9,
          }}>
            <div style={{
              fontSize: 12,
              fontWeight: 600,
              color: "#cbd5e1",
              marginBottom: 10,
            }}>
              Data Enrichment Priority
            </div>
            {[
              { key: "revenue", label: "Revenue" },
              { key: "netProfit", label: "Net Profit" },
              { key: "profitMargin", label: "Profit Margin" },
              { key: "roe", label: "ROE" },
              { key: "eps", label: "EPS" },
              { key: "debtToEquity", label: "Debt / Equity" },
              { key: "operatingCashFlow", label: "Operating Cash Flow" },
            ]
              .map((metric) => ({
                ...metric,
                missingCount: results.filter((item) => {
                  const value = item.financials?.[metric.key];
                  return value === null ||
                    value === undefined ||
                    value === "" ||
                    !Number.isFinite(Number(value));
                }).length,
              }))
              .filter((metric) => metric.missingCount > 0)
              .sort((a, b) => b.missingCount - a.missingCount)
              .map((metric, index) => (
                <button
                  key={metric.key}
                  type="button"
                  onClick={() => applyMissingMetricFilter(metric.key)}
                  title={`Show companies missing ${metric.label}`}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    padding: "7px 6px",
                    width: "100%",
                    border: "none",
                    borderBottom: index === 0 ? "none" : "1px solid #334155",
                    borderRadius: 6,
                    background: "transparent",
                    fontSize: 11,
                    textAlign: "left",
                    cursor: "pointer",
                  }}
                >
                  <span style={{ color: "#cbd5e1" }}>
                    {index + 1}. {metric.label}
                  </span>
                  <span style={{
                    color: "#fbbf24",
                    fontWeight: 600,
                    whiteSpace: "nowrap",
                  }}>
                    {metric.missingCount} {metric.missingCount === 1 ? "company" : "companies"}
                  </span>
                </button>
              ))}
            {results.every((item) =>
              [
                "revenue",
                "netProfit",
                "profitMargin",
                "roe",
                "eps",
                "debtToEquity",
                "operatingCashFlow",
              ].every((key) => {
                const value = item.financials?.[key];
                return value !== null &&
                  value !== undefined &&
                  value !== "" &&
                  Number.isFinite(Number(value));
              })
            ) && (
              <p style={{
                color: "#22c55e",
                fontSize: 11,
                margin: 0,
              }}>
                All seven key metrics are available for the displayed companies.
              </p>
            )}
            <p style={{
              color: "#94a3b8",
              fontSize: 10,
              margin: "8px 0 0",
            }}>
              Higher counts indicate where financial data enrichment may have the greatest impact.
            </p>
          </div>
          </>
        );
      })()}
      {!loading && results.length > 0 && (
        <div style={{
          margin: "0 0 12px",
          padding: "10px 12px",
          borderRadius: 8,
          border: "1px solid #38bdf833",
          background: "#38bdf80d",
          color: "#cbd5e1",
          fontSize: 11,
          lineHeight: 1.6,
        }}>
          {results.length === 0
            ? "No companies currently match the Screener filters. Try clearing or adjusting your filters."
            : (() => {
                const lowCoverageCount = results.filter(
                  (item) => getKeyMetricsCount(item.financials) <= 4
                ).length;

                return lowCoverageCount === 0
                  ? "Data Quality Insight: No low-coverage companies in the displayed results. Every displayed company has at least 5 of 7 key metrics available."
                  : `Data Quality Insight: ${lowCoverageCount} of ${results.length} displayed companies have fewer than 5 of 7 key metrics. Their financial data may need further enrichment.`;
              })()}
        </div>
      )}
      {!loading && results.length > 0 && (
        <p style={{
          fontSize: 11,
          color: "#94a3b8",
          margin: "0 0 10px 2px",
          lineHeight: 1.5,
        }}>
          Key Metrics Coverage shows how many of 7 financial metrics are available for a company.
          For example, 5 / 7 means 5 metrics have data. It measures data availability, not investment quality.
        </p>
      )}
      {!loading && results.length > 0 && (
        <div style={{
          overflowX: "auto",
          border: "1px solid var(--border-color, #334155)",
          borderRadius: 10,
        }}>
          <table style={{
            width: "100%",
            minWidth: 1150,
            borderCollapse: "collapse",
            fontSize: 12,
            textAlign: "left",
          }}>
            <thead>
              <tr>
                <th style={{ padding: 12, color: "#94a3b8" }}>
                  Compare
                </th>
                {columns.map((column) => (
                  <th
                    key={column.label}
                    onClick={() => {
                      const keys = {
                        Company: "symbol",
                        Sector: "sector",
                        Exchange: "exchange",
                        "Key Metrics Coverage": "keyMetrics", "Data Coverage (%)": "keyMetrics", "Data Quality Classification": "keyMetrics", "Data Quality Score (0–100)": "dataQualityScore", "Financial Health Score (0–100)": "financialHealthScore", "Health Category": "financialHealthScore", "Health Data Coverage": "financialHealthCoverage",
                        Revenue: "revenue",
                        "Revenue Growth": "revenueGrowth",
                        "Net Profit": "netProfit",
                        "Profit Growth": "profitGrowth",
                        "Profit Trend": "profitTrend",
                        "Profit Margin": "profitMargin",
                        ROE: "roe",
                        EPS: "eps",
                        "Debt / Equity": "debtToEquity",
                        "Operating Cash Flow": "operatingCashFlow",
                      };

                      const key = keys[column.label];

                      setSortConfig((current) => ({
                        key,
                        direction:
                          current.key === key && current.direction === "asc"
                            ? "desc"
                            : "asc",
                      }));
                    }}
                    title="Click to sort"
                    style={{
                      padding: 12,
                      whiteSpace: "nowrap",
                      color: "#94a3b8",
                      borderBottom: "1px solid #334155",
                    }}
                  >
                    {column.label} {sortConfig.key === ({ Company: "symbol", Sector: "sector", Exchange: "exchange", "Key Metrics Coverage": "keyMetrics", "Data Coverage (%)": "keyMetrics", "Data Quality Classification": "keyMetrics", "Data Quality Score (0–100)": "dataQualityScore", "Financial Health Score (0–100)": "financialHealthScore", "Health Category": "financialHealthScore", "Health Data Coverage": "financialHealthCoverage", Revenue: "revenue", "Revenue Growth": "revenueGrowth", "Net Profit": "netProfit", "Profit Growth": "profitGrowth", "Profit Trend": "profitTrend", "Profit Margin": "profitMargin", ROE: "roe", EPS: "eps", "Debt / Equity": "debtToEquity", "Operating Cash Flow": "operatingCashFlow" })[column.label] ? (sortConfig.direction === "asc" ? "↑" : "↓") : "↕"}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {paginatedResults.map((item) => (
                <tr key={`${item.exchange}-${item.symbol}`}>
                  <td style={{
                    padding: 12,
                    borderBottom: "1px solid rgba(148, 163, 184, 0.12)",
                    textAlign: "center",
                  }}>
                    <input
                      type="checkbox"
                      checked={selectedCompanies.includes(item.symbol)}
                      disabled={
                        selectedCompanies.length >= 3 &&
                        !selectedCompanies.includes(item.symbol)
                      }
                      onChange={() => toggleCompanySelection(item.symbol)}
                      aria-label={`Compare ${item.symbol}`}
                    />
                  </td>
                  {columns.map((column) => (
                    <td
                      key={column.label}
                      style={{
                        padding: 12,
                        borderBottom: "1px solid rgba(148, 163, 184, 0.12)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {column.render(item)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {results.length > 0 && (
        <div style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          marginTop: 18,
          padding: 12,
          border: "1px solid var(--border-color, #334155)",
          borderRadius: 10,
        }}>
          <span style={{ fontSize: 12, color: "#94a3b8" }}>
            Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, sortedResults.length)} of {sortedResults.length} results
          </span>

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <label style={{ fontSize: 12, color: "#94a3b8" }}>
              Rows:
              <select
                value={pageSize}
                onChange={(event) => {
                  setPageSize(Number(event.target.value));
                  setCurrentPage(1);
                }}
                style={{
                  marginLeft: 6,
                  padding: "6px 8px",
                  borderRadius: 6,
                  background: "var(--card-bg, #1e293b)",
                  color: "inherit",
                  border: "1px solid var(--border-color, #334155)",
                }}
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
            </label>

            <button
              type="button"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
            >
              Previous
            </button>

            <span style={{ fontSize: 12, color: "#94a3b8" }}>
              Page {currentPage} of {totalPages}
            </span>

            <button
              type="button"
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
            >
              Next
            </button>
          </div>
        </div>
      )}
      <p className="data-status" style={{ marginTop: 14 }}>
        Financial values use the database reporting unit. Growth is shown only
        when a comparable previous annual statement is available. N/A means
        the value is unavailable, not zero.
      </p>

      {results.length > 0 && (
        <div style={{ marginTop: 8, fontSize: 11, color: "#94a3b8" }}>
          Latest statement period: {formatDate(results[0].financials.periodEnd)}
          {" · "}Reporting basis: Consolidated
          {" · "}Verification: Verified
        </div>
      )}
    </section>
  );
}
