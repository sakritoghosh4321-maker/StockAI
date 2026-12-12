const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const createAlertsRouter = require("./alerts");

function createTestEnvironment() {
    let alerts = [
        {
            id: 1,
            user_id: "1",
            symbol: "BEL",
            condition_type: "ABOVE",
            target_price: "400.00",
            is_active: 1,
            is_triggered: 0
        },
        {
            id: 2,
            user_id: "2",
            symbol: "TCS",
            condition_type: "BELOW",
            target_price: "3000.00",
            is_active: 1,
            is_triggered: 0
        }
    ];

    let nextId = 3;
    const queries = [];

    const pool = {
        async execute(sql, params = []) {
            const normalized = sql.replace(/\s+/g, " ").trim();
            queries.push({ sql: normalized, params });

            if (normalized.startsWith("SELECT id, symbol")) {
                const userId = String(params[0]);

                const rows = alerts.filter(
                    item => String(item.user_id) === userId &&
                        item.is_active === 1 &&
                        item.is_triggered === 0
                );

                return [rows.map(item => ({ ...item })), []];
            }

            if (normalized.startsWith("SELECT id, symbol, condition_type")) {
                const userId = String(params[0]);

                return [
                    alerts
                        .filter(item => String(item.user_id) === userId)
                        .map(item => ({ ...item })),
                    []
                ];
            }

            if (normalized.startsWith("INSERT INTO stock_alerts")) {
                const [userId, symbol, condition, price] = params;

                const record = {
                    id: nextId++,
                    user_id: String(userId),
                    symbol,
                    condition_type: condition,
                    target_price: String(price),
                    is_active: 1,
                    is_triggered: 0
                };

                alerts.push(record);

                return [{ insertId: record.id, affectedRows: 1 }, []];
            }

            if (normalized.startsWith("DELETE FROM stock_alerts")) {
                const [id, userId] = params;
                const index = alerts.findIndex(
                    item => item.id === id &&
                        String(item.user_id) === String(userId)
                );

                if (index < 0) {
                    return [{ affectedRows: 0 }, []];
                }

                alerts.splice(index, 1);
                return [{ affectedRows: 1 }, []];
            }

            if (normalized.startsWith("UPDATE stock_alerts")) {
                const [id, userId] = params;
                const record = alerts.find(
                    item => item.id === id &&
                        String(item.user_id) === String(userId) &&
                        item.is_active === 1 &&
                        item.is_triggered === 0
                );

                if (!record) {
                    return [{ affectedRows: 0 }, []];
                }

                record.is_triggered = 1;
                return [{ affectedRows: 1 }, []];
            }

            throw new Error("Unexpected SQL: " + normalized);
        }
    };

    const authenticateToken = (req, res, next) => {
        const userId = req.get("x-test-user");

        if (!userId) {
            return res.status(401).json({
                status: "error",
                message: "Authentication required."
            });
        }

        req.user = { id: userId, role: "USER" };
        return next();
    };

    const fetchImpl = async () => ({
        ok: true,
        async json() {
            return {
                status: "success",
                provider: "TEST_PROVIDER",
                stockData: [
                    {
                        symbol: "BEL",
                        price: 450,
                        dataStatus: "PROVIDER DATA"
                    },
                    {
                        symbol: "TCS",
                        price: 3200,
                        dataStatus: "PROVIDER DATA"
                    }
                ]
            };
        }
    });

    const app = express();
    app.use(express.json());
    app.use(
        "/api/alerts",
        createAlertsRouter({
            pool,
            authenticateToken,
            fetchImpl,
            port: 5000
        })
    );

    return { app, alerts, queries };
}

async function withServer(callback) {
    const environment = createTestEnvironment();
    const server = environment.app.listen(0);

    try {
        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const address = server.address();
        const baseUrl = `http://127.0.0.1:${address.port}`;

        await callback({
            ...environment,
            request: (path, options = {}) => fetch(baseUrl + path, options)
        });
    } finally {
        await new Promise((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve());
        });
    }
}

test("GET returns only the authenticated user's alerts", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/alerts", {
            headers: { "x-test-user": "1" }
        });

        const body = await response.json();

        assert.equal(response.status, 200);
        assert.equal(body.total, 1);
        assert.equal(body.alerts[0].symbol, "BEL");
    });
});

test("POST assigns a new alert to the authenticated user", async () => {
    await withServer(async ({ request, alerts }) => {
        const response = await request("/api/alerts", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "x-test-user": "2"
            },
            body: JSON.stringify({
                symbol: "SBIN",
                condition_type: "ABOVE",
                target_price: 900
            })
        });

        const body = await response.json();
        const created = alerts.find(item => item.id === body.id);

        assert.equal(response.status, 201);
        assert.equal(created.user_id, "2");
        assert.equal(created.symbol, "SBIN");
    });
});

test("A user cannot delete another user's alert", async () => {
    await withServer(async ({ request, alerts }) => {
        const response = await request("/api/alerts/1", {
            method: "DELETE",
            headers: { "x-test-user": "2" }
        });

        assert.equal(response.status, 404);
        assert.ok(alerts.some(item => item.id === 1));
    });
});

test("Alert checking selects and updates only the authenticated user's alerts", async () => {
    await withServer(async ({ request, alerts, queries }) => {
        const response = await request("/api/alerts/check", {
            headers: { "x-test-user": "1" }
        });

        const body = await response.json();

        assert.equal(response.status, 200);
        assert.equal(body.checkedAlerts, 1);
        assert.equal(body.results[0].symbol, "BEL");
        assert.equal(body.results[0].status, "TRIGGERED");

        assert.equal(alerts.find(item => item.id === 1).is_triggered, 1);
        assert.equal(alerts.find(item => item.id === 2).is_triggered, 0);

        const update = queries.find(item =>
            item.sql.startsWith("UPDATE stock_alerts")
        );

        assert.ok(update);
        assert.deepEqual(update.params, [1, "1"]);
    });
});

test("Unauthenticated alert requests are rejected", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/alerts");

        assert.equal(response.status, 401);
    });
});
