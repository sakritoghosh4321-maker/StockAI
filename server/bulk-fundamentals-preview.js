const pool = require("./db");
const { normalizeInsuranceFunds } = require("./insurance-fund-mapping");
const { XMLParser } = require("fast-xml-parser");
const fs = require("fs");
const path = require("path");

const execFile = require("child_process").execFile;
const { promisify } = require("util");
const execFileAsync = promisify(execFile);

async function curlRequest(url, headers = {}, timeoutMs = 60000) {
    const args = [
        "--location",
        "--silent",
        "--show-error",
        "--max-time", String(Math.ceil(timeoutMs / 1000)),
        "--connect-timeout", "15",
        "--write-out", "\n__STOCKAI_HTTP_STATUS__:%{http_code}"
    ];

    for (const [name, value] of Object.entries(headers)) {
        args.push("-H", name + ": " + value);
    }

    args.push(url);

    let result;

    try {
        result = await execFileAsync(
            "curl.exe",
            args,
            {
                encoding: "utf8",
                maxBuffer: 50 * 1024 * 1024,
                timeout: timeoutMs + 5000,
                windowsHide: true
            }
        );
    } catch (error) {
        throw new Error("cURL request failed: " +
            (error.stderr || error.message));
    }

    const marker = "\n__STOCKAI_HTTP_STATUS__:";
    const markerIndex = result.stdout.lastIndexOf(marker);

    if (markerIndex < 0) {
        throw new Error("cURL did not return an HTTP status.");
    }

    const body = result.stdout.slice(0, markerIndex);
    const status = Number(
        result.stdout.slice(markerIndex + marker.length).trim()
    );

    if (status < 200 || status >= 300) {
        throw new Error("NSE HTTP " + status + " for " + url);
    }

    if (!body.length) {
        throw new Error("NSE returned an empty response: " + url);
    }

    return body;
}


const PERIOD_START = "2025-04-01";
const PERIOD_END = "2026-03-31";
const PERIOD_API = "31-Mar-2026";
const CONCURRENCY = 4;

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    parseTagValue: false
});

function normalize(value) {
    return String(value || "")
        .toUpperCase()
        .replace(/\b(THE|LIMITED|LTD|PRIVATE|PVT|COMPANY|CO)\b/g, "")
        .replace(/[^A-Z0-9]/g, "");
}

function parseDate(value) {
    if (!value) return 0;
    const match = String(value).match(
        /^(\d{1,2})-([A-Za-z]{3})-(\d{4})\s*(.*)$/
    );
    if (!match) return Date.parse(value) || 0;

    const months = {
        JAN: 0, FEB: 1, MAR: 2, APR: 3,
        MAY: 4, JUN: 5, JUL: 6, AUG: 7,
        SEP: 8, OCT: 9, NOV: 10, DEC: 11
    };

    const time = match[4] || "00:00:00";
    return new Date(
        Number(match[3]),
        months[match[2].toUpperCase()],
        Number(match[1]),
        ...time.split(":").map(Number)
    ).getTime();
}

function asArray(value) {
    if (value === undefined || value === null) return [];
    return Array.isArray(value) ? value : [value];
}

function getText(value) {
    if (value === undefined || value === null) return null;
    if (typeof value === "object") return value["#text"] ?? null;
    return value;
}

function getFact(root, names, contextId) {
    for (const name of names) {
        const key = Object.keys(root).find(
            item => item.split(":").pop() === name
        );

        if (!key) continue;

        for (const fact of asArray(root[key])) {
            if (
                typeof fact === "object" &&
                fact["@_contextRef"] === contextId
            ) {
                const value = Number(getText(fact));
                if (Number.isFinite(value)) return value;
            }
        }
    }
    return null;
}

function getIdentityFact(root, name) {
    const key = Object.keys(root).find(
        item => item.split(":").pop() === name
    );
    if (!key) return null;

    const facts = asArray(root[key]);
    const fact = facts.find(item => item && typeof item === "object");
    return fact ? String(getText(fact) || "").trim() : null;
}

function getContextTextFact(root, name, contextId) {
    const key = Object.keys(root).find(
        item => item.split(":").pop() === name
    );

    if (!key) return null;

    const fact = asArray(root[key]).find(
        item => item &&
            typeof item === "object" &&
            item["@_contextRef"] === contextId
    );

    const value = getText(fact);
    return value === null || value === undefined
        ? null
        : String(value).trim();
}
function findContext(root, type) {
    const contexts = asArray(root["xbrli:context"]);

    return contexts.find(context => {
        if (context["xbrli:scenario"]) return false;

        const period = context["xbrli:period"] || {};

        if (type === "DURATION") {
            const contextId = context["@_id"];

            return (
                period["xbrli:startDate"] === PERIOD_START &&
                period["xbrli:endDate"] === PERIOD_END &&
                getContextTextFact(
                    root,
                    "WhetherResultsAreAuditedOrUnaudited",
                    contextId
                ) === "Audited" &&
                getContextTextFact(
                    root,
                    "NatureOfReportStandaloneConsolidated",
                    contextId
                ) === "Consolidated"
            );
        }

        return period["xbrli:instant"] === PERIOD_END;
    });
}

