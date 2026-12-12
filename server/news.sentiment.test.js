const test = require("node:test");
const assert = require("node:assert/strict");

const newsRouter = require("./news");
const analyzeHeadline = newsRouter.analyzeHeadline;

async function withMockedNewsFetch(mockFetch, run) {
    const originalFetch = global.fetch;

    global.fetch = mockFetch;

    try {
        await run();
    } finally {
        global.fetch = originalFetch;
    }
}

const sampleRss = `
<rss version="2.0">
  <channel>
    <item>
      <title>BEL secures additional defence orders</title>
      <source>Example Financial News</source>
      <link>https://example.com/bel-orders</link>
      <pubDate>Wed, 10 Dec 2026 10:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;


test("Live news retries after a temporary HTTP failure", async () => {
    let calls = 0;

    await withMockedNewsFetch(
        async () => {
            calls++;
            if (calls === 1) return { ok: false, status: 503 };

            return {
                ok: true,
                status: 200,
                text: async () => sampleRss,
            };
        },
        async () => {
            const news = await newsRouter.getLiveNews("BEL");
            assert.equal(calls, 2);
            assert.equal(news.length, 1);
        }
    );
});

test("Live news retries after a network failure", async () => {
    let calls = 0;

    await withMockedNewsFetch(
        async () => {
            calls++;
            if (calls === 1) throw new Error("Temporary network failure");

            return {
                ok: true,
                status: 200,
                text: async () => sampleRss,
            };
        },
        async () => {
            const news = await newsRouter.getLiveNews("BEL");
            assert.equal(calls, 2);
            assert.equal(news.length, 1);
        }
    );
});

test("Live news does not retry a permanent HTTP error", async () => {
    let calls = 0;

    await withMockedNewsFetch(
        async () => {
            calls++;
            return { ok: false, status: 404 };
        },
        async () => {
            await assert.rejects(
                newsRouter.getLiveNews("BEL"),
                /News provider returned HTTP 404/
            );
            assert.equal(calls, 1);
        }
    );
});

test("Live news does not retry a malformed feed", async () => {
    let calls = 0;

    await withMockedNewsFetch(
        async () => {
            calls++;
            return {
                ok: true,
                status: 200,
                text: async () => "<html>Unavailable</html>",
            };
        },
        async () => {
            await assert.rejects(
                newsRouter.getLiveNews("BEL"),
                /News provider returned an unexpected feed/
            );
            assert.equal(calls, 1);
        }
    );
});

test("Live news stops after two transient failures", async () => {
    let calls = 0;

    await withMockedNewsFetch(
        async () => {
            calls++;
            return { ok: false, status: 503 };
        },
        async () => {
            await assert.rejects(
                newsRouter.getLiveNews("BEL"),
                /News provider returned HTTP 503/
            );
            assert.equal(calls, 2);
        }
    );
});


test("Live news parses a successful RSS response", async () => {
    await withMockedNewsFetch(
        async (url, options) => {
            assert.match(url.toString(), /news\.google\.com\/rss\/search/);
            assert.match(url.searchParams.get("q"), /BEL/);
            assert.equal(options.headers["User-Agent"], "StockAI/1.0 financial-news-reader");

            return {
                ok: true,
                status: 200,
                text: async () => sampleRss,
            };
        },
        async () => {
            const news = await newsRouter.getLiveNews("BEL");

            assert.equal(news.length, 1);
            assert.equal(news[0].title, "BEL secures additional defence orders");
            assert.equal(news[0].source, "Example Financial News");
            assert.equal(news[0].url, "https://example.com/bel-orders");
            assert.equal(news[0].sentiment, "Positive");
        }
    );
});

test("Live news rejects an HTTP error response", async () => {
    await withMockedNewsFetch(
        async () => ({ ok: false, status: 503 }),
        async () => {
            await assert.rejects(
                newsRouter.getLiveNews("BEL"),
                /News provider returned HTTP 503/
            );
        }
    );
});

test("Live news rejects an unexpected feed format", async () => {
    await withMockedNewsFetch(
        async () => ({
            ok: true,
            status: 200,
            text: async () => "<html>Unavailable</html>",
        }),
        async () => {
            await assert.rejects(
                newsRouter.getLiveNews("BEL"),
                /News provider returned an unexpected feed/
            );
        }
    );
});

test("Live news propagates a network failure", async () => {
    await withMockedNewsFetch(
        async () => {
            throw new Error("Simulated network unavailable");
        },
        async () => {
            await assert.rejects(
                newsRouter.getLiveNews("BEL"),
                /Simulated network unavailable/
            );
        }
    );
});

test("Live news propagates an aborted fetch", async () => {
    const abortError = new Error("The operation was aborted");
    abortError.name = "AbortError";

    await withMockedNewsFetch(
        async () => {
            throw abortError;
        },
        async () => {
            await assert.rejects(
                newsRouter.getLiveNews("BEL"),
                error => error.name === "AbortError"
            );
        }
    );
});

test("Positive business headline is classified as Positive", () => {
    const result = analyzeHeadline(
        "BEL secures additional orders worth Rs 619 crore"
    );

    assert.equal(result.sentiment, "Positive");
    assert.ok(result.sentimentScore > 0);
});

test("Negative price movement is classified as Negative", () => {
    const result = analyzeHeadline(
        "BEL shares fall sharply in today's trading"
    );

    assert.equal(result.sentiment, "Negative");
    assert.ok(result.sentimentScore < 0);
});

test("Headline without sentiment keywords is Neutral", () => {
    const result = analyzeHeadline(
        "Company announces board meeting next week"
    );

    assert.equal(result.sentiment, "Neutral");
    assert.equal(result.sentimentScore, 0);
});

test("Negative price movement outweighs positive business news", () => {
    const result = analyzeHeadline(
        "BEL shares fall despite record orders"
    );

    assert.equal(result.sentiment, "Negative");
});

test("Empty headline safely returns Neutral", () => {
    const result = analyzeHeadline("");

    assert.equal(result.sentiment, "Neutral");
    assert.equal(result.sentimentScore, 0);
});

test("No profit growth is not classified as Positive", () => {
    const result = analyzeHeadline("BEL reports no profit growth");
    assert.equal(result.sentiment, "Negative");
});

test("Denial of fraud allegations is not classified as Negative", () => {
    const result = analyzeHeadline("BEL denies fraud allegations");
    assert.equal(result.sentiment, "Neutral");
});

test("No loss is interpreted as a positive signal", () => {
    const result = analyzeHeadline("BEL reports no loss this quarter");
    assert.equal(result.sentiment, "Positive");
});

test("Positive price movement and weak results remain mixed", () => {
    const result = analyzeHeadline(
        "BEL shares rise after weak quarterly results"
    );
    assert.equal(result.sentiment, "Neutral");
});

test("Negation does not cross a semicolon", () => {
    const result = analyzeHeadline("No concerns; gain");

    assert.equal(result.sentiment, "Positive");
});

test("Negation does not cross a sentence boundary", () => {
    const result = analyzeHeadline("No concerns. gain");

    assert.equal(result.sentiment, "Positive");
});

test("Debt reduction following repayment is Positive", () => {
    const result = analyzeHeadline(
        "BEL debt decreases following repayment"
    );
    assert.equal(result.sentiment, "Positive");
});

test("Production cost reduction is Positive", () => {
    const result = analyzeHeadline(
        "BEL cuts production costs by 15%"
    );
    assert.equal(result.sentiment, "Positive");
});

test("Failure to secure an expected contract is Negative", () => {
    const result = analyzeHeadline(
        "BEL fails to secure expected defence contract"
    );
    assert.equal(result.sentiment, "Negative");
});

test("Denial of financial fraud reports is Neutral", () => {
    const result = analyzeHeadline(
        "BEL denies reports of financial fraud"
    );
    assert.equal(result.sentiment, "Neutral");
});

test("Declining demand is Negative", () => {
    const result = analyzeHeadline(
        "BEL warns of declining demand"
    );
    assert.equal(result.sentiment, "Negative");
});

test("Higher margins and improved cash flow are Positive", () => {
    const result = analyzeHeadline(
        "BEL reports higher margins and improved cash flow"
    );
    assert.equal(result.sentiment, "Positive");
});

test("Near-identical headlines about the same order are deduplicated", () => {
    const isDuplicate = newsRouter.isDuplicateHeadline;

    const first = {
        title: "Bharat Electronics wins ₹619 crore defence orders"
    };

    const second = {
        title: "Bharat Electronics bags additional orders worth Rs 619 crore since November 6"
    };

    assert.equal(isDuplicate(second, [first]), true);
});

test("Distinct company news stories are not deduplicated", () => {
    const isDuplicate = newsRouter.isDuplicateHeadline;

    const first = {
        title: "Bharat Electronics wins ₹619 crore defence orders"
    };

    const second = {
        title: "Bharat Electronics reports higher quarterly revenue"
    };

    assert.equal(isDuplicate(second, [first]), false);
});

test("An empty headline is safely treated as a duplicate", () => {
    assert.equal(
        newsRouter.isDuplicateHeadline({ title: "" }, []),
        true
    );
});

test("Reliance coal gasification investment headlines are deduplicated", () => {
    const first = "Reliance Industries to Invest INR 43,000 Crore in Andhra Pradesh Coal Gasification Project";
    const second = "RIL plans ₹43,000 crore investment in Andhra coal gasification project";

    assert.equal(
        newsRouter.isDuplicateHeadline({ title: second }, [{ title: first }]),
        true
    );
});

test("Equivalent comma-formatted investment amounts are deduplicated", () => {
    const first = "Reliance Industries invests INR 43,000 crore in Andhra Pradesh coal gasification project";
    const second = "RIL plans ₹43000 crore investment in Andhra coal gasification project";

    assert.equal(
        newsRouter.isDuplicateHeadline(second, [first]),
        true
    );
});

test("Different investment amounts are not deduplicated", () => {
    const first = "Reliance invests ₹43,000 crore in Andhra Pradesh coal gasification project";
    const second = "Reliance invests ₹45,000 crore in Andhra Pradesh coal gasification project";

    assert.equal(
        newsRouter.isDuplicateHeadline(second, [first]),
        false
    );
});
test("TCS Bosch technology unit headlines are deduplicated", () => {
    const first = "TCS in talks for Bosch India tech unit in 3,000-employee deal: report";
    const second = "TCS in talks to acquire Bosch's India tech operations, potentially absorbing 3,000 employees";

    assert.equal(
        newsRouter.isDuplicateHeadline({ title: second }, [{ title: first }]),
        true
    );
});

test("TCS Bosch sale and acquisition headlines are deduplicated", () => {
    const first = "TCS in talks to acquire Bosch India tech operations";
    const second = "Bosch may sell part of Indian tech arm to TCS";

    assert.equal(
        newsRouter.isDuplicateHeadline({ title: second }, [{ title: first }]),
        true
    );
});

test("SBI Clerk prelims result coverage is deduplicated", () => {
    const first = "SBI Clerk Prelims Result 2026 Out? Check Download Steps, Scorecard Details and Mains Exam Date";
    const second = "SBI Clerk Prelims Result 2026 Declared, Mains Admit Card Out - Check Link and Qualifying Status";

    assert.equal(
        newsRouter.isDuplicateHeadline({ title: second }, [{ title: first }]),
        true
    );
});

test("Different Reliance business events are not deduplicated", () => {
    const first = "Reliance Industries invests in Andhra Pradesh coal gasification project";
    const second = "Reliance Industries shares gain after JPMorgan raises price target";

    assert.equal(
        newsRouter.isDuplicateHeadline({ title: second }, [{ title: first }]),
        false
    );
});

test("Different SBI Clerk recruitment events are not deduplicated", () => {
    const first = "SBI Clerk Prelims Result 2026 declared";
    const second = "SBI Clerk application registration begins for new vacancies";

    assert.equal(
        newsRouter.isDuplicateHeadline({ title: second }, [{ title: first }]),
        false
    );
});


test("Bunnings 350 technology job headlines are deduplicated", () => {
    const titles = [
        "Bunnings cuts 350 tech jobs, shifts work to TCS teams in India - TechGig",
        "Bunnings Cuts 350 Tech Jobs, Hands Work to Tata Consultancy Services - BigGo Finance",
        "Bunnings to cut 350 technology jobs, shift work to TCS teams in India and Philippines - People Matters - HR News"
    ];

    const accepted = [];

    for (const title of titles) {
        const duplicate = newsRouter.isDuplicateHeadline(
            { title },
            accepted.map(title => ({ title }))
        );

        if (!duplicate) accepted.push(title);
    }

    assert.equal(accepted.length, 1);
});

test("Different Bunnings business events are not deduplicated", () => {
    const first = "Bunnings cuts 350 tech jobs and shifts work to TCS teams";
    const second = "Bunnings announces new store openings across Australia";

    assert.equal(
        newsRouter.isDuplicateHeadline({ title: second }, [{ title: first }]),
        false
    );
});

test("TCS tax collected at source headlines are excluded", () => {
    const filter = newsRouter.filterRelevantNews;
    const company = { symbol: "TCS", company_name: "Tata Consultancy Services" };

    const result = filter([
        { title: "Anthropic IPO: LRS, TCS and tax rules explained" },
        { title: "TCS Share Price Falls 2.03% after market update" },
        { title: "Tata Consultancy Services wins a major technology deal" },
    ], company);

    assert.equal(result.length, 2);
    assert.ok(result.some(x => x.title.includes("Share Price")));
    assert.ok(result.some(x => x.title.includes("technology deal")));
});

test("BEL recruitment headlines are excluded while order news remains", () => {
    const filter = newsRouter.filterRelevantNews;
    const company = { symbol: "BEL", company_name: "Bharat Electronics Limited" };

    const result = filter([
        { title: "Bharat Electronics Limited Probationary Engineer Recruitment 2026" },
        { title: "Bharat Electronics bags additional defence orders worth Rs 619 crore" },
    ], company);

    assert.equal(result.length, 1);
    assert.match(result[0].title, /defence orders/i);
});

test("SBI exam and branch-opening headlines are excluded", () => {
    const filter = newsRouter.filterRelevantNews;
    const company = { symbol: "SBIN", company_name: "State Bank of India" };

    const result = filter([
        { title: "SBI Clerk Mains Admit Card 2026 Out" },
        { title: "SBI inaugurates its 28th branch in Ladakh" },
        { title: "SBI trades firm in down market, stock up 16% in November" },
    ], company);

    assert.equal(result.length, 1);
    assert.match(result[0].title, /stock up/i);
});

test("Reliance stories with the same broker and upside target are deduplicated", () => {
    const first = {
        title: "Missed the RIL rally? JPMorgan sees another 23% upside, highlights two key triggers"
    };
    const second = {
        title: "Reliance Industries shares: JPMorgan sees another 23% upside after rally"
    };

    assert.equal(
        newsRouter.isDuplicateHeadline(second, [first]),
        true
    );
});

test("Reliance stories with different upside targets are retained", () => {
    const first = {
        title: "JPMorgan sees another 23% upside in Reliance Industries"
    };
    const second = {
        title: "JPMorgan sees another 15% upside in Reliance Industries"
    };

    assert.equal(
        newsRouter.isDuplicateHeadline(second, [first]),
        false
    );
});

test("Bare BEL and TCS quote pages are excluded but detailed price news remains", () => {
    const filter = newsRouter.filterRelevantNews;

    const bel = filter([
        { title: "BEL Share Price - Upstox" },
        { title: "BEL Share Price In Focus After Rs 619 Crore Order Win" },
    ], { symbol: "BEL", company_name: "Bharat Electronics Limited" });

    const tcs = filter([
        { title: "TCS Share Price - Upstox" },
        { title: "TCS Share Price Falls 2.03% after market update" },
    ], { symbol: "TCS", company_name: "Tata Consultancy Services" });

    assert.equal(bel.length, 1);
    assert.equal(tcs.length, 1);
    assert.match(tcs[0].title, /Falls 2.03%/i);
});

test("SBI PO exam result headlines are excluded", () => {
    const result = newsRouter.filterRelevantNews([
        { title: "SBI PO 2026 Exam - Prelims Result Out, Cutoff" },
        { title: "SBI reports higher Q2 FY27 profit and net interest income" },
    ], { symbol: "SBIN", company_name: "State Bank of India" });

    assert.equal(result.length, 1);
    assert.match(result[0].title, /Q2 FY27/i);
});

test("Reliance same-broker upside and target-price coverage is deduplicated", () => {
    const first = {
        title: "Missed the RIL rally? JPMorgan sees another 23% upside, highlights two key triggers"
    };
    const second = {
        title: "Reliance Industries share rebound is not over yet, says JPMorgan. Target price set at Rs 1,675"
    };

    assert.equal(
        newsRouter.isDuplicateHeadline(second, [first]),
        true
    );
});

test("A stock rising in a falling market is Positive", () => {
    const result = analyzeHeadline(
        "SBI trades firm in down market, stock up 16% in Nov; brokerages stay upbeat"
    );
    assert.equal(result.sentiment, "Positive");
});

test("IT stocks rallying despite a global selloff is Positive", () => {
    const result = analyzeHeadline(
        "Indian IT Stocks Rally 1.96% as TCS, Infosys and Tech Mahindra Gain Despite Global Tech Selloff"
    );
    assert.equal(result.sentiment, "Positive");
});

test("Shrinking brand value and biggest losers are Negative", () => {
    const result = analyzeHeadline(
        "AI gap hits India's brand value; top 100 shrink 12%, TCS among biggest losers"
    );
    assert.equal(result.sentiment, "Negative");
});

test("Reliance investment announcement is Positive", () => {
    const result = analyzeHeadline(
        "Reliance Industries to Invest INR 43,000 Crore in Andhra Pradesh Coal Gasification Project"
    );
    assert.equal(result.sentiment, "Positive");
});

test("A stock-specific price fall remains Negative", () => {
    const result = analyzeHeadline(
        "TCS Share Price Falls 2.03%: Price Action and Valuation"
    );
    assert.equal(result.sentiment, "Negative");
});


// Sentiment improvement regression tests
test("Unqualified plant investment announcement is Neutral", () => {
    const result = analyzeHeadline(
        "Company announces investment of Rs 500 crore in a new plant"
    );
    assert.equal(result.sentiment, "Neutral");
});

test("Investment funding requirement is not automatically Positive", () => {
    const result = analyzeHeadline(
        "Company faces a Rs 500 crore investment requirement"
    );
    assert.equal(result.sentiment, "Neutral");
});

test("Sharp increase in company debt is Negative", () => {
    const result = analyzeHeadline(
        "Company debt rises sharply"
    );
    assert.equal(result.sentiment, "Negative");
});

test("Revenue growth with falling profit is Neutral", () => {
    const result = analyzeHeadline(
        "Company reports record revenue but profit falls"
    );
    assert.equal(result.sentiment, "Neutral");
});

test("No decline in revenue is not automatically Positive", () => {
    const result = analyzeHeadline(
        "Company reports no decline in revenue"
    );
    assert.equal(result.sentiment, "Neutral");
});
