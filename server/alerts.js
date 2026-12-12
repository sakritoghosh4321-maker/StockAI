const express = require("express");

const allowedAlertSymbols = [
    "RELIANCE",
    "TATAMOTORS",
    "BEL",
    "ADANIPOWER",
    "TCS",
    "SBIN"
];

function createAlertsRouter({
    pool,
    authenticateToken,
    port = 5000,
    fetchImpl = globalThis.fetch
}) {
    if (!pool || typeof pool.execute !== "function") {
        throw new Error("A valid database pool is required.");
    }

    if (typeof authenticateToken !== "function") {
        throw new Error("Authentication middleware is required.");
    }

    if (typeof fetchImpl !== "function") {
        throw new Error("A valid fetch implementation is required.");
    }

    const router = express.Router();

    // GET: List only the authenticated user's alerts.
    router.get("/", authenticateToken, async (req, res) => {
        try {
            const userId = req.user.id;

            const [alerts] = await pool.execute(
                `SELECT id, symbol, condition_type, target_price,
                        is_active, is_triggered, triggered_at, created_at
                 FROM stock_alerts
                 WHERE user_id = ?
                 ORDER BY created_at DESC`,
                [userId]
            );

            res.json({
                status: "success",
                total: alerts.length,
                alerts
            });
        } catch (error) {
            console.error("Get Alerts Error:", error.message);

            res.status(500).json({
                status: "error",
                message: "Unable to load price alerts."
            });
        }
    });

    // POST: Create an alert owned by the authenticated user.
    router.post("/", authenticateToken, async (req, res) => {
        try {
            const userId = req.user.id;

            const symbol = String(req.body.symbol || "")
                .trim()
                .toUpperCase();

            const conditionType = String(req.body.condition_type || "")
                .trim()
                .toUpperCase();

            const targetPrice = Number(req.body.target_price);

            if (!allowedAlertSymbols.includes(symbol)) {
                return res.status(400).json({
                    status: "error",
                    message: "Unsupported stock symbol."
                });
            }

            if (!["ABOVE", "BELOW"].includes(conditionType)) {
                return res.status(400).json({
                    status: "error",
                    message: "Condition must be ABOVE or BELOW."
                });
            }

            if (
                !Number.isFinite(targetPrice) ||
                targetPrice <= 0 ||
                targetPrice > 9999999999.99
            ) {
                return res.status(400).json({
                    status: "error",
                    message: "Enter a valid positive target price."
                });
            }

            const [result] = await pool.execute(
                `INSERT INTO stock_alerts
                    (user_id, symbol, condition_type, target_price)
                 VALUES (?, ?, ?, ?)`,
                [userId, symbol, conditionType, targetPrice]
            );

            res.status(201).json({
                status: "success",
                message: "Price alert created successfully.",
                id: result.insertId
            });
        } catch (error) {
            console.error("Create Alert Error:", error.message);

            res.status(500).json({
                status: "error",
                message: "Unable to create the price alert."
            });
        }
    });

    // DELETE: Delete only an alert owned by the authenticated user.
    router.delete("/:id", authenticateToken, async (req, res) => {
        try {
            const userId = req.user.id;
            const id = Number(req.params.id);

            if (!Number.isSafeInteger(id) || id <= 0) {
                return res.status(400).json({
                    status: "error",
                    message: "Invalid alert ID."
                });
            }

            const [result] = await pool.execute(
                "DELETE FROM stock_alerts WHERE id = ? AND user_id = ?",
                [id, userId]
            );

            if (result.affectedRows === 0) {
                return res.status(404).json({
                    status: "error",
                    message: "Alert not found."
                });
            }

            res.json({
                status: "success",
                message: "Price alert deleted successfully."
            });
        } catch (error) {
            console.error("Delete Alert Error:", error.message);

            res.status(500).json({
                status: "error",
                message: "Unable to delete the price alert."
            });
        }
    });

    // GET: Check only this user's active, untriggered alerts.
    router.get("/check", authenticateToken, async (req, res) => {
        try {
            const userId = req.user.id;

            const marketResponse = await fetchImpl(
                `http://127.0.0.1:${port}/api/market`,
                { signal: AbortSignal.timeout(25000) }
            );

            if (!marketResponse.ok) {
                throw new Error("Market API could not provide prices.");
            }

            const marketData = await marketResponse.json();

            if (
                marketData.status !== "success" ||
                !Array.isArray(marketData.stockData)
            ) {
                throw new Error("Invalid market API response.");
            }

            const pricesBySymbol = new Map();

            for (const stock of marketData.stockData) {
                const price = Number(stock.price);

                if (
                    stock.dataStatus === "PROVIDER DATA" &&
                    Number.isFinite(price) &&
                    price > 0
                ) {
                    pricesBySymbol.set(stock.symbol, price);
                }
            }

            const [alerts] = await pool.execute(
                `SELECT id, symbol, condition_type, target_price
                 FROM stock_alerts
                 WHERE user_id = ?
                   AND is_active = TRUE
                   AND is_triggered = FALSE`,
                [userId]
            );

            const results = [];

            for (const alert of alerts) {
                const currentPrice = pricesBySymbol.get(alert.symbol);
                const targetPrice = Number(alert.target_price);

                if (currentPrice === undefined) {
                    results.push({
                        id: alert.id,
                        symbol: alert.symbol,
                        status: "PRICE_UNAVAILABLE",
                        message: "A valid provider price is unavailable."
                    });
                    continue;
                }

                const triggered =
                    alert.condition_type === "ABOVE"
                        ? currentPrice >= targetPrice
                        : currentPrice <= targetPrice;

                if (!triggered) {
                    results.push({
                        id: alert.id,
                        symbol: alert.symbol,
                        currentPrice,
                        targetPrice,
                        condition: alert.condition_type,
                        status: "PENDING"
                    });
                    continue;
                }

                const [updateResult] = await pool.execute(
                    `UPDATE stock_alerts
                     SET is_triggered = TRUE,
                         triggered_at = CURRENT_TIMESTAMP
                     WHERE id = ?
                       AND user_id = ?
                       AND is_active = TRUE
                       AND is_triggered = FALSE`,
                    [alert.id, userId]
                );

                results.push({
                    id: alert.id,
                    symbol: alert.symbol,
                    currentPrice,
                    targetPrice,
                    condition: alert.condition_type,
                    status: updateResult.affectedRows > 0
                        ? "TRIGGERED"
                        : "ALREADY_TRIGGERED"
                });
            }

            res.json({
                status: "success",
                provider: marketData.provider,
                checkedAt: new Date().toISOString(),
                checkedAlerts: results.length,
                results
            });
        } catch (error) {
            console.error("Check Alerts Error:", error.message);

            res.status(502).json({
                status: "error",
                message: "Unable to check alerts against market prices."
            });
        }
    });

    return router;
}

module.exports = createAlertsRouter;