function toCrore(value) {
    return value === null ? null : Number((value / 10000000).toFixed(2));
}

function extractFinancials(xml) {
    const parsed = parser.parse(xml);
    const root = parsed["xbrli:xbrl"];

    if (!root) throw new Error("XBRL root element missing");

    const symbol = getIdentityFact(root, "Symbol");
    const isin = getIdentityFact(root, "ISIN");
    const company = getIdentityFact(root, "NameOfTheCompany");

    const duration = findContext(root, "DURATION");
    const instant = findContext(root, "INSTANT");

    if (!duration || !instant) {
        throw new Error("Annual duration or year-end context missing");
    }

    const d = duration["@_id"];
    const i = instant["@_id"];

    const revenue = getFact(root, [
        "RevenueFromOperations",
        "RevenueFromOperationsContinuingOperations"
    ], d);

    const otherIncome = getFact(root, [
        "OtherIncome"
    ], d);

    const totalIncome = getFact(root, [
        "Income",
        "TotalIncome"
    ], d);

    const profitBeforeExceptionalItems = getFact(root, [
        "ProfitBeforeExceptionalItemsAndTax",
        "ProfitBeforeExceptionalAndExtraordinaryItemsAndTax"
    ], d);

    const exceptionalItems = getFact(root, [
        "ExceptionalItemsBeforeTax",
        "ExceptionalItems"
    ], d);

    const profitBeforeTax = getFact(root, [
        "ProfitBeforeTax"
    ], d);

    const continuingOperationsProfit = getFact(root, [
        "ProfitLossForPeriodFromContinuingOperations",
        "ProfitLossForThePeriodFromContinuingOperations"
    ], d);

    const discontinuedOperationsProfit = getFact(root, [
        "ProfitLossFromDiscontinuedOperationsAfterTax"
    ], d);

    const shareOfProfitLossAssociatesAndJointVentures = getFact(root, [
        "ShareOfProfitLossOfAssociatesAndJointVenturesAccountedForUsingEquityMethod"
    ], d);

    const parentAttributableProfit = getFact(root, [
        "ProfitOrLossAttributableToOwnersOfParent",
        "ProfitLossForPeriodBeforeMinorityInterest"
    ], d);

    const nonControllingInterestsProfit = getFact(root, [
        "ProfitOrLossAttributableToNonControllingInterests",
        "ProfitLossOfMinorityInterest"
    ], d);

    const periodProfit = getFact(root, [
        "ProfitLossForPeriod",
        "ProfitAfterTax",
        "ProfitLossAfterTax",
        "ProfitForTheYear",
        "ProfitLossForThePeriod"
    ], d);

    const otherComprehensiveIncome = getFact(root, [
        "OtherComprehensiveIncome"
    ], d);

    const profitAttributionDifference =
        parentAttributableProfit !== null &&
        nonControllingInterestsProfit !== null &&
        periodProfit !== null
            ? parentAttributableProfit +
              nonControllingInterestsProfit -
              periodProfit
            : null;

    const PROFIT_RECONCILIATION_TOLERANCE_INR = 1;

    let profitAttributionReconciliationStatus = "INCOMPLETE";

    if (profitAttributionDifference !== null) {
        profitAttributionReconciliationStatus =
            Math.abs(profitAttributionDifference) <=
            PROFIT_RECONCILIATION_TOLERANCE_INR
                ? "MATCHED"
                : "MISMATCH";
    }

    const profitAttributionReviewRequired =
        periodProfit !== null &&
        periodProfit !== 0 &&
        (
            parentAttributableProfit === null ||
            parentAttributableProfit === 0 ||
            profitAttributionReconciliationStatus !== "MATCHED"
        );

    const netProfit =
        parentAttributableProfit !== null
            ? parentAttributableProfit
            : periodProfit;

    const netProfitSource =
        parentAttributableProfit !== null
            ? "PARENT_ATTRIBUTABLE"
            : periodProfit !== null
                ? "TOTAL_PERIOD_PROFIT_UNVERIFIED_ATTRIBUTION"
                : null;

    let profitAttributionReviewReason = null;

    if (profitAttributionReviewRequired) {
        if (parentAttributableProfit === null) {
            profitAttributionReviewReason =
                "Parent-attributable profit is missing; manual verification required.";
        } else if (parentAttributableProfit === 0) {
            profitAttributionReviewReason =
                "Parent-attributable profit is zero while total period profit is nonzero; manual verification required.";
        } else if (nonControllingInterestsProfit === null) {
            profitAttributionReviewReason =
                "Non-controlling interests profit is missing; parent-plus-NCI reconciliation cannot be verified.";
        } else if (profitAttributionReconciliationStatus === "MISMATCH") {
            profitAttributionReviewReason =
                "Parent-attributable profit plus non-controlling interests does not match total period profit. Difference: " +
                profitAttributionDifference +
                " INR. Manual verification required.";
        }
    }
    const eps = getFact(root, [
        "BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations",
        "BasicEarningsLossPerShareFromContinuingOperations",
        "BasicEarningsPerShare"
    ], d);

    const assets = getFact(root, ["Assets", "TotalAssets"], i);

    let equity = getFact(root, [
        "Equity",
        "EquityAttributableToOwnersOfParent",
        "TotalEquity",
        "ShareholdersFunds"
    ], i);

    // Verified fallback: derive equity only when the balance sheet reconciles.
    if (equity === null) {
        const shareCapital = getFact(root, [
            "ShareCapital"
        ], i);

        const reservesAndSurplus = getFact(root, [
            "ReservesAndSurplus"
        ], i);

        const currentLiabilities = getFact(root, [
            "CurrentLiabilities"
        ], i);

        const noncurrentLiabilities = getFact(root, [
            "NoncurrentLiabilities"
        ], i);

        if (
            assets !== null &&
            shareCapital !== null &&
            reservesAndSurplus !== null &&
            currentLiabilities !== null &&
            noncurrentLiabilities !== null
        ) {
            const calculatedEquity = shareCapital + reservesAndSurplus;
            const balanceSheetEquity =
                assets - currentLiabilities - noncurrentLiabilities;

            if (
                Math.abs(calculatedEquity - balanceSheetEquity) <= 1
            ) {
                equity = calculatedEquity;
            }
        }
    }

    const currentDebt = getFact(root, [
    "BorrowingsCurrent",
    "ShortTermBorrowings"
], i);

const noncurrentDebt = getFact(root, [
    "BorrowingsNoncurrent",
    "LongTermBorrowings"
], i);

const singleBorrowings = getFact(root, [
    "Borrowings"
], i);

const debt =
    currentDebt !== null || noncurrentDebt !== null
        ? (currentDebt || 0) + (noncurrentDebt || 0)
        : singleBorrowings;

    const operatingCashFlow = getFact(root, [
        "CashFlowsFromUsedInOperatingActivities",
        "NetCashFlowsFromUsedInOperatingActivities",
        "CashFlowFromOperatingActivities"
    ], d);

    // Insurance metrics remain separate from conventional revenue.
    const grossPremiumsWritten = getFact(root, [
        "GrossPremiumsWritten"
    ], d);

    const netPremiumWritten = getFact(root, [
        "NetPremiumWritten"
    ], d);

    const netPremiumIncome = getFact(root, [
        "NetPremiumIncome"
    ], d);

    // Life insurance premium composition.
    const grossPremiumIncome = getFact(root, [
        "GrossPremiumIncome"
    ], d);

    const firstYearPremiumIncome = getFact(root, [
        "IncomeFirstYearPremium"
    ], d);

    const renewalPremiumIncome = getFact(root, [
        "IncomeRenewalPremium"
    ], d);

    const singlePremiumIncome = getFact(root, [
        "IncomeSinglePremium"
    ], d);

    const premiumEarned = getFact(root, [
        "PremiumEarned"
    ], d);

    const investmentIncome = getFact(root, [
        "IncomeFromInvestmentsNet"
    ], d);

    const insuranceOtherIncome = getFact(root, [
        "OtherIncome"
    ], d);

    const policyholdersAccountOtherIncome = getFact(root, [
        "PolicyholdersAccountOtherIncome"
    ], d);

    const shareholdersAccountOtherIncome = getFact(root, [
        "ShareholdersAccountOtherIncome"
    ], d);

    const insuranceOperatingIncome = getFact(root, [
        "OperatingIncome"
    ], d);

    const insuranceProfitBeforeTax = getFact(root, [
        "ProfitLossBeforeTax",
        "ProfitOrLossBeforeTax",
        "ProfitBeforeTax"
    ], d);

    const insuranceProfitAfterTaxFact = getFact(root, [
        "ProfitLossAfterTaxAndExtraordinaryItems",
        "ProfitLossAfterTaxBeforeExtraordinaryItems",
        "ProfitLossAfterTax"
    ], d);

    const insuranceProfitAfterTax =
        insuranceProfitAfterTaxFact !== null
            ? insuranceProfitAfterTaxFact
            : periodProfit;

    const insuranceEps = getFact(root, [
        "BasicAndDilutedEPSAfterExtraordinaryItemsNetOfTaxExpenseForThePeriodNotToBeAnnualized",
        "BasicAndDilutedEPSBeforeExtraordinaryItemsNetOfTaxExpenseForThePeriodNotToBeAnnualized",
        "BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations",
        "BasicEarningsPerShare"
    ], d);

    const policyholdersFunds = getFact(root, [
        "PolicyholdersFunds"
    ], i);

    const insuranceShareholdersFunds = getFact(root, [
        "ShareholdersFunds"
    ], i);

    const normalizedInsuranceFunds = normalizeInsuranceFunds({
        symbol,
        isin,
        policyholdersFunds,
        shareholdersFunds: insuranceShareholdersFunds
    });

    if (
        normalizedInsuranceFunds.mappingStatus ===
        "COMPANY_SPECIFIC_LABEL_CORRECTION"
    ) {
        equity = normalizedInsuranceFunds.shareholdersFunds;
    }

    const isInsuranceCompany = [
        grossPremiumsWritten,
        netPremiumWritten,
        netPremiumIncome,
        premiumEarned,
        policyholdersFunds
    ].some(value => value !== null);

    let insuranceFundamentals = null;

    if (isInsuranceCompany) {
        const insuranceAttributionDifference =
            parentAttributableProfit !== null &&
            nonControllingInterestsProfit !== null &&
            insuranceProfitAfterTax !== null
                ? parentAttributableProfit +
                  nonControllingInterestsProfit -
                  insuranceProfitAfterTax
                : null;

        let insuranceAttributionStatus = "NOT_REPORTED";

        const hasParentProfit = parentAttributableProfit !== null;
        const hasNciProfit = nonControllingInterestsProfit !== null;
        const hasInsurancePat = insuranceProfitAfterTax !== null;

        if (hasParentProfit || hasNciProfit) {
            if (
                !hasParentProfit ||
                !hasNciProfit ||
                !hasInsurancePat
            ) {
                insuranceAttributionStatus = "INCOMPLETE";
            } else {
                insuranceAttributionStatus =
                    Math.abs(insuranceAttributionDifference) <= 1
                        ? "VERIFIED"
                        : "MISMATCH";
            }
        }

        insuranceFundamentals = {
            periodStart: PERIOD_START,
            periodEnd: PERIOD_END,
            currency: "INR",
            amountUnit: "INR_CRORE",

            grossPremiumsWritten: toCrore(grossPremiumsWritten),
            netPremiumWritten: toCrore(netPremiumWritten),
            netPremiumIncome: toCrore(netPremiumIncome),

            grossPremiumIncome: toCrore(grossPremiumIncome),
            firstYearPremiumIncome: toCrore(firstYearPremiumIncome),
            renewalPremiumIncome: toCrore(renewalPremiumIncome),
            singlePremiumIncome: toCrore(singlePremiumIncome),

            premiumEarned: toCrore(premiumEarned),

            investmentIncome: toCrore(investmentIncome),
            otherIncome: toCrore(insuranceOtherIncome),
            policyholdersAccountOtherIncome: toCrore(
                policyholdersAccountOtherIncome
            ),
            shareholdersAccountOtherIncome: toCrore(
                shareholdersAccountOtherIncome
            ),
            operatingIncome: toCrore(insuranceOperatingIncome),

            profitBeforeTax: toCrore(insuranceProfitBeforeTax),
            profitAfterTax: toCrore(insuranceProfitAfterTax),

            parentAttributableProfit: toCrore(parentAttributableProfit),
            nonControllingInterestsProfit: toCrore(nonControllingInterestsProfit),
            profitAttributionDifference: toCrore(
                insuranceAttributionDifference
            ),
            profitAttributionStatus: insuranceAttributionStatus,

            eps: insuranceEps === null
                ? null
                : Number(insuranceEps.toFixed(4)),

            totalAssets: toCrore(assets),
            policyholdersFunds: toCrore(
                normalizedInsuranceFunds.policyholdersFunds
            ),
            shareholdersFunds: toCrore(
                normalizedInsuranceFunds.shareholdersFunds
            ),
            fundMapping: {
                status: normalizedInsuranceFunds.mappingStatus,
                reason: normalizedInsuranceFunds.mappingReason,
                rawXbrlPolicyholdersFundsInr: policyholdersFunds,
                rawXbrlShareholdersFundsInr: insuranceShareholdersFunds,
                rawXbrlAmountUnit: "INR"
            },
            operatingCashFlow: toCrore(operatingCashFlow)
        };
    }

    return {
        symbol,
        isin,
        company,
        auditStatus: getContextTextFact(
            root,
            "WhetherResultsAreAuditedOrUnaudited",
            d
        ),
        reportingBasisVerified: getContextTextFact(
            root,
            "NatureOfReportStandaloneConsolidated",
            d
        ),
        financialYearStart: PERIOD_START,
        financialYearEnd: PERIOD_END,
        revenue: toCrore(revenue),
        otherIncome: toCrore(otherIncome),
        totalIncome: toCrore(totalIncome),
        profitBeforeExceptionalItems: toCrore(profitBeforeExceptionalItems),
        exceptionalItems: toCrore(exceptionalItems),
        profitBeforeTax: toCrore(profitBeforeTax),
        continuingOperationsProfit: toCrore(continuingOperationsProfit),
        discontinuedOperationsProfit: toCrore(discontinuedOperationsProfit),
        shareOfProfitLossAssociatesAndJointVentures: toCrore(shareOfProfitLossAssociatesAndJointVentures),
        otherComprehensiveIncome: toCrore(otherComprehensiveIncome),
        netProfit: toCrore(netProfit),
        netProfitSource,
        parentAttributableProfit: toCrore(parentAttributableProfit),
        nonControllingInterestsProfit: toCrore(nonControllingInterestsProfit),
        periodProfit: toCrore(periodProfit),
        profitAttributionDifferenceInr: profitAttributionDifference,
        profitAttributionDifference: toCrore(profitAttributionDifference),
        profitAttributionReconciliationStatus,
        profitAttributionReviewRequired,
        profitAttributionReviewReason,        eps: eps === null ? null : Number(eps.toFixed(4)),
        totalAssets: toCrore(assets),
        totalDebt: toCrore(debt),
        shareholdersEquity: toCrore(equity),
        operatingCashFlow: toCrore(operatingCashFlow),
        insuranceFundamentals
    };
}
async function getNseFilings() {
    const headers = {
        "User-Agent": "Mozilla/5.0",
        "Accept": "application/json, text/plain, */*",
        "Referer": "https://www.nseindia.com/companies-listing/corporate-integrated-filing",
        "X-Requested-With": "XMLHttpRequest"
    };

    const all = [];
    const seen = new Set();
    const pageSize = 1000;
    const maxPages = 20;

    for (let pageNumber = 1; pageNumber <= maxPages; pageNumber++) {
        const params = new URLSearchParams({
            index: "equities",
            type: "Integrated Filing- Financials",
            period_ended: PERIOD_API,
            page: String(pageNumber),
            size: String(pageSize)
        });

        const url =
            "https://www.nseindia.com/api/integrated-filing-results?" +
            params.toString().replace(/\+/g, "%20");

        const body = await curlRequest(url, headers, 60000);
        const result = JSON.parse(body);

        if (!Array.isArray(result.data)) {
            throw new Error(
                "Invalid NSE filings response on page " + pageNumber
            );
        }

        const received = result.data.length;

        for (const row of result.data) {
            const key = [
                row.xbrl || "",
                row.symbol || "",
                row.qe_Date || "",
                row.audited || "",
                row.consolidated || ""
            ].join("|");

            if (!seen.has(key)) {
                seen.add(key);
                all.push(row);
            }
        }

        console.log(
            "Downloaded NSE page " + pageNumber +
            ": received " + received +
            ", unique total " + all.length +
            ", API totalCount " + result.totalCount
        );

        if (received < pageSize) {
            console.log("NSE pagination complete.");
            break;
        }

        if (pageNumber === maxPages) {
            throw new Error(
                "NSE pagination reached safety limit of " + maxPages +
                " pages. Results may be incomplete."
            );
        }
    }

    return all.filter(row =>
        String(row.qe_Date).toUpperCase() === "31-MAR-2026" &&
        String(row.audited).toUpperCase() === "AUDITED" &&
        String(row.consolidated).toUpperCase() === "CONSOLIDATED" &&
        row.xbrl &&
        !String(row.xbrl).endsWith("/null")
    );
}

