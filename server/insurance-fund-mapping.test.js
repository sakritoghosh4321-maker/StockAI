const test = require("node:test");
const assert = require("node:assert/strict");

const {
    normalizeInsuranceFunds
} = require("./insurance-fund-mapping");

test("NIACL corrects reversed XBRL insurance fund labels", () => {
    const result = normalizeInsuranceFunds({
        symbol: "NIACL",
        isin: "INE470Y01017",
        policyholdersFunds: 3905.32,
        shareholdersFunds: 10010.07
    });

    assert.equal(result.policyholdersFunds, 10010.07);
    assert.equal(result.shareholdersFunds, 3905.32);
    assert.equal(result.rawXbrlPolicyholdersFunds, 3905.32);
    assert.equal(result.rawXbrlShareholdersFunds, 10010.07);
    assert.equal(
        result.mappingStatus,
        "COMPANY_SPECIFIC_LABEL_CORRECTION"
    );
    assert.ok(result.mappingReason);
});

test("GICRE keeps its original XBRL fund labels", () => {
    const result = normalizeInsuranceFunds({
        symbol: "GICRE",
        isin: "INE481Y01014",
        policyholdersFunds: 21563.68,
        shareholdersFunds: 11184.38
    });

    assert.equal(result.policyholdersFunds, 21563.68);
    assert.equal(result.shareholdersFunds, 11184.38);
    assert.equal(result.mappingStatus, "SOURCE_LABELS_UNCHANGED");
    assert.equal(result.mappingReason, null);
});

test("LICI keeps its original XBRL fund labels", () => {
    const result = normalizeInsuranceFunds({
        symbol: "LICI",
        isin: "INE0J1Y01017",
        policyholdersFunds: 5729435.58,
        shareholdersFunds: 176880.61
    });

    assert.equal(result.policyholdersFunds, 5729435.58);
    assert.equal(result.shareholdersFunds, 176880.61);
    assert.equal(result.mappingStatus, "SOURCE_LABELS_UNCHANGED");
});

test("NIACL symbol with a different ISIN is not corrected", () => {
    const result = normalizeInsuranceFunds({
        symbol: "NIACL",
        isin: "WRONG_ISIN",
        policyholdersFunds: 3905.32,
        shareholdersFunds: 10010.07
    });

    assert.equal(result.policyholdersFunds, 3905.32);
    assert.equal(result.shareholdersFunds, 10010.07);
    assert.equal(result.mappingStatus, "SOURCE_LABELS_UNCHANGED");
});

test("NIACL ISIN with a different symbol is not corrected", () => {
    const result = normalizeInsuranceFunds({
        symbol: "OTHER",
        isin: "INE470Y01017",
        policyholdersFunds: 3905.32,
        shareholdersFunds: 10010.07
    });

    assert.equal(result.policyholdersFunds, 3905.32);
    assert.equal(result.shareholdersFunds, 10010.07);
    assert.equal(result.mappingStatus, "SOURCE_LABELS_UNCHANGED");
});
