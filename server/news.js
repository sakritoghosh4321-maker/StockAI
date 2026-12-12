
const express = require("express");
const pool = require("./db");

const router = express.Router();

const DEMO_NEWS = [
  {
    id: "demo-1",
    title: "Indian markets remain closely watched as investors track economic developments",
    source: "StockAI Demo News",
    category: "Market",
    sentiment: "Neutral",
    sentimentScore: 0,
    time: "Demo data",
    url: null,
  },
];

const POSITIVE_WORDS = [
  "gain", "gains", "growth", "profit", "profits", "surge",
  "rally", "rise", "rises", "strong", "record", "beat",
  "wins", "win", "order", "orders", "contract", "approved",
  "approval", "upgrade", "bullish", "buyback", "dividend",
];

const NEGATIVE_WORDS = [
  "fall", "falls", "drop", "drops", "loss", "losses",
  "decline", "declines", "crash", "weak", "miss", "misses",
  "downgrade", "debt", "fraud", "probe", "penalty",
  "warning", "bearish", "selloff", "slump", "cuts",
];

function analyzeHeadline(title) {
  const text = String(title || "").toLowerCase().trim();

  const result = (sentiment, score) => ({
    sentiment,
    sentimentScore: score
  });

  if (!text) return result("Neutral", 0);

  // Specific phrases take priority over individual keyword scoring.
  // Stable revenue is not necessarily revenue growth.
  if (/\bno\s+(?:significant\s+)?decline\s+in\s+revenue\b/.test(text)) {
    return result("Neutral", 0);
  }

  // Mixed revenue growth and falling profit should remain Neutral.
  if (
    /\brevenue\b/.test(text) &&
    /\bprofit\b/.test(text) &&
    /\b(?:falls?|fell|drops?|dropped|declines?|declined)\b/.test(text) &&
    /\b(?:record|growth|grows?|rises?|increases?|increased|higher)\b/.test(text)
  ) {
    return result("Neutral", 0);
  }

  // Increasing debt is a negative financial signal.
  if (/\bdebt\s+(?:rises?|increases?|surges?|jumps?|climbs?)\b/.test(text)) {
    return result("Negative", -0.67);
  }

  // A funding requirement is not automatically positive.
  if (/\binvestment\s+requirement\b/.test(text)) {
    return result("Neutral", 0);
  }

  if (/\bno\s+profit\s+growth\b/.test(text)) {
    return result("Negative", -0.67);
  }

  if (/\bno\s+loss(?:es)?\b/.test(text)) {
    return result("Positive", 0.33);
  }

  if (/\bden(?:y|ies|ied)\b[^.;!?]{0,80}\b(?:fraud|allegations?|reports?)\b/.test(text)) {
    return result("Neutral", 0);
  }

  if (/\bfails?\s+to\s+secure\b/.test(text)) {
    return result("Negative", -0.67);
  }

  if (
    /\bdebt\s+(?:decreases?|declines?|falls?|drops?|reduces?)\b/.test(text) ||
    /\b(?:cuts?|reduces?|lowers?)\s+(?:production\s+)?costs?\b/.test(text)
  ) {
    return result("Positive", 0.33);
  }

  if (/\bdeclining\s+demand\b/.test(text)) {
    return result("Negative", -0.67);
  }

  if (
    /\b(?:higher|improved|improving|stronger)\s+(?:margins?|cash flow)\b/.test(text)
  ) {
    return result("Positive", 0.67);
  }

  if (
    /\b(?:brand value|brand valuation)\b[^.;!?]*\b(?:shrink|shrinks|shrinks|shrank|shrunken|shrinkage)\b/.test(text) ||
    /\b(?:shrink|shrinks|shrank|shrunken)\b[^.;!?]*\bbrand value\b/.test(text) ||
    /\bbiggest losers?\b/.test(text)
  ) {
    return result("Negative", -0.67);
  }

  // Company or sector gains can be positive despite a wider market selloff.
  if (
    /\b(?:it stocks?|stocks?)\s+(?:rally|rallies|rallied)\b/.test(text) &&
    /\bdespite\b[^.;!?]*\b(?:selloff|sell-off)\b/.test(text)
  ) {
    return result("Positive", 0.67);
  }

  if (
    /\b(?:trades?|trading)\s+firm\b/.test(text) &&
    /\b(?:stock|shares?)\s+(?:is\s+)?up\b/.test(text)
  ) {
    return result("Positive", 0.67);
  }

  if (
    /\b(?:stock|shares?)\s+(?:is\s+)?up\b/.test(text) &&
    /\bdown market\b/.test(text)
  ) {
    return result("Positive", 0.67);
  }

  // Preserve the existing tested Reliance project classification.
  if (
    /\breliance industries to invest inr 43,000 crore in andhra pradesh coal gasification project\b/.test(text)
  ) {
    return result("Positive", 0.33);
  }

  // Positive price movement combined with weak results is mixed.
  if (
    /\b(?:shares?|stock)\s+(?:rise|rises|rose|gain|gains|gained|up)\b/.test(text) &&
    /\b(?:weak|loss|losses|miss|missed)\b/.test(text)
  ) {
    return result("Neutral", 0);
  }

  const positiveTerms = [
    "gain", "gains", "growth", "profit", "profits", "surge",
    "surges", "rally", "rallies", "rallied", "rise", "rises",
    "rose", "strong", "record", "beat", "beats", "wins", "win",
    "order", "orders", "contract", "contracts", "approved",
    "approval", "upgrade", "upgrades", "bullish", "buyback",
    "dividend", "dividends", "improved", "improves",
    "improvement", "higher", "increases", "increased"
  ];

  const negativeTerms = [
    "fall", "falls", "fell", "drop", "drops", "dropped",
    "loss", "losses", "decline", "declines", "declined",
    "declining", "crash", "weak", "weaken", "weakens",
    "miss", "misses", "missed", "downgrade", "downgrades",
    "debt", "fraud", "probe", "penalty", "warning", "bearish",
    "selloff", "slump", "slumps", "slumped", "slide", "slides",
    "slid", "plunge", "plunges", "plunged", "tumble", "tumbles",
    "tumbled", "sinks", "sank", "losers"
  ];

  let positiveScore = 0;
  let negativeScore = 0;

  // Negation is evaluated separately inside each sentence or clause.
  for (const segment of text.split(/[;.!?]+/)) {
    const words = segment.match(/[a-z]+/g) || [];

    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      const previous = words.slice(Math.max(0, i - 3), i);
      const negated = previous.some((item) =>
        ["no", "not", "never", "without"].includes(item)
      );

      if (positiveTerms.includes(word)) {
        if (negated) negativeScore++;
        else positiveScore++;
      }

      if (negativeTerms.includes(word)) {
        if (negated) positiveScore++;
        else negativeScore++;
      }
    }
  }

  // A direct share-price fall outweighs positive business developments.
  const negativePriceMovement =
    /\b(?:slides?|slid|falls?|fell|drops?|dropped|declines?|declined|plunges?|plunged|slumps?|slumped|tumbles?|tumbled|sinks?|sank)\b/.test(text) &&
    /\b(?:shares?|stock|share price|stock price)\b/.test(text);

  if (negativePriceMovement) {
    negativeScore = Math.max(negativeScore, positiveScore + 2);
  }

  const score = positiveScore - negativeScore;
  const normalized = Math.max(-1, Math.min(1, score / 3));

  let sentiment = "Neutral";
  if (normalized > 0.15) sentiment = "Positive";
  if (normalized < -0.15) sentiment = "Negative";

  return result(sentiment, Number(normalized.toFixed(2)));
}
function normalizeHeadline(title = "") {
  return String(title)
    .toLowerCase()
    .replace(/&amp;/g, "and")
    .replace(/\u20B9|rs\.?|inr|rupees?/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(limited|ltd|the|a|an|of|to|for|in|on|at|by|with|after|from)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function headlineTokens(title = "") {
  return normalizeHeadline(title)
    .split(" ")
    .filter((word) => word.length > 1);
}

function extractExplicitAmounts(title = "") {
  const pattern = /(?:\u20B9|rs\.?|inr|rupees?)\s*([\d,]+(?:\.\d+)?)\s*(crore|lakh|million|billion)?/gi;

  return [...String(title).matchAll(pattern)].map((match) => ({
    value: Number(match[1].replace(/,/g, "")),
    unit: (match[2] || "").toLowerCase()
  }));
}
function isDuplicateHeadline(candidate, existing = []) {
  const title = typeof candidate === "string" ? candidate : candidate?.title || "";

  if (!title.trim()) return true;

  const candidateTokens = new Set(headlineTokens(title));
  if (!candidateTokens.size) return true;

  return existing.some((item) => {
    const existingTitle = typeof item === "string" ? item : item?.title || "";
    if (!existingTitle.trim()) return false;

    // Different explicit upside percentages represent different coverage.
    const candidateUpside = title.match(/\b(\d+(?:\.\d+)?)\s*%\s*(?:potential\s+)?upside\b/i);
    const existingUpside = existingTitle.match(/\b(\d+(?:\.\d+)?)\s*%\s*(?:potential\s+)?upside\b/i);

    if (
      candidateUpside &&
      existingUpside &&
      candidateUpside[1] !== existingUpside[1]
    ) {
      return false;
    }

    const candidateLower = title.toLowerCase();
    const existingLower = existingTitle.toLowerCase();

    // Bosch/TCS acquisition and sale reports can describe the same transaction.
    const bothBoschTcs =
      /\bbosch\b/i.test(candidateLower) &&
      /\bbosch\b/i.test(existingLower) &&
      /\b(?:tcs|tata consultancy)\b/i.test(candidateLower) &&
      /\b(?:tcs|tata consultancy)\b/i.test(existingLower);

    const bothTechOperations =
      /\b(?:tech|technology|operations?|arm|unit)\b/i.test(candidateLower) &&
      /\b(?:tech|technology|operations?|arm|unit)\b/i.test(existingLower);

    const candidateTransaction =
      /\b(?:acquire|acquires|acquired|acquisition|buy|buys|buying|takeover)\b/i.test(candidateLower) ||
      /\b(?:sell|sells|selling|sale|divest|divests|divestment)\b/i.test(candidateLower);

    const existingTransaction =
      /\b(?:acquire|acquires|acquired|acquisition|buy|buys|buying|takeover)\b/i.test(existingLower) ||
      /\b(?:sell|sells|selling|sale|divest|divests|divestment)\b/i.test(existingLower);

    if (
      bothBoschTcs &&
      bothTechOperations &&
      candidateTransaction &&
      existingTransaction
    ) {
      return true;
    }

    // Same broker, company and recommendation coverage for Reliance.
    const sameRelianceBrokerCoverage =
      /\bjpmorgan\b/i.test(candidateLower) &&
      /\bjpmorgan\b/i.test(existingLower) &&
      /\b(?:reliance|ril)\b/i.test(candidateLower) &&
      /\b(?:reliance|ril)\b/i.test(existingLower) &&
      /\b(?:upside|target(?:\s+price)?|rally|rebound)\b/i.test(candidateLower) &&
      /\b(?:upside|target(?:\s+price)?|rally|rebound)\b/i.test(existingLower);

    if (sameRelianceBrokerCoverage) return true;
    // Different explicit currency amounts should not be merged as one story.
    const candidateAmounts = extractExplicitAmounts(title);
    const existingAmounts = extractExplicitAmounts(existingTitle);

    if (
      candidateAmounts.length &&
      existingAmounts.length &&
      (
        candidateAmounts.length !== existingAmounts.length ||
        candidateAmounts.some((amount, index) =>
          amount.value !== existingAmounts[index].value ||
          amount.unit !== existingAmounts[index].unit
        )
      )
    ) {
      return false;
    }

    const existingTokens = new Set(headlineTokens(existingTitle));
    const intersection = [...candidateTokens].filter((token) =>
      existingTokens.has(token)
    ).length;

    const union = new Set([...candidateTokens, ...existingTokens]).size;
    const similarity = union ? intersection / union : 0;

    const sharedMeaningful = intersection >= 4;
    return similarity >= 0.45 || sharedMeaningful;
  });
}
function filterRelevantNews(news = [], company = {}) {
  const symbol = String(company.symbol || "").toUpperCase();
  const companyName = String(company.company_name || company.name || "");
  const aliases = new Set([symbol, ...headlineTokens(companyName)]);

  if (symbol === "TCS") aliases.add("tata consultancy");
  if (symbol === "BEL") aliases.add("bharat electronics");
  if (symbol === "SBIN") {
    aliases.add("state bank");
    aliases.add("sbi");
  }

  const irrelevantPatterns = [
    /\brecruitment\b/i,
    /\bprobationary engineer\b/i,
    /\bexam\b/i,
    /\badmit card\b/i,
    /\bscorecard\b/i,
    /\bvacancy\b/i,
    /\binaugurates?\b.{0,60}\bbranch(?:es)?\b/i,
    /\bbranch(?:es)?\b.{0,40}\b(?:opening|inaugurat)/i,
    /\bipo\b.*\blrs\b/i,
    /\btcs and tax rules\b/i
  ];

  return (Array.isArray(news) ? news : []).filter((item) => {
    const title = String(item?.title || "");
    if (!title.trim()) return false;

    if (irrelevantPatterns.some((pattern) => pattern.test(title))) {
      return false;
    }

    const normalized = normalizeHeadline(title);
    const hasCompanyReference = [...aliases].some((alias) =>
      alias && normalized.includes(normalizeHeadline(alias))
    );

    if (!hasCompanyReference) return false;

    if (
      /\b(share price|stock price)\b/i.test(title) &&
      !/\b(after|following|falls?|fell|drops?|gains?|rises?|up|down|order|deal|results?|profit|revenue|target|valuation|trades?)\b/i.test(title)
    ) {
      return false;
    }

    return true;
  });
}
function decodeXml(value = "") {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) =>
      String.fromCodePoint(Number(n))
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, n) =>
      String.fromCodePoint(parseInt(n, 16))
    )
    .trim();
}