async function downloadXml(url) {
    let lastError;

    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            return await curlRequest(url, {
                "User-Agent": "Mozilla/5.0",
                "Accept": "*/*",
                "Referer": "https://www.nseindia.com/"
            }, 60000);
        } catch (error) {
            lastError = error;
            console.log("XBRL download attempt " + attempt +
                " failed: " + error.message);

            if (attempt < 3) {
                await new Promise(resolve =>
                    setTimeout(resolve, attempt * 1000)
                );
            }
        }
    }

    throw lastError;
}

async function runWithLimit(items, limit, worker) {
    let next = 0;
    const results = new Array(items.length);

    async function runWorker() {
        while (true) {
            const index = next++;
            if (index >= items.length) return;

            try {
                results[index] = await worker(items[index], index);
            } catch (error) {
                const message = String(error.message || error);

                const isDownloadError =
                    /cURL request failed|HTTP status|Could not resolve host|Connection was reset|timed out/i
                        .test(message);

                const isContextError =
                    /Annual duration or year-end context missing/i
                        .test(message);

                results[index] = {
                    status: isDownloadError
                        ? "DOWNLOAD_ERROR"
                        : isContextError
                            ? "ANNUAL_CONTEXT_MISSING"
                            : "XBRL_PARSE_OR_VALIDATION_ERROR",
                    error: message,
                    symbol: items[index].symbol,
                    sourceUrl: items[index].xbrl
                };
            }

            if ((index + 1) % 25 === 0) {
                console.log(
                    `Processed ${index + 1}/${items.length} filings`
                );
            }
        }
    }

    await Promise.all(
        Array.from({ length: limit }, () => runWorker())
    );

    return results;
}

