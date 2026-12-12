const express = require("express");
const pool = require("./db");
const { authenticateToken, requireAdmin } = require("./auth-middleware");

const MAX_BIGINT = 18446744073709551615n;

const router = express.Router();

const SELECT_FIELDS = `
    id,
    symbol,
    period_type AS periodType,
    DATE_FORMAT(period_start, '%Y-%m-%d') AS periodStart,
    DATE_FORMAT(period_end, '%Y-%m-%d') AS periodEnd,
    reporting_basis AS reportingBasis,
    currency,
    amount_unit AS amountUnit,
    gross_premiums_written AS grossPremiumsWritten,
    net_premium_written AS netPremiumWritten,
    net_premium_income AS netPremiumIncome,
    premium_earned AS premiumEarned,
    gross_premium_income AS grossPremiumIncome,
    first_year_premium_income AS firstYearPremiumIncome,
    renewal_premium_income AS renewalPremiumIncome,
    single_premium_income AS singlePremiumIncome,
    investment_income AS investmentIncome,
    other_income AS otherIncome,
    policyholders_account_other_income AS policyholdersAccountOtherIncome,
    shareholders_account_other_income AS shareholdersAccountOtherIncome,
    operating_income AS operatingIncome,
    profit_before_tax AS profitBeforeTax,
    profit_after_tax AS profitAfterTax,
    parent_attributable_profit AS parentAttributableProfit,
    non_controlling_interests_profit AS nonControllingInterestsProfit,
    profit_attribution_status AS profitAttributionStatus,
    eps,
    total_assets AS totalAssets,
    policyholders_funds AS policyholdersFunds,
    shareholders_funds AS shareholdersFunds,
    source_name AS sourceName,
    source_url AS sourceUrl,
    verification_status AS verificationStatus
`;

async function getInsuranceRecords(req, res, requestedSymbol = null) {
    try {
        const conditions = [];
        const parameters = [];

        const symbol = String(
            requestedSymbol || req.query.symbol || ""
        ).trim().toUpperCase();

        if (symbol) {
            if (!/^[A-Z0-9&._-]{1,30}$/.test(symbol)) {
                return res.status(400).json({
                    status: "error",
                    message: "Invalid company symbol."
                });
            }

            conditions.push("symbol = ?");
            parameters.push(symbol);
        }

        const verificationStatus = String(
            req.query.verificationStatus || ""
        ).trim().toUpperCase();

        if (verificationStatus && !["PENDING", "VERIFIED", "REJECTED"].includes(verificationStatus)) {
            return res.status(400).json({
                status: "error",
                message: "Invalid verification status."
            });
        }

        if (verificationStatus && verificationStatus !== "VERIFIED") {
            return res.status(403).json({
                status: "error",
                message: "Only verified insurance records are publicly accessible."
            });
        }

        conditions.push("verification_status = ?");
        parameters.push("VERIFIED");

        const periodType = String(
            req.query.periodType || ""
        ).trim().toUpperCase();

        if (periodType) {
            if (!["ANNUAL", "QUARTERLY"].includes(periodType)) {
                return res.status(400).json({
                    status: "error",
                    message: "Invalid period type."
                });
            }

            conditions.push("period_type = ?");
            parameters.push(periodType);
        }

        const rawLimit = req.query.limit;
        let limit = 100;

        if (rawLimit !== undefined && String(rawLimit).trim() !== "") {
            const limitText = String(rawLimit).trim();

            if (!/^-?\d+$/.test(limitText)) {
                return res.status(400).json({
                    status: "error",
                    message: "Invalid result limit."
                });
            }

            const requestedLimit = Number(limitText);

            if (!Number.isSafeInteger(requestedLimit)) {
                return res.status(400).json({
                    status: "error",
                    message: "Invalid result limit."
                });
            }

            limit = Math.min(Math.max(requestedLimit, 1), 200);
        }

        let sql = `
            SELECT ${SELECT_FIELDS}
            FROM company_insurance_fundamentals
        `;

        if (conditions.length) {
            sql += ` WHERE ${conditions.join(" AND ")}`;
        }

        sql += `
            ORDER BY period_end DESC, symbol ASC, id DESC
            LIMIT ?
        `;

        parameters.push(limit);

        const [rows] = await pool.execute(sql, parameters);

        return res.json({
            status: "success",
            dataStatus: rows.length
                ? "STORED INSURANCE FUNDAMENTALS"
                : "NO INSURANCE FUNDAMENTALS AVAILABLE",
            source: "StockAI MySQL insurance fundamentals records",
            count: rows.length,
            records: rows
        });
    } catch (error) {
        console.error("Insurance API Error:", error.message);

        return res.status(500).json({
            status: "error",
            message: "Unable to retrieve insurance fundamentals."
        });
    }
}