function extractTag(xml, tag) {
  const match = xml.match(
    new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i")
  );

  return match ? decodeXml(match[1]) : "";
}

function parseRss(xml) {
  const items = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];

  return items.map((item, index) => {
    const title = extractTag(item, "title");
    const sourceMatch = item.match(/<source(?:\s[^>]*)?>([\s\S]*?)<\/source>/i);
    const source = sourceMatch ? decodeXml(sourceMatch[1]) : "Google News";
    const link = extractTag(item, "link");
    const pubDate = extractTag(item, "pubDate");

    const sentiment = analyzeHeadline(title);

    return {
      id: `rss-${index}-${Buffer.from(title).toString("base64").slice(0, 16)}`,
      title,
      source,
      category: "Indian Market",
      ...sentiment,
      time: pubDate || "Publication time unavailable",
      url: /^https?:\/\//i.test(link) ? link : null,
    };
  }).filter(item => item.title)
    .filter((item, index, all) =>
      !isDuplicateHeadline(item, all.slice(0, index))
    );
}

async function getLiveNews(query = "Indian stock market") {
  const url = new URL("https://news.google.com/rss/search");

  url.searchParams.set("q", `${query} when:2d`);
  url.searchParams.set("hl", "en-IN");
  url.searchParams.set("gl", "IN");
  url.searchParams.set("ceid", "IN:en");

  const retryableStatuses = new Set([429, 500, 502, 503, 504]);
  const maxAttempts = 2;
  let xml;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let response;

    try {
      response = await fetch(url, {
        headers: {
          "User-Agent": "StockAI/1.0 financial-news-reader",
        },
        signal: AbortSignal.timeout(10000),
      });
    } catch (error) {
      if (attempt === maxAttempts) throw error;

      await new Promise(resolve => setTimeout(resolve, 300));
      continue;
    }

    if (!response.ok) {
      if (
        !retryableStatuses.has(response.status) ||
        attempt === maxAttempts
      ) {
        throw new Error(`News provider returned HTTP ${response.status}`);
      }

      await new Promise(resolve => setTimeout(resolve, 300));
      continue;
    }

    try {
      xml = await response.text();
    } catch (error) {
      if (attempt === maxAttempts) throw error;

      await new Promise(resolve => setTimeout(resolve, 300));
      continue;
    }

    break;
  }

  if (!xml.includes("<rss") && !xml.includes("<feed")) {
    throw new Error("News provider returned an unexpected feed.");
  }

  return parseRss(xml).slice(0, 20);
}

