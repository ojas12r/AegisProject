"""Aegis API. Five independent voices, one weighed verdict, every step inspectable."""

import asyncio
import logging
import os
import time
from collections import defaultdict, deque
from datetime import date
from typing import Literal

import numpy as np
from agents.panel import Panel
from backtesting.backtester import Backtester
from backtesting.walk_forward import WalkForwardValidator
from data.data_fetcher import BadRequest, DataFetcher
from fastapi import FastAPI, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from features.feature_engineer import FeatureEngineer
from models.ml_engine import MLEngine
from pydantic import BaseModel, Field
from risk.risk_manager import RiskManager

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("aegis")

Period = Literal["6mo", "1y", "2y", "5y"]
TRAIN_PERIOD = "5y"  # models always learn from five years, whatever range the chart shows

app = FastAPI(
    title="Aegis", version="2.0.0", description="Explainable trading research. Not investment advice."
)
app.add_middleware(
    CORSMiddleware,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
    allow_origins=[
        o.strip() for o in os.getenv("AEGIS_ORIGINS", "http://localhost:3000").split(",") if o.strip()
    ],
)

engine, panel, fetcher = MLEngine(), Panel(), DataFetcher()
engineer, backtester, risk = FeatureEngineer(), Backtester(), RiskManager()

# Per-client sliding window. In-process: put a shared store behind it before running several workers.
LIMIT, WINDOW = int(os.getenv("AEGIS_RATE_LIMIT", "60")), 60.0
hits: dict[str, deque] = defaultdict(deque)


@app.middleware("http")
async def rate_limit(request: Request, call_next):
    if request.url.path not in ("/", "/health"):
        now, seen = time.monotonic(), hits[request.client.host if request.client else "unknown"]
        while seen and now - seen[0] > WINDOW:
            seen.popleft()
        if len(seen) >= LIMIT:
            return JSONResponse(
                {"detail": "Too many requests. Wait a minute and try again."},
                429,
                headers={"Retry-After": "60"},
            )
        seen.append(now)
    return await call_next(request)


@app.exception_handler(BadRequest)
async def bad_request(_, err):
    return JSONResponse({"detail": str(err)}, 400)


@app.exception_handler(Exception)
async def unexpected(_, err):
    logger.exception("Unhandled error", exc_info=err)  # full detail in the log, never in the response
    return JSONResponse({"detail": "Something failed on our side. The error has been logged."}, 500)


class Ask(BaseModel):
    ticker: str = Field("AAPL", max_length=15)
    period: Period = "1y"


class DecisionAsk(Ask):
    as_of: date | None = None  # weigh the stock as it stood at the close of this day
    equity: float = Field(100_000, gt=0, le=1e12)
    current_drawdown: float = Field(0, ge=0, lt=1)
    open_risk_pct: float = Field(0, ge=0, le=1)


class BacktestAsk(Ask):
    period: Period = "2y"
    initial_capital: float = Field(100_000, gt=0, le=1e12)
    transaction_cost_bps: float = Field(10, ge=0, le=500)
    slippage_bps: float = Field(5, ge=0, le=500)
    allow_short: bool = True


class WalkAsk(Ask):
    period: Period = "5y"
    train_window: int = Field(504, ge=200, le=1500)
    test_window: int = Field(63, ge=20, le=252)
    transaction_cost_bps: float = Field(10, ge=0, le=500)
    slippage_bps: float = Field(5, ge=0, le=500)


async def load(ticker: str, period: str, as_of: date | None = None):
    if as_of and as_of > date.today():
        raise BadRequest("That day has not happened yet.")
    raw, start = await fetcher.fetch(ticker, period, as_of)
    features = await asyncio.to_thread(engineer.compute_all, raw)
    features = features[features.index >= start]
    if len(features) < 30:
        raise BadRequest("Too little history for this symbol. Try a longer period.")
    return features


async def no_news() -> list:
    return []


