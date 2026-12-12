const test = require("node:test");
const assert = require("node:assert/strict");

const { getMarketStatus } = require("./market-status");

const marketDate = "2026-11-23";

const testCases = [
    {
        name: "09:14 IST is outside scheduled trading hours",
        date: `${marketDate}T03:44:00.000Z`,
        expected: false,
        expectedStatus: "Outside scheduled trading hours"
    },
    {
        name: "09:15 IST is the inclusive start of trading hours",
        date: `${marketDate}T03:45:00.000Z`,
        expected: true,
        expectedStatus: "Within scheduled trading hours"
    },
    {
        name: "15:30 IST is the inclusive end of trading hours",
        date: `${marketDate}T10:00:00.000Z`,
        expected: true,
        expectedStatus: "Within scheduled trading hours"
    },
    {
        name: "15:31 IST is outside scheduled trading hours",
        date: `${marketDate}T10:01:00.000Z`,
        expected: false,
        expectedStatus: "Outside scheduled trading hours"
    }
];

for (const testCase of testCases) {
    test(testCase.name, () => {
        const date = new Date(testCase.date);
        const result = getMarketStatus("NSE", date);

        assert.equal(result.isWithinScheduledHours, testCase.expected);
        assert.equal(result.status, testCase.expectedStatus);
        assert.equal(result.marketDate, marketDate);
        assert.equal(result.exchange, "NSE");
        assert.equal(result.lastUpdated, date.toISOString());
        assert.equal(result.holidayStatus, "VERIFIED");
    });
}

test("BSE reports the same scheduled-hours boundaries", () => {
    const beforeOpen = getMarketStatus(
        "BSE",
        new Date(`${marketDate}T03:44:00.000Z`)
    );

    const atOpen = getMarketStatus(
        "BSE",
        new Date(`${marketDate}T03:45:00.000Z`)
    );

    const atClose = getMarketStatus(
        "BSE",
        new Date(`${marketDate}T10:00:00.000Z`)
    );

    const afterClose = getMarketStatus(
        "BSE",
        new Date(`${marketDate}T10:01:00.000Z`)
    );

    assert.equal(beforeOpen.isWithinScheduledHours, false);
    assert.equal(atOpen.isWithinScheduledHours, true);
    assert.equal(atClose.isWithinScheduledHours, true);
    assert.equal(afterClose.isWithinScheduledHours, false);
});

test("exchange holiday is reported as closed", () => {
    const result = getMarketStatus(
        "NSE",
        new Date("2026-11-24T05:00:00.000Z")
    );

    assert.equal(result.holidayStatus, "VERIFIED");
    assert.equal(result.isExchangeHoliday, true);
    assert.equal(result.isTradingDay, false);
    assert.equal(result.isWithinScheduledHours, false);
    assert.match(result.status, /^Exchange holiday:/);
});

test("weekend is reported as closed", () => {
    const result = getMarketStatus(
        "NSE",
        new Date("2026-11-28T05:00:00.000Z")
    );

    assert.equal(result.isTradingDay, false);
    assert.equal(result.isWithinScheduledHours, false);
    assert.equal(result.status, "Weekend - market closed");
});

test("special session is identified separately", () => {
    const result = getMarketStatus(
        "NSE",
        new Date("2026-11-08T05:00:00.000Z")
    );

    assert.equal(result.specialSession, "Diwali Muhurat Trading - special session");
    assert.equal(result.isWithinScheduledHours, false);
    assert.match(result.status, /^Special session scheduled:/);
});

test("unverified calendar year does not report scheduled trading hours", () => {
    const result = getMarketStatus(
        "NSE",
        new Date("2027-01-04T05:00:00.000Z")
    );

    assert.equal(result.holidayStatus, "NOT VERIFIED");
    assert.equal(result.isTradingDay, null);
    assert.equal(result.isExchangeHoliday, null);
    assert.equal(result.isWithinScheduledHours, false);
    assert.equal(result.status, "Exchange holiday calendar not verified");
    assert.equal(result.calendarSource, null);
});

test("unsupported exchange is rejected", () => {
    assert.throws(
        () => getMarketStatus("MCX", new Date(`${marketDate}T05:00:00.000Z`)),
        /Unsupported exchange/
    );
});

test("market status includes the scheduled hours and timezone", () => {
    const result = getMarketStatus(
        "NSE",
        new Date(`${marketDate}T05:00:00.000Z`)
    );

    assert.equal(
        result.scheduledTradingHours,
        "Monday-Friday, 09:15-15:30 IST"
    );
    assert.equal(result.timezone, "Asia/Kolkata");
    assert.equal(result.market, "Indian Equity Market");
    assert.ok(result.calendarSource);
    assert.ok(result.calendarVerifiedOn);
});