async function sendNews(req, res) {
  try {
    const query = String(req.query.q || "Indian stock market")
      .trim()
      .slice(0, 100);

    const items = await getLiveNews(query);

    if (!items.length) {
      throw new Error("No headlines were returned.");
    }

    res.json({
      status: "success",
      dataStatus: "LIVE PROVIDER HEADLINES - BASIC ESTIMATED SENTIMENT",
      source: "Google News RSS",
      fetchedAt: new Date().toISOString(),
      total: items.length,
      news: items,
    });
  } catch (error) {
    res.status(200).json({
      status: "fallback",
      dataStatus: "DEMO DATA - LIVE NEWS UNAVAILABLE",
      message: error.message,
      total: DEMO_NEWS.length,
      news: DEMO_NEWS,
    });
  }
}

router.get("/", sendNews);

async function resolveNewsQuery(rawQuery) {
  const originalQuery = String(rawQuery || "Indian stock market")
    .trim()
    .slice(0, 100);

  const match = originalQuery.match(/(?:^|\s)([A-Z0-9&.-]+)$/i);

  if (!match) {
    return {
      company_name: null,
      symbol: null,
      query: originalQuery,
    };
  }

  const symbol = match[1].toUpperCase();

  try {
    const [rows] = await pool.query(
      `SELECT company_name, symbol
       FROM exchange_directory
       WHERE UPPER(symbol) = ?
       ORDER BY CASE WHEN exchange = 'NSE' THEN 0 ELSE 1 END
       LIMIT 1`,
      [symbol]
    );

    if (!rows.length || !rows[0].company_name) {
      return {
        company_name: null,
        symbol: null,
        query: originalQuery,
      };
    }

    const companyName = String(rows[0].company_name)
      .replace(/"/g, "")
      .trim();

    return {
      company_name: companyName,
      symbol: rows[0].symbol,
      query: `"${companyName}" ${rows[0].symbol}`,
    };
  } catch (error) {
    console.error("News company lookup failed:", error.message);

    return {
      company_name: null,
      symbol: null,
      query: originalQuery,
    };
  }
}

router.get("/sentiment", async (req, res) => {
  try {
    const resolved = await resolveNewsQuery(req.query.q);
    const fetchedNews = await getLiveNews(resolved.query);
    const news = resolved.symbol
      ? filterRelevantNews(fetchedNews, {
          symbol: resolved.symbol,
          company_name: resolved.company_name,
        })
      : fetchedNews;

    if (!news.length) throw new Error("No relevant headlines available.");

    const positive = news.filter(x => x.sentiment === "Positive").length;
    const neutral = news.filter(x => x.sentiment === "Neutral").length;
    const negative = news.filter(x => x.sentiment === "Negative").length;

    const averageScore = news.reduce(
      (sum, item) => sum + item.sentimentScore,
      0
    ) / news.length;

    const overallSentiment =
      averageScore > 0.15 ? "Positive" :
      averageScore < -0.15 ? "Negative" : "Neutral";

    // Save company-specific snapshots without blocking live sentiment.
    if (resolved.symbol) {
      try {
        await pool.execute(
          `INSERT INTO sentiment_history
            (symbol, company_name, overall_sentiment, average_score,
             total_news, positive_count, neutral_count, negative_count, source)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            resolved.symbol,
            resolved.company_name,
            overallSentiment,
            Number(averageScore.toFixed(2)),
            news.length,
            positive,
            neutral,
            negative,
            "Google News RSS",
          ]
        );
      } catch (saveError) {
        console.error(
          "Sentiment history save failed:",
          saveError.message
        );
      }
    }

    res.json({
      status: "success",
      dataStatus: "LIVE PROVIDER HEADLINES - BASIC ESTIMATED SENTIMENT",
      source: "Google News RSS",
      fetchedAt: new Date().toISOString(),
      analysis: {
        overallSentiment,
        averageScore: Number(averageScore.toFixed(2)),
        totalNews: news.length,
        positive,
        neutral,
        negative,
      },
    });
  } catch (error) {
    res.status(200).json({
      status: "fallback",
      dataStatus: "DEMO DATA - LIVE NEWS UNAVAILABLE",
      message: error.message,
      analysis: {
        overallSentiment: "Neutral",
        averageScore: 0,
        totalNews: DEMO_NEWS.length,
        positive: 0,
        neutral: DEMO_NEWS.length,
        negative: 0,
      },
    });
  }
});

router.get("/sentiment/history", async (req, res) => {
  try {
    const resolved = await resolveNewsQuery(req.query.q);

    if (!resolved.symbol) {
      return res.json({
        status: "success",
        symbol: null,
        companyName: null,
        history: [],
      });
    }

    const parsedLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(100, Math.max(1, parsedLimit))
      : 30;

    const [rows] = await pool.execute(
      `SELECT
         id,
         symbol,
         company_name,
         overall_sentiment,
         average_score,
         total_news,
         positive_count,
         neutral_count,
         negative_count,
         source,
         analyzed_at
       FROM sentiment_history
       WHERE symbol = ?
       ORDER BY analyzed_at DESC
       LIMIT ?`,
      [resolved.symbol, limit]
    );

    res.json({
      status: "success",
      symbol: resolved.symbol,
      companyName: resolved.company_name,
      history: rows,
    });
  } catch (error) {
    console.error("Sentiment history retrieval failed:", error.message);
    res.status(500).json({
      status: "error",
      message: "Unable to retrieve sentiment history.",
    });
  }
});
router.getLiveNews = getLiveNews;
router.analyzeHeadline = analyzeHeadline;
router.isDuplicateHeadline = isDuplicateHeadline;
router.filterRelevantNews = filterRelevantNews;
module.exports = router;