async def judge(ticker: str, as_of: date | None = None) -> tuple:
    # The news feed only has today's headlines, so for a past day that voice abstains.
    past = as_of is not None and as_of < date.today()
    features, news = await asyncio.gather(
        load(ticker, TRAIN_PERIOD, as_of), no_news() if past else fetcher.fetch_news(ticker)
    )
    predictions, analysis = await asyncio.gather(
        asyncio.to_thread(engine.predict, features, ticker.upper()),
        panel.run(features, news),
    )
    return features, predictions, analysis, panel.decide(predictions, analysis)


@app.get("/")
async def root():
    return {"service": "Aegis", "version": app.version, "docs": "/docs"}


@app.get("/health")
async def health():
    return {"status": "ok", "data": fetcher.source}


@app.post("/decision")
async def decision(ask: DecisionAsk):
    features, predictions, analysis, verdict = await judge(ask.ticker, ask.as_of)
    last = features.iloc[-1]
    plan = risk.size_position(
        equity=ask.equity,
        price=float(last["Close"]),
        atr=float(last["ATR"]),
        direction=verdict["decision"],
        confidence=verdict["conviction"],
        current_drawdown=ask.current_drawdown,
        open_risk_pct=ask.open_risk_pct,
    )
    return clean(
        {
            "ticker": ask.ticker.upper(),
            "as_of": str(features.index[-1].date()),
            "price": round(float(last["Close"]), 2),
            "change_pct": round(float(features["Close"].pct_change().iloc[-1] * 100), 2),
            "decision": verdict,
            "predictions": predictions,
            "analysis": analysis,
            "risk_plan": plan,
        }
    )


@app.get("/scan")
async def scan(tickers: str = Query(..., max_length=200)):
    """Score a watchlist. One bad symbol reports its own error and does not fail the rest."""
    names = list(dict.fromkeys(t.strip().upper() for t in tickers.split(",") if t.strip()))[:12]
    if not names:
        raise BadRequest("Give at least one ticker.")
    gate = asyncio.Semaphore(3)

    async def one(name):
        async with gate:
            try:
                f, _, _, v = await judge(name)
                return {
                    "ticker": name,
                    "price": round(float(f["Close"].iloc[-1]), 2),
                    "score": v["score"],
                    "decision": v["decision"],
                    "agreement": v["agreement"],
                    "month_pct": round(float(f["Momentum_20"].iloc[-1] * 100), 2),
                }
            except BadRequest as err:
                return {"ticker": name, "error": str(err)}

    rows = await asyncio.gather(*map(one, names))
    return {"rows": sorted(rows, key=lambda r: -r.get("score", 0))}


@app.post("/backtest")
async def backtest(ask: BacktestAsk):
    features = await load(ask.ticker, ask.period)
    result = await asyncio.to_thread(
        backtester.run,
        features,
        ask.initial_capital,
        ask.transaction_cost_bps,
        ask.slippage_bps,
        None,
        ask.allow_short,
    )
    return clean({"ticker": ask.ticker.upper(), "period": ask.period, **result})


@app.post("/walk-forward")
async def walk_forward(ask: WalkAsk):
    features = await load(ask.ticker, ask.period)
    check = WalkForwardValidator(
        ask.train_window, ask.test_window, ask.transaction_cost_bps, ask.slippage_bps
    )
    return clean(await asyncio.to_thread(check.run, features, ask.ticker.upper()))


@app.get("/market-data/{ticker}")
async def market_data(ticker: str, period: Period = "1y", as_of: date | None = None):
    f = await load(ticker, period, as_of)
    cols = [
        "Open",
        "High",
        "Low",
        "Close",
        "Volume",
        "EMA_21",
        "EMA_50",
        "SMA_200",
        "BB_Upper",
        "BB_Lower",
        "RSI",
        "MACD_Hist",
        "Volatility_30",
    ]
    rows = f[cols].round(4).reset_index()
    rows["Date"] = rows["Date"].dt.strftime("%Y-%m-%d")
    return clean({"ticker": ticker.upper(), "data": rows.to_dict(orient="records")})


def clean(value):
    """JSON has no NaN and no NumPy scalars."""
    if isinstance(value, dict):
        return {k: clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [clean(v) for v in value]
    if isinstance(value, np.generic):
        value = value.item()
    return None if isinstance(value, float) and not np.isfinite(value) else value


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=int(os.getenv("PORT", "8000")))
