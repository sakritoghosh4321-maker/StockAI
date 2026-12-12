const express = require("express");
const pool = require("./db");

const router = express.Router();

function toNumber(value) {
    if (value === null || value === undefined || value === "") {
        return null;
    }

    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function round(value) {
    return Number.isFinite(value)
        ? Number(value.toFixed(2))
        : null;
}

function getYear(value) {
    const date = new Date(value);

    return Number.isNaN(date.getTime())
        ? null
        : date.getUTCFullYear();
}

function calculateGrowth(currentValue, previousValue) {
    const current = toNumber(currentValue);
    const previous = toNumber(previousValue);

    if (current === null || previous === null || previous <= 0) {
        return null;
    }

    return round(((current - previous) / previous) * 100);
}

function classifyProfitTrend(currentValue, previousValue) {
    const current = toNumber(currentValue);
    const previous = toNumber(previousValue);

    if (current === null || previous === null) {
        return "No Comparable Data";
    }

    if (previous <= 0 && current > 0) {
        return "Turned Profitable";
    }

    if (previous > 0 && current <= 0) {
        return "Moved to Loss";
    }

    if (previous < 0 && current < 0) {
        return "Continued Loss";
    }

    if (current > previous) {
        return "Growing Profit";
    }

    if (current < previous) {
        return "Declining Profit";
    }

    return "Stable Profit";
}

function readNumberFilter(value, name, res) {
    if (value === undefined || value === "") {
        return undefined;
    }

    const number = Number(value);

    if (!Number.isFinite(number)) {
        res.status(400).json({
            status: "error",
            message: `Invalid numeric filter: ${name}.`
        });

        return null;
    }

    return number;
}

router.get("/", async (req, res) => {
    try {
        const exchange = String(req.query.exchange || "NSE")
            .trim()
            .toUpperCase();

        const search = String(req.query.search || "").trim();
        const sector = String(req.query.sector || "").trim();
        const profitTrend = String(req.query.profitTrend || "").trim();

        if (!["NSE", "BSE", "ALL"].includes(exchange)) {
            return res.status(400).json({
                status: "error",
                message: "Exchange must be NSE, BSE or ALL."
            });
        }

        const filterNames = [
            "minRevenueGrowth",
            "maxRevenueGrowth",
            "minProfitGrowth",
            "maxProfitGrowth",
            "minProfitMargin",
            "maxDebtToEquity",
            "minEps",
            "minROE",
            "minKeyMetrics",
            "maxKeyMetrics",
            "minDataCoverage"
        ];

        const filters = {};

        for (const name of filterNames) {
            filters[name] = readNumberFilter(
                req.query[name],
                name,
                res
            );

            if (filters[name] === null) {
                return;
            }
        }

        const allowedMissingMetrics = [
            "revenue",
            "netProfit",
            "profitMargin",
            "roe",
            "eps",
            "debtToEquity",
            "operatingCashFlow",
        ];

        if (req.query.missingMetric !== undefined) {
            if (
                typeof req.query.missingMetric !== "string" ||
                !allowedMissingMetrics.includes(req.query.missingMetric)
            ) {
                return res.status(400).json({
                    status: "error",
                    message: "Invalid missingMetric value."
                });
            }

            filters.missingMetric = req.query.missingMetric;
        }

        if (
            filters.minKeyMetrics !== undefined &&
            (
                !Number.isInteger(filters.minKeyMetrics) ||
                filters.minKeyMetrics < 0 ||
                filters.minKeyMetrics > 7
            )
        ) {
            return res.status(400).json({
                status: "error",
                message: "Minimum Key Metrics must be a whole number from 0 to 7."
            });
        }
        if (
            filters.maxKeyMetrics !== undefined &&
            (
                !Number.isInteger(filters.maxKeyMetrics) ||
                filters.maxKeyMetrics < 0 ||
                filters.maxKeyMetrics > 7
            )
        ) {
            return res.status(400).json({
                status: "error",
                message: "Maximum Key Metrics must be a whole number from 0 to 7."
            });
        }

        if (
            filters.minDataCoverage !== undefined &&
            (
                !Number.isInteger(filters.minDataCoverage) ||
                filters.minDataCoverage < 0 ||
                filters.minDataCoverage > 100
            )
        ) {
            return res.status(400).json({
                status: "error",
                message: "Minimum Data Coverage must be a whole number from 0 to 100."
            });
        }

        if (
            filters.minKeyMetrics !== undefined &&
            filters.maxKeyMetrics !== undefined &&
            filters.minKeyMetrics > filters.maxKeyMetrics
        ) {
            return res.status(400).json({
                status: "error",
                message: "Minimum Key Metrics cannot exceed Maximum Key Metrics."
            });
        }

        const listingConditions = [
            "listing_status = 'ACTIVE'"
        ];

        const listingParams = [];

        if (exchange !== "ALL") {
            listingConditions.push("exchange = ?");
            listingParams.push(exchange);
        }

        if (search) {
            listingConditions.push(
                "(company_name LIKE ? OR symbol LIKE ?)"
            );

            listingParams.push(`%${search}%`, `%${search}%`);
        }

        if (sector) {
            listingConditions.push("sector = ?");
            listingParams.push(sector);
        }

        const [listings] = await pool.execute(
            `SELECT
                company_name AS name,
                symbol,
                sector,
                exchange,
                isin
             FROM exchange_directory
             WHERE ${listingConditions.join(" AND ")}
             ORDER BY company_name ASC
             LIMIT 5000`,
            listingParams
        );

        const symbols = [
            ...new Set(listings.map(item => item.symbol).filter(Boolean))
        ];

        if (!symbols.length) {
            return res.json({
                status: "success",
                dataStatus: "VERIFIED FUNDAMENTALS ONLY",
                exchange,
                total: 0,
                eligibleCompanies: 0,
                filters,
                results: []
            });
        }

        const placeholders = symbols.map(() => "?").join(",");

        const [financialRows] = await pool.execute(
            `SELECT
                symbol,
                period_end AS periodEnd,
                reporting_basis AS reportingBasis,
                currency,
                amount_unit AS amountUnit,
                revenue,
                net_profit AS netProfit,
                eps,
                total_assets AS totalAssets,
                total_debt AS totalDebt,
                shareholders_equity AS shareholdersEquity,
                operating_cash_flow AS operatingCashFlow,
                source_name AS sourceName,
                source_url AS sourceUrl
             FROM company_fundamentals
             WHERE verification_status = 'VERIFIED'
               AND period_type = 'ANNUAL'
               AND reporting_basis = 'CONSOLIDATED'
               AND symbol IN (${placeholders})
             ORDER BY symbol ASC, period_end DESC`,
            symbols
        );

        const financialBySymbol = new Map();

        for (const row of financialRows) {
            if (!financialBySymbol.has(row.symbol)) {
                financialBySymbol.set(row.symbol, []);
            }

            financialBySymbol.get(row.symbol).push(row);
        }

        const results = [];

        for (const listing of listings) {
            const rows = financialBySymbol.get(listing.symbol);

            if (!rows || !rows.length) {
                continue;
            }

            const latest = rows[0];

            const latestYear = getYear(latest.periodEnd);

            const previous = rows.find(row => {
                return (
                    latestYear !== null &&
                    getYear(row.periodEnd) === latestYear - 1 &&
                    row.reportingBasis === latest.reportingBasis &&
                    row.currency === latest.currency &&
                    row.amountUnit === latest.amountUnit
                );
            });

            const revenue = toNumber(latest.revenue);
            const netProfit = toNumber(latest.netProfit);
            const totalDebt = toNumber(latest.totalDebt);
            const shareholdersEquity = toNumber(
                latest.shareholdersEquity
            );

            const profitMargin =
                revenue !== null &&
                revenue > 0 &&
                netProfit !== null
                    ? round((netProfit / revenue) * 100)
                    : null;

            const debtToEquity =
                totalDebt !== null &&
                shareholdersEquity !== null &&
                shareholdersEquity > 0
                    ? round(totalDebt / shareholdersEquity)
                    : null;

            const revenueGrowth = previous
                ? calculateGrowth(latest.revenue, previous.revenue)
                : null;

            const profitGrowth = previous
                ? calculateGrowth(latest.netProfit, previous.netProfit)
                : null;

            const previousShareholdersEquity = previous
                ? toNumber(previous.shareholdersEquity)
                : null;

            const averageEquity =
                shareholdersEquity !== null &&
                shareholdersEquity > 0 &&
                previousShareholdersEquity !== null &&
                previousShareholdersEquity > 0
                    ? (shareholdersEquity + previousShareholdersEquity) / 2
                    : null;

            const roe =
                netProfit !== null &&
                averageEquity !== null
                    ? round((netProfit / averageEquity) * 100)
                    : null;

            results.push({
                name: listing.name,
                symbol: listing.symbol,
                sector: listing.sector,
                exchange: listing.exchange,
                isin: listing.isin,

                verificationStatus: "VERIFIED",

                financials: {
                    periodEnd: latest.periodEnd,
                    reportingBasis: latest.reportingBasis,
                    currency: latest.currency,
                    amountUnit: latest.amountUnit,
                    revenue,
                    revenueGrowth,
                    netProfit,
                    profitGrowth,
                    profitTrend: previous
                        ? classifyProfitTrend(latest.netProfit, previous.netProfit)
                        : "No Comparable Data",
                    previousNetProfit: previous
                        ? toNumber(previous.netProfit)
                        : null,
                    eps: toNumber(latest.eps),
                    profitMargin,
                    totalAssets: toNumber(latest.totalAssets),
                    totalDebt,
                    shareholdersEquity,
                    previousShareholdersEquity,
                    roe,
                    debtToEquity,
                    operatingCashFlow: toNumber(
                        latest.operatingCashFlow
                    )
                },

                previousPeriodAvailable: Boolean(previous),

                source: {
                    name: latest.sourceName,
                    url: latest.sourceUrl
                }
            });
        }

        const matches = results.filter(item => {
            const data = item.financials;

            if (
                filters.minRevenueGrowth !== undefined &&
                (data.revenueGrowth === null ||
                    data.revenueGrowth < filters.minRevenueGrowth)
            ) return false;

            if (
                filters.maxRevenueGrowth !== undefined &&
                (data.revenueGrowth === null ||
                    data.revenueGrowth > filters.maxRevenueGrowth)
            ) return false;

            if (
                filters.minProfitGrowth !== undefined &&
                (data.profitGrowth === null ||
                    data.profitGrowth < filters.minProfitGrowth)
            ) return false;

            if (
                filters.maxProfitGrowth !== undefined &&
                (data.profitGrowth === null ||
                    data.profitGrowth > filters.maxProfitGrowth)
            ) return false;

            if (
                filters.minProfitMargin !== undefined &&
                (data.profitMargin === null ||
                    data.profitMargin < filters.minProfitMargin)
            ) return false;

            if (
                filters.maxDebtToEquity !== undefined &&
                (data.debtToEquity === null ||
                    data.debtToEquity > filters.maxDebtToEquity)
            ) return false;

            if (
                filters.minEps !== undefined &&
                (data.eps === null || data.eps < filters.minEps)
            ) return false;

            if (
                filters.minROE !== undefined &&
                (data.roe === null || data.roe === undefined ||
                    data.roe < filters.minROE)
            ) return false;

            if (filters.minKeyMetrics !== undefined || filters.maxKeyMetrics !== undefined || filters.minDataCoverage !== undefined || filters.missingMetric !== undefined) {
                const metrics = [
                    data.revenue,
                    data.netProfit,
                    data.profitMargin,
                    data.roe,
                    data.eps,
                    data.debtToEquity,
                    data.operatingCashFlow,
                ];

                const availableMetrics = metrics.filter(
                    value => value !== null &&
                        value !== undefined &&
                        value !== "" &&
                        Number.isFinite(Number(value))
                ).length;

                if (filters.missingMetric !== undefined) {
                    const metricValues = {
                        revenue: data.revenue,
                        netProfit: data.netProfit,
                        profitMargin: data.profitMargin,
                        roe: data.roe,
                        eps: data.eps,
                        debtToEquity: data.debtToEquity,
                        operatingCashFlow: data.operatingCashFlow,
                    };

                    const value = metricValues[filters.missingMetric];
                    const isMissing = value === null ||
                        value === undefined ||
                        value === "" ||
                        !Number.isFinite(Number(value));

                    if (!isMissing) return false;
                }

                if (
                    filters.minKeyMetrics !== undefined &&
                    availableMetrics < filters.minKeyMetrics
                ) return false;

                if (
                    filters.maxKeyMetrics !== undefined &&
                    availableMetrics > filters.maxKeyMetrics
                ) return false;

                if (
                    filters.minDataCoverage !== undefined &&
                    (availableMetrics / 7) * 100 < filters.minDataCoverage
                ) return false;
            }

            if (
                profitTrend &&
                data.profitTrend !== profitTrend
            ) return false;

            return true;
        });

        const uniqueMatches = new Map();

        for (const item of matches) {
            const existing = uniqueMatches.get(item.symbol);

            if (
                !existing ||
                (
                    exchange === "ALL" &&
                    item.exchange === "NSE" &&
                    existing.exchange !== "NSE"
                )
            ) {
                uniqueMatches.set(item.symbol, item);
            }
        }

        const deduplicatedMatches = [...uniqueMatches.values()];

        return res.json({
            status: "success",
            dataStatus: "VERIFIED ANNUAL FUNDAMENTALS",
            note: "Only verified annual financial statements are included. Missing values are not treated as zero.",
            exchange,
            total: deduplicatedMatches.length,
            eligibleCompanies: new Set(
                results.map(item => item.symbol).filter(Boolean)
            ).size,
            filters,
            results: deduplicatedMatches
        });

    } catch (error) {
        console.error("Stock Screener API Error:", error.message);

        return res.status(500).json({
            status: "error",
            message: "Unable to retrieve verified stock screener data."
        });
    }
});

module.exports = router;
