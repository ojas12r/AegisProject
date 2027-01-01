"""Market data and headlines from Yahoo Finance, with validation and a bounded, expiring cache."""

import asyncio
import logging
import os
import re
import time
from collections import OrderedDict
from datetime import date
from pathlib import Path

import pandas as pd

logger = logging.getLogger(__name__)

TICKER = re.compile(r"^[A-Z0-9^][A-Z0-9.\-=^]{0,14}$")
PERIOD_DAYS = {"6mo": 183, "1y": 365, "2y": 730, "5y": 1826}
WARMUP_DAYS = 330  # calendar days fetched before the period so SMA-200 is valid on day one
SAMPLE = Path(__file__).with_name("sample_nifty50.csv")
SAMPLE_STOCKS = Path(__file__).with_name("sample_stocks.csv.gz")


class BadRequest(ValueError):
    """The caller asked for something we cannot serve. Safe to show to the user."""


class TTLCache:
    def __init__(self, ttl: float, size: int = 64, clock=time.monotonic):
        self.ttl, self.size, self.clock, self.items = ttl, size, clock, OrderedDict()

    def get(self, key):
        hit = self.items.get(key)
        if hit and self.clock() - hit[0] < self.ttl:
            self.items.move_to_end(key)
            return hit[1]
        self.items.pop(key, None)
        return None

    def put(self, key, value):
        self.items[key] = (self.clock(), value)
        self.items.move_to_end(key)
        while len(self.items) > self.size:
            self.items.popitem(last=False)


def clean_ticker(raw: str) -> str:
    ticker = (raw or "").strip().upper()
    if not TICKER.match(ticker):
        raise BadRequest("That does not look like a ticker. Try AAPL, RELIANCE.NS or ^NSEI.")
    return ticker


def sample_prices() -> pd.DataFrame:
    """Recorded Nifty 50 history (Nov 1995 to Jul 2023), used for tests and the offline demo."""
    df = pd.read_csv(SAMPLE, parse_dates=["Date"], index_col="Date")
    return df


def sample_stocks() -> pd.DataFrame:
    """Adjusted closes of 20 large US stocks, 1998 to 2022, from the skfolio package (BSD 3-Clause).

    All 20 were still large in 2022, so any backtest on them looks better than it would have felt."""
    return pd.read_csv(SAMPLE_STOCKS, parse_dates=["Date"], index_col="Date")


def market_of(ticker: str) -> str:
    """Yahoo marks the exchange with a suffix. NSE and BSE both trade in rupees."""
    suffix = ticker.rpartition(".")[2] if "." in ticker else ""
    return "IN" if suffix in ("NS", "BO") else suffix


class DataFetcher:
    def __init__(self, source: str | None = None):
        self.source = source or os.getenv("AEGIS_DATA", "yahoo")
        self.prices = TTLCache(ttl=15 * 60)
        self.news = TTLCache(ttl=15 * 60)

    async def fetch(
        self, ticker: str, period: str = "1y", as_of: date | None = None
    ) -> tuple[pd.DataFrame, pd.Timestamp]:
        """Return (prices including warm-up, first date the caller actually asked for).

        With `as_of`, the history stops at that day, exactly as it looked at that close.
        """
        if period not in PERIOD_DAYS:
            raise BadRequest(f"Period must be one of {', '.join(PERIOD_DAYS)}.")
        ticker = clean_ticker(ticker)
        hit = self.prices.get((ticker, period, as_of))
        if hit is None:
            hit = await asyncio.to_thread(self._load, ticker, period, as_of)
            self.prices.put((ticker, period, as_of), hit)
        return hit

    def _load(self, ticker, period, as_of=None):
        days = PERIOD_DAYS[period]
        if self.source == "sample":
            if ticker != "^NSEI":  # never show Nifty prices under another company's name
                raise BadRequest("Offline sample mode only has the Nifty 50. Enter ^NSEI.")
            df = sample_prices().loc[: as_of and str(as_of)]
            if df.empty:
                raise BadRequest("The recorded history starts in November 1995.")
            start = df.index[-1] - pd.Timedelta(days=days)
            return df[df.index >= start - pd.Timedelta(days=WARMUP_DAYS)], start
        import yfinance as yf

        end = pd.Timestamp(as_of or date.today()) + pd.Timedelta(days=1)
        start = end - pd.Timedelta(days=days)
        df = yf.Ticker(ticker).history(
            start=start - pd.Timedelta(days=WARMUP_DAYS), end=end, auto_adjust=True
        )
        if df is None or df.empty:
            raise BadRequest(f"No price history for {ticker}. Check the symbol, and add .NS for NSE stocks.")
        df = df[["Open", "High", "Low", "Close", "Volume"]].dropna()
        df.index = df.index.tz_localize(None).normalize()
        df.index.name = "Date"
        return df[~df.index.duplicated(keep="last")], start

    async def closes(self, tickers: list[str], as_of: date | None = None) -> pd.DataFrame:
        """Closing prices of several stocks on the days that all of them traded."""
        names = list(dict.fromkeys(clean_ticker(t) for t in tickers))
        if len({market_of(n) for n in names}) > 1:
            raise BadRequest("Choose stocks from one market, so that they share a currency.")
        if self.source == "sample":
            table = sample_stocks()
            missing = [n for n in names if n not in table]
            if missing:
                raise BadRequest(f"The sample does not have {', '.join(missing)}. It has {', '.join(table)}.")
            return table[names].loc[: as_of and str(as_of)]
        frames = await asyncio.gather(*(self.fetch(n, "5y", as_of) for n in names))
        return pd.concat({n: f["Close"] for n, (f, _) in zip(names, frames, strict=True)}, axis=1).dropna()

    async def fetch_news(self, ticker: str, limit: int = 10) -> list[dict]:
        """Recent headlines. An empty list means "no news signal", never an invented one."""
        if self.source == "sample":
            return []
        ticker = clean_ticker(ticker)
        hit = self.news.get(ticker)
        if hit is None:
            hit = await asyncio.to_thread(self._load_news, ticker, limit)
            self.news.put(ticker, hit)
        return hit

    def _load_news(self, ticker, limit):
        import yfinance as yf

        try:
            raw = yf.Ticker(ticker).news or []
        except Exception as err:  # the provider is unofficial and changes without notice
            logger.warning("News unavailable for %s: %s", ticker, err)
            return []
        out = []
        for item in raw[:limit]:
            body = item.get("content", item) if isinstance(item, dict) else {}
            if not body.get("title"):
                continue
            link = (body.get("canonicalUrl") or {}).get("url") or body.get("link")
            out.append(
                {
                    "title": body["title"],
                    "publisher": (body.get("provider") or {}).get("displayName")
                    or body.get("publisher")
                    or "Unknown",
                    "link": link if str(link or "").startswith("https://") else None,
                }
            )
        return out