async function getPendingInsuranceRecords(req, res) {
    try {
        const [rows] = await pool.execute(`
            SELECT ${SELECT_FIELDS}
            FROM company_insurance_fundamentals
            WHERE verification_status = 'PENDING'
            ORDER BY period_end DESC, symbol ASC, id DESC
            LIMIT 200
        `);

        return res.json({
            status: "success",
            dataStatus: rows.length
                ? "PENDING INSURANCE REVIEW"
                : "NO PENDING INSURANCE RECORDS",
            source: "StockAI MySQL insurance fundamentals records",
            count: rows.length,
            records: rows
        });
    } catch (error) {
        console.error("Pending insurance queue error:", error.message);

        return res.status(500).json({
            status: "error",
            message: "Unable to retrieve pending insurance records."
        });
    }
}
async function reviewInsuranceRecord(req, res) {
    const rawId = String(req.params.id || "");

    if (!/^[1-9]\d{0,19}$/.test(rawId) || BigInt(rawId) > MAX_BIGINT) {
        return res.status(400).json({
            success: false,
            message: "Invalid insurance record ID."
        });
    }

    const status = typeof req.body?.status === "string"
        ? req.body.status.trim().toUpperCase()
        : "";

    const reviewNote = typeof req.body?.reviewNote === "string"
        ? req.body.reviewNote.trim()
        : "";

    if (!["VERIFIED", "REJECTED"].includes(status)) {
        return res.status(400).json({
            success: false,
            message: "Status must be VERIFIED or REJECTED."
        });
    }

    if (reviewNote.length < 10 || reviewNote.length > 1000) {
        return res.status(400).json({
            success: false,
            message: "Review note must contain between 10 and 1000 characters."
        });
    }

    if (!req.user?.id || !/^[1-9]\d{0,19}$/.test(String(req.user.id))) {
        return res.status(401).json({
            success: false,
            message: "A valid administrator identity is required."
        });
    }

    let connection;
    let transactionStarted = false;

    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;

        const [records] = await connection.execute(
            `SELECT id, symbol, verification_status
             FROM company_insurance_fundamentals
             WHERE id = ?
             LIMIT 1
             FOR UPDATE`,
            [rawId]
        );

        if (records.length === 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(404).json({
                success: false,
                message: "Insurance record not found."
            });
        }

        const record = records[0];

        if (record.verification_status !== "PENDING") {
            await connection.rollback();
            transactionStarted = false;

            return res.status(409).json({
                success: false,
                message: "This insurance record has already been reviewed.",
                currentStatus: record.verification_status
            });
        }

        const [auditResult] = await connection.execute(
            `INSERT INTO company_insurance_verification_audit
                (
                    insurance_fundamental_id,
                    admin_user_id,
                    previous_status,
                    new_status,
                    review_note
                )
             VALUES (?, ?, ?, ?, ?)`,
            [
                rawId,
                String(req.user.id),
                record.verification_status,
                status,
                reviewNote
            ]
        );

        const [updateResult] = await connection.execute(
            `UPDATE company_insurance_fundamentals
             SET verification_status = ?
             WHERE id = ?
               AND verification_status = 'PENDING'`,
            [status, rawId]
        );

        if (updateResult.affectedRows !== 1) {
            throw new Error("Insurance record status update failed.");
        }

        await connection.commit();
        transactionStarted = false;

        return res.json({
            success: true,
            message: `Insurance record ${status.toLowerCase()} successfully.`,
            record: {
                id: String(record.id),
                symbol: record.symbol,
                previousStatus: "PENDING",
                verificationStatus: status
            },
            auditId: String(auditResult.insertId)
        });
    } catch (error) {
        if (connection && transactionStarted) {
            try {
                await connection.rollback();
            } catch (rollbackError) {
                console.error("Insurance rollback error:", rollbackError.message);
            }
        }

        console.error("Insurance review error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to complete insurance record review."
        });
    } finally {
        if (connection) {
            connection.release();
        }
    }
}

router.patch(
    "/:id/verification",
    authenticateToken,
    requireAdmin,
    reviewInsuranceRecord
);

router.get("/", (req, res) => getInsuranceRecords(req, res));
router.get("/admin/pending", authenticateToken, requireAdmin, getPendingInsuranceRecords);
router.get("/:symbol", (req, res) =>
    getInsuranceRecords(req, res, req.params.symbol)
);

module.exports = router;