async function main() {
    console.log("\n--- STOCKAI BULK FUNDAMENTALS PREVIEW ---");
    console.log("Financial year:", PERIOD_START, "to", PERIOD_END);
    console.log("Mode: PREVIEW ONLY - NO DATABASE WRITES\n");

    const [listings] = await pool.query(`
        SELECT symbol, company_name, exchange, isin
        FROM exchange_directory
        WHERE listing_status = 'ACTIVE'
          AND isin IS NOT NULL
          AND isin <> ''
    `);

    const existingRows = await pool.query(`
        SELECT symbol
        FROM company_fundamentals
        WHERE period_type = 'ANNUAL'
          AND reporting_basis = 'CONSOLIDATED'
          AND period_end = ?
    `, [PERIOD_END]);

    const existing = new Set(
        existingRows[0].map(row => String(row.symbol).toUpperCase())
    );

    const byIsin = new Map();

    for (const listing of listings) {
        const isin = String(listing.isin).trim().toUpperCase();

        if (!byIsin.has(isin)) byIsin.set(isin, []);
        byIsin.get(isin).push(listing);
    }

    console.log("Active listings loaded:", listings.length);
    console.log("Unique listing ISINs:", byIsin.size);
    console.log("Existing annual records:", existing.size);

    let filings = [];
    let offlineMode = false;

    try {
        filings = await getNseFilings();
    } catch (error) {
        offlineMode = true;

        console.log(
            "\nNSE filing API unavailable:",
            String(error.message || error)
        );

        console.log("Switching to LOCAL CACHE-ONLY preview mode.");
    }

    console.log("\nEligible NSE filings:", filings.length);

    // Latest audited consolidated filing per NSE symbol.
    const latestBySymbol = new Map();

    for (const filing of filings) {
        const symbol = String(filing.symbol || "").trim().toUpperCase();
        if (!symbol) continue;

        const previous = latestBySymbol.get(symbol);

        if (
            !previous ||
            parseDate(filing.creation_Date) >
                parseDate(previous.creation_Date)
        ) {
            latestBySymbol.set(symbol, filing);
        }
    }

    const selected = offlineMode
        ? fs.readdirSync(__dirname)
            .filter(name => /^.+-source\.xml$/i.test(name))
            .map(name => ({
                symbol: name.replace(/-source\.xml$/i, "").toUpperCase(),
                xbrl: null,
                creation_Date: null,
                type_Sub: "LOCAL CACHE - LATEST FILING UNVERIFIED"
            }))
        : [...latestBySymbol.values()];

    if (offlineMode) {
        console.log(
            "Local cached XML files discovered:",
            selected.length
        );
    }

    // Manually verified NSE XBRL fallback.
    // Add only when the NSE API selection omits this symbol.
    if (!offlineMode && !latestBySymbol.has("LLOYDSENT")) {
        selected.push({
            symbol: "LLOYDSENT",
            xbrl: "https://nsearchives.nseindia.com/corporate/xbrl/INTEGRATED_FILING_INDAS_1664952_08052026055512_WEB.xml",
            creation_Date: "08-May-2026 05:55:12",
            type_Sub: "MANUALLY VERIFIED NSE XBRL FALLBACK"
        });

        console.log("Added verified fallback filing: LLOYDSENT");
    }

    console.log("Unique filing symbols:", selected.length);
    console.log("\nDownloading and validating XBRL files...");

    const results = await runWithLimit(
        selected,
        CONCURRENCY,
        async filing => {
            const expectedSymbol = String(filing.symbol)
                .trim()
                .toUpperCase();

            const cacheFile = path.join(
                __dirname,
                expectedSymbol + "-source.xml"
            );

            let xml = null;
            let data = null;
            let cacheUsed = false;
            let cacheRejectionReason = null;
            let downloadError = null;

            function loadValidatedCache() {
                if (!fs.existsSync(cacheFile)) {
                    throw new Error("No local cache file exists");
                }

                const cachedXml = fs.readFileSync(cacheFile, "utf8");
                const cachedData = extractFinancials(cachedXml);

                const cachedSymbol = String(
                    cachedData.symbol || ""
                ).trim().toUpperCase();

                const cachedIsin = String(
                    cachedData.isin || ""
                ).trim().toUpperCase();

                const isinListings = byIsin.get(cachedIsin) || [];

                const identityMatches = isinListings.some(
                    item =>
                        String(item.symbol).trim().toUpperCase() ===
                        expectedSymbol
                );

                if (cachedSymbol !== expectedSymbol) {
                    throw new Error(
                        "Cached XML symbol does not match selected symbol"
                    );
                }

                if (!cachedIsin || !identityMatches) {
                    throw new Error(
                        "Cached XML ISIN does not match the active listing"
                    );
                }

                return {
                    xml: cachedXml,
                    data: cachedData
                };
            }

            if (offlineMode) {
                // Offline mode: cache-only, always marked unverified.
                try {
                    const cached = loadValidatedCache();
                    xml = cached.xml;
                    data = cached.data;
                    cacheUsed = true;

                    cacheRejectionReason =
                        "NSE filing API unavailable; latest filing could not be verified";

                    console.log(
                        "Using validated offline cache for " + expectedSymbol +
                        " (latest filing not verified)"
                    );
                } catch (error) {
                    return {
                        status: "CACHE_REJECTED_OFFLINE",
                        symbol: expectedSymbol,
                        error: String(error.message || error)
                    };
                }
            } else {
                // Online mode: always attempt the selected latest NSE filing first.
                try {
                    xml = await downloadXml(filing.xbrl);
                } catch (error) {
                    downloadError = String(error.message || error);

                    console.log(
                        "Latest NSE download failed for " + expectedSymbol +
                        ": " + downloadError
                    );

                    // Cache is permitted only when the download itself fails.
                    try {
                        const cached = loadValidatedCache();
                        xml = cached.xml;
                        data = cached.data;
                        cacheUsed = true;

                        cacheRejectionReason =
                            "Latest NSE filing download failed: " + downloadError;

                        console.log(
                            "Using validated cache fallback for " + expectedSymbol +
                            " (latest filing not verified)"
                        );
                    } catch (cacheError) {
                        return {
                            status: "DOWNLOAD_ERROR",
                            symbol: expectedSymbol,
                            sourceUrl: filing.xbrl,
                            error: downloadError,
                            cacheError: String(cacheError.message || cacheError)
                        };
                    }
                }

                // A successfully downloaded but invalid XML must not be
                // replaced silently with an older cached filing.
                if (!cacheUsed) {
                    data = extractFinancials(xml);
                }
            }
            if (!data.symbol || !data.isin || !data.company) {
                return {
                    status: "IDENTITY_MISSING",
                    symbol: filing.symbol,
                    sourceUrl: filing.xbrl
                };
            }

            const filingSymbol = String(filing.symbol).toUpperCase();

            if (data.symbol.toUpperCase() !== filingSymbol) {
                return {
                    status: "SYMBOL_MISMATCH",
                    symbol: filingSymbol,
                    xmlSymbol: data.symbol,
                    isin: data.isin,
                    sourceUrl: filing.xbrl
                };
            }

            const matches = byIsin.get(data.isin.toUpperCase()) || [];

            if (!matches.length) {
                return {
                    status: "ISIN_NOT_IN_LISTINGS",
                    symbol: data.symbol,
                    isin: data.isin,
                    company: data.company,
                    sourceUrl: filing.xbrl
                };
            }

            const symbolMatches = matches.filter(
                item => String(item.symbol).toUpperCase() ===
                    data.symbol.toUpperCase()
            );

            if (!symbolMatches.length) {
                return {
                    status: "ISIN_SYMBOL_MISMATCH",
                    symbol: data.symbol,
                    isin: data.isin,
                    company: data.company,
                    listingSymbols: [
                        ...new Set(matches.map(item => item.symbol))
                    ],
                    sourceUrl: filing.xbrl
                };
            }

            const nameMatches = symbolMatches.filter(
                item => normalize(item.company_name) ===
                    normalize(data.company)
            );

            const nameMatchWarning = nameMatches.length === 0
                ? "ISIN and symbol match, but company names differ"
                : null;

            const missingFields = [
                "revenue",
                "netProfit",
                "eps",
                "totalAssets",
                "shareholdersEquity"
            ].filter(key => data[key] === null);

            const record = {
                ...data,
                periodType: "ANNUAL",
                reportingBasis: "CONSOLIDATED",
                periodEnd: PERIOD_END,
                currency: "INR",
                amountUnit: "INR_CRORE",
                sourceName: cacheUsed
                    ? "Local cached NSE XBRL - latest filing unverified"
                    : "NSE Audited Consolidated XBRL FY 2025-26",
                sourceUrl: cacheUsed ? null : filing.xbrl,
                sourceFile: cacheUsed
                    ? path.basename(cacheFile)
                    : null,
                selectedFilingUrl: filing.xbrl,
                filingType: cacheUsed
                    ? "CACHED XBRL - ORIGINAL FILING METADATA UNVERIFIED"
                    : filing.type_Sub,
                filingCreated: cacheUsed
                    ? null
                    : filing.creation_Date,
                latestFilingVerified: !cacheUsed,
                cacheValidationWarning: cacheUsed
                    ? "Cached XML passed identity, period, audit and basis checks, but its match to the latest NSE filing is unverified"
                    : cacheRejectionReason,
                nameMatchWarning,
                matchedExchanges: [
                    ...new Set(symbolMatches.map(item => item.exchange))
                ],
                verificationStatus: "PENDING"
            };

            if (data.insuranceFundamentals) {
                return {
                    status: "INSURANCE_PREVIEW_ONLY",
                    symbol: data.symbol,
                    reason:
                        "Insurance financial metrics are isolated for separate review. " +
                        "This record is not eligible for standard fundamentals import.",
                    record
                };
            }

            if (existing.has(data.symbol.toUpperCase())) {
                return {
                    status: "EXISTING_RECORD_SKIPPED",
                    record
                };
            }

            if (data.profitAttributionReviewRequired) {
                return {
                    status: "MANUAL_PROFIT_REVIEW",
                    symbol: data.symbol,
                    reason: data.profitAttributionReviewReason,
                    record
                };
            }

            if (missingFields.length) {
                return {
                    status: "INCOMPLETE_FINANCIAL_DATA",
                    symbol: data.symbol,
                    isin: data.isin,
                    missingFields,
                    record
                };
            }

            if (
                data.shareholdersEquity !== null &&
                data.shareholdersEquity < 0
            ) {
                return {
                    status: "MANUAL_BALANCE_SHEET_REVIEW",
                    symbol: data.symbol,
                    reason:
                        "Negative shareholders' equity: " +
                        data.shareholdersEquity +
                        " INR crore. Manual financial review required.",
                    record
                };
            }

            if (
                data.operatingCashFlow !== null &&
                data.operatingCashFlow < 0
            ) {
                return {
                    status: "MANUAL_CASH_FLOW_REVIEW",
                    symbol: data.symbol,
                    reason:
                        "Negative operating cash flow: " +
                        data.operatingCashFlow +
                        " INR crore. Manual financial review required.",
                    record
                };
            }

            if (cacheUsed) {
                return {
                    status: "CACHED_LATEST_FILING_UNVERIFIED",
                    symbol: data.symbol,
                    record
                };
            }

            return {
                status: "READY_FOR_REVIEW",
                record
            };
        }
    );

    const counts = {};

    for (const result of results) {
        counts[result.status] = (counts[result.status] || 0) + 1;
    }

    const ready = results
        .filter(item => item.status === "READY_FOR_REVIEW")
        .map(item => item.record);

    const report = {
        generatedAt: new Date().toISOString(),
        mode: "PREVIEW_ONLY",
        financialYear: `${PERIOD_START} to ${PERIOD_END}`,
        eligibleFilingCount: filings.length,
        uniqueSymbols: selected.length,
        listingCount: listings.length,
        existingRecords: existing.size,
        statusCounts: counts,
        readyForReview: ready,
        insuranceResultCount: results.filter(
            item => item.status === "INSURANCE_PREVIEW_ONLY"
        ).length,
        insuranceResults: results.filter(
            item => item.status === "INSURANCE_PREVIEW_ONLY"
        ),
        allResults: results
    };

    const outputPath = path.join(
        __dirname,
        "bulk-fundamentals-preview-2026-03-31.json"
    );

    fs.writeFileSync(
        outputPath,
        JSON.stringify(report, null, 2),
        "utf8"
    );

    console.log("\n--- PREVIEW SUMMARY ---");
    console.table(
        Object.entries(counts).map(([status, count]) => ({
            status,
            count
        }))
    );

    console.log("\nReady for review:", ready.length);
    console.log("Existing records protected:", existing.size);
    console.log("\nPreview saved to:");
    console.log(outputPath);
    console.log("\nNO DATABASE RECORDS WERE INSERTED OR UPDATED.");
}

main()
    .catch(error => {
        console.error("\nBULK PREVIEW FAILED:", error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await pool.end();
    });

