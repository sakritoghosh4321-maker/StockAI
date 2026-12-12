const fs = require("fs");
const pool = require("./db");

const REVIEW_FILE = "./bulk-fundamentals-import-review-2026-03-31.json";
const APPROVAL_FILE = "./bulk-fundamentals-approved-symbols-2026-03-31.json";
const PREVIEW_FILE = "./bulk-fundamentals-preview-2026-03-31.json";

const APPLY = process.argv.includes("--apply");

function readJsonFile(filePath) {
    const content = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    return JSON.parse(content);
}

function isTrustedNseSourceUrl(value) {
    if (typeof value !== "string") return false;

    try {
        const url = new URL(value);
        return (
            url.protocol === "https:" &&
            ["nsearchives.nseindia.com", "nsearchives.nseindia.in"]
                .includes(url.hostname.toLowerCase()) &&
            url.pathname.startsWith("/corporate/xbrl/") &&
            !url.username &&
            !url.password
        );
    } catch {
        return false;
    }
}

function sameRecord(reviewRecord, previewRecord) {
    const a = reviewRecord;
    const b = previewRecord.record;

    return (
        previewRecord.status === "READY_FOR_REVIEW" &&
        b &&
        a.symbol === b.symbol &&
        a.isin === b.isin &&
        a.sourceUrl === b.sourceUrl &&
        a.filingCreated === b.filingCreated &&
        a.periodEnd === b.periodEnd &&
        a.periodType === b.periodType &&
        a.reportingBasis === b.reportingBasis
    );
}

