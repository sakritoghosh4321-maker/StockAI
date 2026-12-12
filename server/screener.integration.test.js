const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const listings = [
    { name: "Company Five", symbol: "FIVE", sector: "Technology", exchange: "NSE", isin: "IN0000000001" },
    { name: "Company Six", symbol: "SIX", sector: "Technology", exchange: "NSE", isin: "IN0000000002" },
    { name: "Company Seven", symbol: "SEVEN", sector: "Technology", exchange: "NSE", isin: "IN0000000003" },
    { name: "Company Five BSE", symbol: "FIVE", sector: "Technology", exchange: "BSE", isin: "IN0000000001" },
    { name: "Company Six BSE", symbol: "SIX", sector: "Technology", exchange: "BSE", isin: "IN0000000002" },
    { name: "Company Seven BSE", symbol: "SEVEN", sector: "Technology", exchange: "BSE", isin: "IN0000000003" }
];

function financialRow(symbol, year, values) {
    return {
        symbol,
        periodEnd: `${year}-03-31`,
        reportingBasis: "CONSOLIDATED",
        currency: "INR",
        amountUnit: "INR_CRORE",
        revenue: Object.hasOwn(values, "revenue") ? values.revenue : 100,
        netProfit: Object.hasOwn(values, "netProfit") ? values.netProfit : 10,
        eps: Object.hasOwn(values, "eps") ? values.eps : 5,
        totalAssets: 200,
        totalDebt: Object.hasOwn(values, "totalDebt") ? values.totalDebt : 20,
        shareholdersEquity: Object.hasOwn(values, "shareholdersEquity") ? values.shareholdersEquity : 100,
        operatingCashFlow: Object.hasOwn(values, "operatingCashFlow") ? values.operatingCashFlow : 12,
        sourceName: "Regression Test",
        sourceUrl: "https://example.com"
    };
}

const financialRows = [
    financialRow("FIVE", 2026, {
        eps: null,
        operatingCashFlow: null
    }),
    financialRow("FIVE", 2025, {}),
    financialRow("SEVEN", 2026, {}),
    financialRow("SEVEN", 2025, {}),
    financialRow("SIX", 2026, {
        operatingCashFlow: null
    }),
    financialRow("SIX", 2025, {})
];

const mockPool = {
    async execute(sql, params = []) {
        if (sql.includes("FROM exchange_directory")) {
            if (sql.includes("exchange = ?")) {
                return [listings.filter(item => item.exchange === params[0])];
            }

            return [listings];
        }

        if (sql.includes("FROM company_fundamentals")) {
            return [financialRows];
        }

        throw new Error("Unexpected SQL query in Screener regression test.");
    }
};

// Replace the database module before loading the Screener router.
const dbPath = require.resolve("./db");
const screenerPath = require.resolve("./screener");
const originalDbModule = require.cache[dbPath];

require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: mockPool
};

const screenerRouter = require("./screener");

if (originalDbModule) {
    require.cache[dbPath] = originalDbModule;
} else {
    delete require.cache[dbPath];
}

function createTestApp() {
    const app = express();
    app.use("/api/screener", screenerRouter);
    return app;
}

async function withServer(callback) {
    const app = createTestApp();
    const server = app.listen(0);

    try {
        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const address = server.address();
        const baseUrl = `http://127.0.0.1:${address.port}`;

        await callback(async (query = "") => {
            const response = await fetch(
                `${baseUrl}/api/screener/${query ? `?${query}` : ""}`
            );

            return {
                status: response.status,
                body: await response.json()
            };
        });
    } finally {
        await new Promise((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve());
        });
    }
}

test("minimum key metrics returns the expected companies", async () => {
    await withServer(async request => {
        for (const [minimum, expected] of [
            [5, ["FIVE", "SEVEN", "SIX"]],
            [6, ["SEVEN", "SIX"]],
            [7, ["SEVEN"]]
        ]) {
            const response = await request(`minKeyMetrics=${minimum}`);

            assert.equal(response.status, 200);
            assert.equal(response.body.status, "success");
            assert.deepEqual(
                response.body.results.map(item => item.symbol).sort(),
                expected
            );
        }
    });
});

test("minimum data coverage returns the expected companies", async () => {
    await withServer(async request => {
        for (const [minimum, expected] of [
            [70, ["FIVE", "SEVEN", "SIX"]],
            [85, ["SEVEN", "SIX"]],
            [100, ["SEVEN"]]
        ]) {
            const response = await request(`minDataCoverage=${minimum}`);

            assert.equal(response.status, 200);
            assert.deepEqual(
                response.body.results.map(item => item.symbol).sort(),
                expected
            );
        }
    });
});

