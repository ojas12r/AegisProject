"""
Data Fetcher - Yahoo Finance integration
Async wrapper for yfinance with caching
"""

import yfinance as yf
import pandas as pd
import asyncio
import time
from functools import lru_cache
import logging

logger = logging.getLogger(__name__)


NEWS_CACHE_TTL_SECONDS = 15 * 60  # news moves faster than OHLCV; refresh every 15 min


class DataFetcher:
    def __init__(self):
        self._cache = {}
        self._news_cache = {}  # ticker -> (timestamp, headlines)

    async def fetch(self, ticker: str, period: str = "1y") -> pd.DataFrame:
        """Fetch OHLCV data from Yahoo Finance"""
        cache_key = f"{ticker}_{period}"

        if cache_key in self._cache:
            logger.info(f"Cache hit for {cache_key}")
            return self._cache[cache_key]

        df = await asyncio.to_thread(self._download, ticker, period)
        self._cache[cache_key] = df
        return df

    def _download(self, ticker: str, period: str) -> pd.DataFrame:
        """Download data synchronously"""
        logger.info(f"Fetching {ticker} for period {period}")
        ticker_obj = yf.Ticker(ticker)
        df = ticker_obj.history(period=period)

        if df.empty:
            raise ValueError(f"No data found for ticker {ticker}")

        # Standardize columns
        df = df[['Open', 'High', 'Low', 'Close', 'Volume']].copy()
        df.index.name = 'Date'
        df = df.dropna()

        logger.info(f"Fetched {len(df)} rows for {ticker}")
        return df

    async def fetch_news(self, ticker: str, limit: int = 10) -> list:
        """Fetch recent real news headlines for a ticker via yfinance.

        Returns a list of {title, publisher, publish_time, link} dicts,
        newest-ish first (Yahoo doesn't guarantee strict ordering). Returns
        an empty list (never raises) if no news is available or the
        provider call fails — callers should treat that as "no real news
        this cycle" and fall back gracefully rather than fabricate data.
        """
        now = time.time()
        cached = self._news_cache.get(ticker)
        if cached and (now - cached[0]) < NEWS_CACHE_TTL_SECONDS:
            return cached[1]

        headlines = await asyncio.to_thread(self._download_news, ticker, limit)
        self._news_cache[ticker] = (now, headlines)
        return headlines

    def _download_news(self, ticker: str, limit: int) -> list:
        try:
            raw_items = yf.Ticker(ticker).news or []
        except Exception as e:
            logger.warning(f"News fetch failed for {ticker}: {e}")
            return []

        headlines = []
        for item in raw_items[:limit]:
            # yfinance's news schema has changed across versions — some
            # nest fields under "content", older versions are flat.
            content = item.get("content", item) if isinstance(item, dict) else {}
            title = content.get("title") or item.get("title")
            if not title:
                continue

            publisher = None
            provider = content.get("provider")
            if isinstance(provider, dict):
                publisher = provider.get("displayName")
            publisher = publisher or content.get("publisher") or item.get("publisher") or "Unknown"

            link = None
            canonical_url = content.get("canonicalUrl")
            if isinstance(canonical_url, dict):
                link = canonical_url.get("url")
            link = link or content.get("link") or item.get("link")

            publish_time = content.get("pubDate") or item.get("providerPublishTime")

            headlines.append({
                "title": title,
                "publisher": publisher,
                "publish_time": publish_time,
                "link": link,
            })

        logger.info(f"Fetched {len(headlines)} news headlines for {ticker}")
        return headlines

    def get_info(self, ticker: str) -> dict:
        """Get company info"""
        try:
            t = yf.Ticker(ticker)
            info = t.info
            return {
                "name": info.get("longName", ticker),
                "sector": info.get("sector", "Unknown"),
                "market_cap": info.get("marketCap", 0),
                "pe_ratio": info.get("trailingPE", None),
                "52w_high": info.get("fiftyTwoWeekHigh", None),
                "52w_low": info.get("fiftyTwoWeekLow", None),
            }
        except Exception:
            return {"name": ticker}
