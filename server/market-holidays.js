const HOLIDAY_CALENDAR = {
    NSE: {
        2026: {
            source: "NSE Circular NSE/CMTR/71775 and updated NSE holiday calendar",
            verifiedOn: "2026-11-20",
            holidays: {
                "2026-01-15": "Municipal Corporation Election - Maharashtra",
                "2026-01-26": "Republic Day",
                "2026-03-03": "Holi",
                "2026-03-26": "Shri Ram Navami",
                "2026-03-31": "Shri Mahavir Jayanti",
                "2026-04-03": "Good Friday",
                "2026-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
                "2026-05-01": "Maharashtra Day",
                "2026-05-28": "Bakri Id",
                "2026-06-26": "Muharram",
                "2026-09-14": "Ganesh Chaturthi",
                "2026-10-02": "Mahatma Gandhi Jayanti",
                "2026-10-20": "Dussehra",
                "2026-11-10": "Diwali-Balipratipada",
                "2026-11-24": "Prakash Gurpurb Sri Guru Nanak Dev",
                "2026-12-25": "Christmas"
            },
            specialSessions: {
                "2026-11-08": "Diwali Muhurat Trading - special session"
            }
        }
    },
    BSE: {
        2026: {
            source: "BSE Notice 20251212-8",
            verifiedOn: "2026-11-20",
            holidays: {
                "2026-01-26": "Republic Day",
                "2026-03-03": "Holi",
                "2026-03-26": "Shri Ram Navami",
                "2026-03-31": "Shri Mahavir Jayanti",
                "2026-04-03": "Good Friday",
                "2026-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
                "2026-05-01": "Maharashtra Day",
                "2026-05-28": "Bakri Id",
                "2026-06-26": "Muharram",
                "2026-09-14": "Ganesh Chaturthi",
                "2026-10-02": "Mahatma Gandhi Jayanti",
                "2026-10-20": "Dussehra",
                "2026-11-10": "Diwali-Balipratipada",
                "2026-11-24": "Prakash Gurpurb Sri Guru Nanak Dev",
                "2026-12-25": "Christmas"
            },
            specialSessions: {
                "2026-11-08": "Diwali Muhurat Trading - special session"
            }
        }
    }
};

function getIndiaDateParts(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23"
    }).formatToParts(date);

    return Object.fromEntries(
        parts.map(part => [part.type, part.value])
    );
}

function getMarketHolidayStatus(date = new Date(), exchange = "NSE") {
    const normalizedExchange = String(exchange || "NSE").toUpperCase();

    if (!HOLIDAY_CALENDAR[normalizedExchange]) {
        throw new Error("Unsupported exchange. Use NSE or BSE.");
    }

    const parts = getIndiaDateParts(date);
    const marketDate = `${parts.year}-${parts.month}-${parts.day}`;
    const calendar = HOLIDAY_CALENDAR[normalizedExchange][Number(parts.year)];

    if (!calendar) {
        return {
            exchange: normalizedExchange,
            marketDate,
            holidayStatus: "NOT VERIFIED",
            isExchangeHoliday: null,
            isTradingDay: null,
            holidayName: null,
            specialSession: null,
            calendarSource: null,
            calendarVerifiedOn: null
        };
    }

    const holidayName = calendar.holidays[marketDate] || null;
    const specialSession = calendar.specialSessions?.[marketDate] || null;
    const isWeekend = ["Sat", "Sun"].includes(parts.weekday);

    return {
        exchange: normalizedExchange,
        marketDate,
        holidayStatus: "VERIFIED",
        isExchangeHoliday: Boolean(holidayName),
        isTradingDay: !holidayName && !isWeekend,
        holidayName,
        specialSession,
        calendarSource: calendar.source,
        calendarVerifiedOn: calendar.verifiedOn
    };
}

module.exports = {
    HOLIDAY_CALENDAR,
    getIndiaDateParts,
    getMarketHolidayStatus
};