test("minimum and maximum key metrics can be combined", async () => {
    await withServer(async request => {
        const response = await request(
            "minKeyMetrics=5&maxKeyMetrics=6"
        );

        assert.equal(response.status, 200);
        assert.deepEqual(
            response.body.results.map(item => item.symbol).sort(),
            ["FIVE", "SIX"]
        );
    });
});

test("invalid numeric filters are rejected", async () => {
    await withServer(async request => {
        for (const query of [
            "minROE=abc",
            "minKeyMetrics=1.5",
            "minKeyMetrics=8",
            "maxKeyMetrics=-1",
            "minDataCoverage=101",
            "minDataCoverage=70.5"
        ]) {
            const response = await request(query);
            assert.equal(response.status, 400, query);
            assert.equal(response.body.status, "error", query);
        }
    });
});

test("minimum key metrics cannot exceed maximum key metrics", async () => {
    await withServer(async request => {
        const response = await request(
            "minKeyMetrics=6&maxKeyMetrics=5"
        );

        assert.equal(response.status, 400);
        assert.match(response.body.message, /cannot exceed/i);
    });
});

test("invalid missing metric is rejected", async () => {
    await withServer(async request => {
        const response = await request("missingMetric=invalidMetric");

        assert.equal(response.status, 400);
        assert.equal(response.body.status, "error");
    });
});

test("invalid exchange is rejected", async () => {
    await withServer(async request => {
        const response = await request("exchange=INVALID");

        assert.equal(response.status, 400);
        assert.equal(response.body.status, "error");
    });
});

test("API returns the expected available key metrics and missing values", async () => {
    await withServer(async request => {
        const response = await request();

        assert.equal(response.status, 200);
        assert.equal(response.body.status, "success");

        const expectedCounts = {
            FIVE: 5,
            SIX: 6,
            SEVEN: 7
        };

        const metricKeys = [
            "revenue",
            "netProfit",
            "profitMargin",
            "roe",
            "eps",
            "debtToEquity",
            "operatingCashFlow"
        ];

        for (const item of response.body.results) {
            const financials = item.financials;

            const availableCount = metricKeys.filter(key => {
                const value = financials[key];

                return value !== null &&
                    value !== undefined &&
                    value !== "" &&
                    Number.isFinite(Number(value));
            }).length;

            assert.equal(
                availableCount,
                expectedCounts[item.symbol],
                `${item.symbol} should have the expected number of available metrics`
            );
        }

        const companies = Object.fromEntries(
            response.body.results.map(item => [item.symbol, item.financials])
        );

        assert.equal(companies.FIVE.eps, null);
        assert.equal(companies.FIVE.operatingCashFlow, null);
        assert.equal(companies.SIX.operatingCashFlow, null);

        for (const key of metricKeys) {
            assert.ok(
                Number.isFinite(Number(companies.SEVEN[key])),
                `SEVEN should have a valid ${key}`
            );
        }
    });
});

test("ALL exchange returns one company per symbol and prefers NSE", async () => {
    await withServer(async request => {
        const response = await request("exchange=ALL");

        assert.equal(response.status, 200);
        assert.equal(response.body.total, 3);
        assert.equal(response.body.eligibleCompanies, 3);
        assert.equal(response.body.results.length, 3);

        assert.deepEqual(
            response.body.results.map(item => item.symbol).sort(),
            ["FIVE", "SEVEN", "SIX"]
        );

        assert.ok(
            response.body.results.every(item => item.exchange === "NSE")
        );
    });
});

test("BSE exchange preserves BSE listings without duplicates", async () => {
    await withServer(async request => {
        const response = await request("exchange=BSE");

        assert.equal(response.status, 200);
        assert.equal(response.body.total, 3);
        assert.equal(response.body.eligibleCompanies, 3);
        assert.equal(response.body.results.length, 3);

        assert.ok(
            response.body.results.every(item => item.exchange === "BSE")
        );
    });
});

test("NSE exchange preserves NSE listings without duplicates", async () => {
    await withServer(async request => {
        const response = await request("exchange=NSE");

        assert.equal(response.status, 200);
        assert.equal(response.body.total, 3);
        assert.equal(response.body.eligibleCompanies, 3);
        assert.ok(
            response.body.results.every(item => item.exchange === "NSE")
        );
    });
});

test("ALL exchange applies filters before returning unique companies", async () => {
    await withServer(async request => {
        const response = await request("exchange=ALL&minKeyMetrics=6");

        assert.equal(response.status, 200);
        assert.equal(response.body.eligibleCompanies, 3);
        assert.equal(response.body.total, 2);
        assert.equal(response.body.results.length, 2);

        assert.deepEqual(
            response.body.results.map(item => item.symbol).sort(),
            ["SEVEN", "SIX"]
        );

        assert.ok(
            response.body.results.every(item => item.exchange === "NSE")
        );
    });
});