async function main() {
    const review = readJsonFile(REVIEW_FILE);
    const approval = readJsonFile(APPROVAL_FILE);
    const preview = readJsonFile(PREVIEW_FILE);

    if (
        review.periodEnd !== "2026-03-31" ||
        review.periodType !== "ANNUAL" ||
        review.reportingBasis !== "CONSOLIDATED" ||
        review.databaseWritePerformed !== false
    ) {
        throw new Error("Review report is invalid or has the wrong period.");
    }

    if (
        approval.periodEnd !== review.periodEnd ||
        approval.periodType !== review.periodType ||
        approval.reportingBasis !== review.reportingBasis ||
        !Array.isArray(approval.approvedSymbols) ||
        approval.approvedSymbols.length === 0
    ) {
        throw new Error("Approval file is invalid.");
    }

    if (!Array.isArray(preview.allResults)) {
        throw new Error("Latest preview is missing allResults.");
    }

    const approvedSymbols = approval.approvedSymbols.map(
        s => String(s).trim().toUpperCase()
    );

    if (
        approvedSymbols.some(s => !s) ||
        new Set(approvedSymbols).size !== approvedSymbols.length
    ) {
        throw new Error("Approval file contains blank or duplicate symbols.");
    }

    const eligibleRecords = review.eligibleForApproval || [];
    const manualRecords = review.manualReview || [];

    if (!Array.isArray(eligibleRecords) || !Array.isArray(manualRecords)) {
        throw new Error("Review classifications are invalid.");
    }

    const selected = [];

    for (const symbol of approvedSymbols) {
        const manualMatches = manualRecords.filter(
            r => String(r.symbol).trim().toUpperCase() === symbol
        );

        if (manualMatches.length > 0) {
            throw new Error(`${symbol} is classified for manual review.`);
        }

        const eligibleMatches = eligibleRecords.filter(
            r => String(r.symbol).trim().toUpperCase() === symbol
        );

        if (eligibleMatches.length !== 1) {
            throw new Error(
                `${symbol}: expected exactly one eligible record; found ${eligibleMatches.length}.`
            );
        }

        const r = eligibleMatches[0];

        const previewMatches = preview.allResults.filter(
            x => String(x.record?.symbol || "").trim().toUpperCase() === symbol
        );

        if (previewMatches.length !== 1 || !sameRecord(r, previewMatches[0])) {
            throw new Error(
                `${symbol} does not match exactly one READY_FOR_REVIEW record in the latest preview.`
            );
        }

        if ((r.manualReviewWarnings || []).length > 0) {
            throw new Error(`${symbol} has manual-review warnings.`);
        }

        if (
            !r.sourceUrl ||
            !isTrustedNseSourceUrl(r.sourceUrl) ||
            r.periodEnd !== approval.periodEnd ||
            r.periodType !== approval.periodType ||
            r.reportingBasis !== approval.reportingBasis ||
            r.currency !== "INR" ||
            r.amountUnit !== "INR_CRORE" ||
            !r.isin ||
            !Array.isArray(r.matchedExchanges) ||
            !r.matchedExchanges.length
        ) {
            throw new Error(`${symbol} failed source or identity validation.`);
        }

        const required = [
            r.revenue,
            r.netProfit,
            r.eps,
            r.totalAssets,
            r.shareholdersEquity
        ];

        if (!required.every(v =>
            typeof v === "number" && Number.isFinite(v)
        )) {
            throw new Error(`${symbol} has missing required financial values.`);
        }

        for (const field of ["totalDebt", "operatingCashFlow"]) {
            if (
                r[field] !== null &&
                (typeof r[field] !== "number" ||
                 !Number.isFinite(r[field]))
            ) {
                throw new Error(`${symbol} has an invalid ${field} value.`);
            }
        }

        selected.push(r);
    }

    const [existing] = await pool.query(
        `SELECT symbol
         FROM company_fundamentals
         WHERE period_type = ?
           AND reporting_basis = ?
           AND DATE(period_end) = ?`,
        [approval.periodType, approval.reportingBasis, approval.periodEnd]
    );

    const existingSymbols = new Set(
        existing.map(r => String(r.symbol).toUpperCase())
    );

    const alreadyPresent = selected.filter(
        r => existingSymbols.has(String(r.symbol).toUpperCase())
    );

    const candidates = selected.filter(
        r => !existingSymbols.has(String(r.symbol).toUpperCase())
    );

    console.log("\n========== APPROVED FUNDAMENTALS IMPORT ==========");
    console.log("Mode:", APPLY ? "APPLY" : "DRY RUN");
    console.log("Approved symbols:", approvedSymbols.join(", "));
    console.log("Approved records:", selected.length);
    console.log("Already present:", alreadyPresent.length);
    console.log("New import candidates:", candidates.length);

    if (alreadyPresent.length) {
        console.log("\nAlready present:");
        console.table(alreadyPresent.map(r => ({ symbol: r.symbol })));
    }

    if (candidates.length) {
        console.log("\nNew candidates:");
        console.table(candidates.map(r => ({
            symbol: r.symbol,
            revenue: r.revenue,
            netProfit: r.netProfit,
            eps: r.eps
        })));
    }

    if (!APPLY) {
        console.log("\nDRY RUN ONLY. No database records inserted, updated or deleted.");
        return;
    }

    if (alreadyPresent.length) {
        throw new Error("Approved records already exist. Refusing to import.");
    }

    if (candidates.length !== approvedSymbols.length) {
        throw new Error("Candidate count mismatch. Refusing to import.");
    }

    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();

        let inserted = 0;

        for (const r of candidates) {
            await connection.query(
                `INSERT INTO company_fundamentals (
                    symbol, period_type, reporting_basis, period_end,
                    currency, amount_unit, revenue, net_profit, eps,
                    total_assets, total_debt, shareholders_equity,
                    operating_cash_flow, source_name, source_url,
                    verification_status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    r.symbol, r.periodType, r.reportingBasis, r.periodEnd,
                    r.currency, r.amountUnit, r.revenue, r.netProfit, r.eps,
                    r.totalAssets, r.totalDebt, r.shareholdersEquity,
                    r.operatingCashFlow, r.sourceName, r.sourceUrl, "PENDING"
                ]
            );

            inserted++;
        }

        await connection.commit();

        console.log("\n========== IMPORT RESULT ==========");
        console.log("Inserted:", inserted);
        console.log("Updated: 0");
        console.log("Deleted: 0");
        console.log("Verification status: PENDING");
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

main()
    .catch(error => {
        console.error("\nIMPORT ERROR:", error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await pool.end();
    });

