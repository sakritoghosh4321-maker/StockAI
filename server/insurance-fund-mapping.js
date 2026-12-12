function normalizeInsuranceFunds({
    symbol,
    isin,
    policyholdersFunds,
    shareholdersFunds
}) {
    const isVerifiedNiaclException =
        String(symbol || "").trim().toUpperCase() === "NIACL" &&
        String(isin || "").trim().toUpperCase() === "INE470Y01017";

    if (isVerifiedNiaclException) {
        return {
            policyholdersFunds: shareholdersFunds,
            shareholdersFunds: policyholdersFunds,
            rawXbrlPolicyholdersFunds: policyholdersFunds,
            rawXbrlShareholdersFunds: shareholdersFunds,
            mappingStatus: "COMPANY_SPECIFIC_LABEL_CORRECTION",
            mappingReason:
                "NIACL XBRL fund labels are reversed against its audited consolidated financial statements."
        };
    }

    return {
        policyholdersFunds,
        shareholdersFunds,
        rawXbrlPolicyholdersFunds: policyholdersFunds,
        rawXbrlShareholdersFunds: shareholdersFunds,
        mappingStatus: "SOURCE_LABELS_UNCHANGED",
        mappingReason: null
    };
}

module.exports = { normalizeInsuranceFunds };
