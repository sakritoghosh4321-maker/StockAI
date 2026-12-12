const fs = require("fs");
const pool = require("./db");

const INPUT = "./bulk-fundamentals-preview-2026-03-31.json";
const OUTPUT = "./bulk-fundamentals-import-review-2026-03-31.json";

const MANUAL_STATUSES = [
    "MANUAL_PROFIT_REVIEW",
    "MANUAL_BALANCE_SHEET_REVIEW",
    "MANUAL_CASH_FLOW_REVIEW"
];

async function main() {
    const report = JSON.parse(
        fs.readFileSync(INPUT, "utf8").replace(/^\uFEFF/, "")
    );

    if (
        report.mode !== "PREVIEW_ONLY" ||
        !Array.isArray(report.allResults) ||
        !Array.isArray(report.readyForReview)
    ) {
        throw new Error("Invalid PREVIEW_ONLY report.");
    }

    const readyFromAll = report.allResults.filter(
        x => x.status === "READY_FOR_REVIEW" && x.record
    );

    const readySymbols = new Set(
        readyFromAll.map(x => x.record.symbol)
    );

    const declaredReadySymbols = new Set(
        report.readyForReview.map(x => x.symbol)
    );

    if (
        readySymbols.size !== declaredReadySymbols.size ||
        [...readySymbols].some(s => !declaredReadySymbols.has(s))
    ) {
        throw new Error(
            "readyForReview does not match READY_FOR_REVIEW entries in allResults."
        );
    }

    const [existingRows] = await pool.query(
        `SELECT symbol
         FROM company_fundamentals
         WHERE period_type = ?
           AND reporting_basis = ?
           AND DATE(period_end) = ?`,
        ["ANNUAL", "CONSOLIDATED", "2026-03-31"]
    );

    const existingSymbols = new Set(
        existingRows.map(x => String(x.symbol).toUpperCase())
    );

    const symbols = [
        ...new Set(
            report.allResults
                .map(x => x.record && x.record.symbol)
                .filter(Boolean)
                .map(x => String(x).toUpperCase())
        )
    ];

    const [listingRows] = symbols.length
        ? await pool.query(
            `SELECT symbol, isin, exchange
             FROM exchange_directory
             WHERE listing_status = 'ACTIVE'
               AND symbol IN (?)`,
            [symbols]
        )
        : [[]];

    const listingMap = new Map();

    for (const row of listingRows) {
        const key =
            `${String(row.symbol).toUpperCase()}|${String(row.isin || "").toUpperCase()}`;

        if (!listingMap.has(key)) listingMap.set(key, []);
        listingMap.get(key).push(row.exchange);
    }

    const eligibleForApproval = [];
    const manualReview = [];
    const listingMismatch = [];
    const alreadyExists = [];
    const invalid = [];
    const otherClassifications = [];

    for (const item of report.allResults) {
        const status = item.status;
        const r = item.record;

        if (!r) {
            otherClassifications.push({
                status,
                reason: item.reason || "No financial record supplied."
            });
            continue;
        }

        const symbol = String(r.symbol || "").trim().toUpperCase();

        if (existingSymbols.has(symbol)) {
            alreadyExists.push({
                symbol,
                company: r.company || null,
                previewStatus: status
            });
            continue;
        }

        const sourceUrl = r.sourceUrl || r.selectedFilingUrl || null;

        let trustedSource = false;

        try {
            const url = new URL(sourceUrl);

            trustedSource =
                url.protocol === "https:" &&
                ["nsearchives.nseindia.com", "nsearchives.nseindia.in"]
                    .includes(url.hostname.toLowerCase()) &&
                url.pathname.startsWith("/corporate/xbrl/") &&
                url.pathname.toLowerCase().endsWith(".xml");
        } catch {
            trustedSource = false;
        }

        const failures = [];

        if (!symbol) failures.push("MISSING_SYMBOL");
        if (!r.isin) failures.push("MISSING_ISIN");
        if (!trustedSource) failures.push("UNVERIFIED_NSE_SOURCE");

        if (r.periodEnd !== "2026-03-31") failures.push("PERIOD_END_MISMATCH");
        if (r.periodType !== "ANNUAL") failures.push("PERIOD_TYPE_MISMATCH");
        if (r.reportingBasis !== "CONSOLIDATED") failures.push("BASIS_MISMATCH");
        if (r.currency !== "INR") failures.push("CURRENCY_MISMATCH");
        if (r.amountUnit !== "INR_CRORE") failures.push("UNIT_MISMATCH");

        const requiredFields = [
            "revenue",
            "otherIncome",
            "totalIncome",
            "profitBeforeExceptionalItems",
            "exceptionalItems",
            "profitBeforeTax",
            "continuingOperationsProfit",
            "netProfit",
            "eps",
            "totalAssets",
            "shareholdersEquity"
        ];

        for (const field of requiredFields) {
            if (
                typeof r[field] !== "number" ||
                !Number.isFinite(r[field])
            ) {
                failures.push(`INVALID_${field.toUpperCase()}`);
            }
        }

        for (const field of ["totalDebt", "operatingCashFlow"]) {
            if (
                r[field] !== null &&
                (
                    typeof r[field] !== "number" ||
                    !Number.isFinite(r[field])
                )
            ) {
                failures.push(`INVALID_${field.toUpperCase()}`);
            }
        }

        const listingKey =
            `${symbol}|${String(r.isin || "").toUpperCase()}`;

        const exchanges = listingMap.get(listingKey) || [];

        if (!exchanges.length) {
            listingMismatch.push({
                symbol,
                company: r.company || null,
                previewStatus: status,
                reason: "No active exchange listing matched by symbol and ISIN."
            });
            continue;
        }

        if (failures.length) {
            invalid.push({
                symbol,
                company: r.company || null,
                previewStatus: status,
                failures
            });
            continue;
        }

        const warnings = [];

        if (r.profitAttributionReviewRequired === true) {
            warnings.push("PROFIT_ATTRIBUTION_REQUIRES_MANUAL_REVIEW");
        }

        // Verify: PBT should reconcile with pre-exceptional profit plus exceptional items.
        const pbtReconciliationDifference =
            r.profitBeforeExceptionalItems +
            r.exceptionalItems -
            r.profitBeforeTax;

        if (
            Number.isFinite(pbtReconciliationDifference) &&
            Math.abs(pbtReconciliationDifference) > 0.01
        ) {
            warnings.push(
                `PROFIT_BEFORE_TAX_RECONCILIATION_MISMATCH: ${pbtReconciliationDifference.toFixed(4)} INR crore`
            );
        }

        if (r.revenue <= 0) warnings.push("ZERO_OR_NEGATIVE_REVENUE");
        if (r.shareholdersEquity < 0) warnings.push("NEGATIVE_EQUITY");
        if (r.totalDebt === null) warnings.push("MISSING_DEBT_DATA");
        if (r.netProfit < 0) warnings.push("NET_LOSS");

        if (
            r.operatingCashFlow !== null &&
            r.operatingCashFlow < 0
        ) {
            warnings.push("NEGATIVE_OPERATING_CASH_FLOW");
        }

        if (r.nameMatchWarning) warnings.push("COMPANY_NAME_WARNING");

        const reviewedRecord = {
            ...r,
            sourceUrl,
            matchedExchanges: [...new Set(exchanges)],
            previewStatus: status,
            manualReviewWarnings: warnings,
            verificationStatus: "PENDING"
        };

        if (MANUAL_STATUSES.includes(status)) {
            warnings.push(status);
            if (item.reason) warnings.push(`PREVIEW_REASON: ${item.reason}`);
            manualReview.push(reviewedRecord);
            continue;
        }

        if (status !== "READY_FOR_REVIEW") {
            otherClassifications.push({
                symbol,
                company: r.company || null,
                previewStatus: status,
                reason: item.reason || "Preview status is not import eligible."
            });
            continue;
        }

        if (warnings.length) {
            manualReview.push(reviewedRecord);
            continue;
        }

        eligibleForApproval.push(reviewedRecord);
    }

    const output = {
        generatedAt: new Date().toISOString(),
        inputFile: INPUT,
        inputGeneratedAt: report.generatedAt,
        periodEnd: "2026-03-31",
        reportingBasis: "CONSOLIDATED",
        periodType: "ANNUAL",
        databaseWritePerformed: false,
        approvalRequired: true,
        counts: {
            totalPreviewEntries: report.allResults.length,
            readyInPreview: readyFromAll.length,
            eligibleForApproval: eligibleForApproval.length,
            manualReview: manualReview.length,
            listingMismatch: listingMismatch.length,
            alreadyExists: alreadyExists.length,
            invalid: invalid.length,
            otherClassifications: otherClassifications.length
        },
        eligibleForApproval,
        manualReview,
        listingMismatch,
        alreadyExists,
        invalid,
        otherClassifications
    };

    fs.writeFileSync(OUTPUT, JSON.stringify(output, null, 2));

    console.log("\n========== COMPLETE SAFE REVIEW ==========");
    console.table(output.counts);

    console.log("\nPreview classifications:");
    const statusCounts = {};
    for (const x of report.allResults) {
        statusCounts[x.status] = (statusCounts[x.status] || 0) + 1;
    }
    console.table(statusCounts);

    console.log("\nManual-review symbols:");
    console.table(manualReview.map(x => ({
        symbol: x.symbol,
        previewStatus: x.previewStatus,
        reviewStatus: "MANUAL_REVIEW_REQUIRED",
        warnings: x.manualReviewWarnings.join(", ")
    })));

    console.log("\nInvalid records:");
    console.table(invalid.map(x => ({
        symbol: x.symbol,
        failures: x.failures.join(", ")
    })));

    console.log("\nReview file:", OUTPUT);
    console.log("DATABASE INSERTS: 0");
    console.log("DATABASE UPDATES: 0");
    console.log("DATABASE DELETES: 0");
}

main()
    .catch(error => {
        console.error("\nREVIEW ERROR:", error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await pool.end();
    });
