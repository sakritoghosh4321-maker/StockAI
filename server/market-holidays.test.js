const test = require("node:test");
const assert = require("node:assert/strict");

const {
    HOLIDAY_CALENDAR,
    getMarketHolidayStatus
} = require("./market-holidays");

test("NSE 2026 calendar contains 16 listed holidays", () => {
    assert.equal(Object.keys(HOLIDAY_CALENDAR.NSE[2026].holidays).length, 16);
});

test("BSE 2026 calendar contains 15 listed holidays", () => {
    assert.equal(Object.keys(HOLIDAY_CALENDAR.BSE[2026].holidays).length, 15);
});

test("November 24 is a holiday on both exchanges", () => {
    const date = new Date("2026-11-24T06:00:00.000Z");

    assert.equal(getMarketHolidayStatus(date, "NSE").isExchangeHoliday, true);
    assert.equal(getMarketHolidayStatus(date, "BSE").isExchangeHoliday, true);
});

test("November 23 is a regular trading weekday", () => {
    const result = getMarketHolidayStatus(
        new Date("2026-11-23T06:00:00.000Z"),
        "NSE"
    );

    assert.equal(result.isExchangeHoliday, false);
    assert.equal(result.isTradingDay, true);
});

test("Saturday is not a trading day", () => {
    const result = getMarketHolidayStatus(
        new Date("2026-11-21T06:00:00.000Z"),
        "NSE"
    );

    assert.equal(result.isTradingDay, false);
});

test("November 8 special Muhurat session is identified separately", () => {
    const result = getMarketHolidayStatus(
        new Date("2026-11-08T06:00:00.000Z"),
        "NSE"
    );

    assert.equal(result.isTradingDay, false);
    assert.match(result.specialSession, /Muhurat Trading/);
});

test("Unknown calendar years remain unverified", () => {
    const result = getMarketHolidayStatus(
        new Date("2027-01-04T06:00:00.000Z"),
        "NSE"
    );

    assert.equal(result.holidayStatus, "NOT VERIFIED");
    assert.equal(result.isTradingDay, null);
});

test("Unsupported exchanges are rejected", () => {
    assert.throws(
        () => getMarketHolidayStatus(new Date(), "OTHER"),
        /Unsupported exchange/
    );
});
