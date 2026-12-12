const { getMarketHolidayStatus, getIndiaDateParts } = require("./market-holidays");

function getMarketStatus(exchange = "NSE", date = new Date()) {
    const holiday = getMarketHolidayStatus(date, exchange);
    const parts = getIndiaDateParts(date);

    const minutesSinceMidnight =
        Number(parts.hour) * 60 + Number(parts.minute);

    const withinScheduledHours =
        holiday.holidayStatus === "VERIFIED" &&
        holiday.isTradingDay === true &&
        minutesSinceMidnight >= 555 &&
        minutesSinceMidnight <= 930;

    let status;

    if (holiday.holidayStatus !== "VERIFIED") {
        status = "Exchange holiday calendar not verified";
    } else if (holiday.isExchangeHoliday) {
        status = `Exchange holiday: ${holiday.holidayName}`;
    } else if (holiday.specialSession) {
        status = `Special session scheduled: ${holiday.specialSession}`;
    } else if (!holiday.isTradingDay) {
        status = "Weekend - market closed";
    } else if (withinScheduledHours) {
        status = "Within scheduled trading hours";
    } else {
        status = "Outside scheduled trading hours";
    }

    return {
        market: "Indian Equity Market",
        exchange: holiday.exchange,
        marketDate: holiday.marketDate,
        status,
        isWithinScheduledHours: withinScheduledHours,
        isTradingDay: holiday.isTradingDay,
        isExchangeHoliday: holiday.isExchangeHoliday,
        holidayName: holiday.holidayName,
        specialSession: holiday.specialSession,
        scheduledTradingHours: "Monday-Friday, 09:15-15:30 IST",
        timezone: "Asia/Kolkata",
        holidayStatus: holiday.holidayStatus,
        calendarSource: holiday.calendarSource,
        calendarVerifiedOn: holiday.calendarVerifiedOn,
        lastUpdated: date.toISOString()
    };
}

module.exports = { getMarketStatus };