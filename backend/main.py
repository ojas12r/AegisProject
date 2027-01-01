"""Aegis API. Five independent voices, one weighed verdict, every step inspectable."""

import asyncio
import logging
import os
import platform
import time
from collections import defaultdict, deque
from dataclasses import asdict
from datetime import date
from importlib.metadata import version
from pathlib import Path
from typing import Literal

import numpy as np
import pandas as pd
from agents.panel import Panel
from agents.policy import Policy
from audit.store import Store, differences
from backtesting.backtester import Backtester
from backtesting.costs import resolve
from backtesting.walk_forward import WalkForwardValidator
from data.data_fetcher import BadRequest, DataFetcher
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from features.feature_engineer import FeatureEngineer
from models.ml_engine import MLEngine
from portfolio.book import LIMITS, build
from pydantic import BaseModel, Field
from risk.risk_manager import RiskManager
from risk.stress import crises, worst_windows
from risk.validation import validate
from risk.var_engine import MODELS, TooLittleHistory, fit_garch, forecast
from risk.var_engine import WINDOW as RISK_DAYS

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("aegis")

Period = Literal["6mo", "1y", "2y", "5y"]
Instrument = Literal["flat", "delivery", "futures"]
VERSION = "3.0.0"
TRAIN_PERIOD = "5y"  # models always learn from five years, whatever range the chart shows

app = FastAPI(
    title="Aegis", version=VERSION, description="Explainable trading research. Not investment advice."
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
engineer, backtester, risk, policy = FeatureEngineer(), Backtester(), RiskManager(), Policy()
store = Store(os.getenv("AEGIS_DB", Path(__file__).with_name("aegis.db")))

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


class CostAsk(Ask):
    transaction_cost_bps: float = Field(10, ge=0, le=500)
    slippage_bps: float = Field(5, ge=0, le=500)
    instrument: Instrument = "flat"  # "delivery" and "futures" use the Indian tax and fee schedules

    def costs(self):
        return resolve(self.instrument, self.transaction_cost_bps, self.slippage_bps)


class BacktestAsk(CostAsk):
    period: Period = "2y"
    initial_capital: float = Field(100_000, gt=0, le=1e12)
    allow_short: bool = True


class WalkAsk(CostAsk):
    period: Period = "5y"
    train_window: int = Field(504, ge=200, le=1500)
    test_window: int = Field(63, ge=20, le=252)


class PortfolioAsk(BaseModel):
    tickers: list[str] = Field(min_length=2, max_length=30)
    equity: float = Field(1_000_000, gt=0, le=1e12)
    holdings: dict[str, float] = {}  # shares already owned
    as_of: date | None = None


def not_future(as_of: date | None):
    if as_of and as_of > date.today():
        raise BadRequest("That day has not happened yet.")


def prepare(raw: pd.DataFrame, start) -> pd.DataFrame:
    features = engineer.compute_all(raw)
    features = features[features.index >= start]
    if len(features) < 30:
        raise BadRequest("Too little history for this symbol. Try a longer period.")
    return features


async def load(ticker: str, period: str, as_of: date | None = None):
    not_future(as_of)
    raw, start = await fetcher.fetch(ticker, period, as_of)
    return await asyncio.to_thread(prepare, raw, start)


async def no_news() -> list:
    return []


async def inputs(ticker: str, as_of: date | None = None) -> tuple:
    """Everything a verdict depends on that comes from outside."""
    not_future(as_of)
    # The news feed only has today's headlines, so for a past day that voice abstains.
    past = as_of is not None and as_of < date.today()
    (raw, start), news = await asyncio.gather(
        fetcher.fetch(ticker, TRAIN_PERIOD, as_of), no_news() if past else fetcher.fetch_news(ticker)
    )
    return raw, start, news


def measure(raw: pd.DataFrame) -> dict:
    """Tomorrow's VaR and CVaR for a long and for a short position."""
    returns = raw["Close"].pct_change().dropna().to_numpy()[-RISK_DAYS:]
    try:
        if len(returns) and returns.std() == 0:
            params = None
        else:
            forecast(returns, model="historical")  # refuses a short history before the slower fit
            params = fit_garch(returns)
        long, short = (forecast(returns, side, params=params) for side in (1, -1))
    except TooLittleHistory as err:
        return {"available": False, "reason": str(err)}
    return {"available": True, "long": long.as_dict(), "short": short.as_dict()}


def decide(ask: dict, raw: pd.DataFrame, start, news: list, models: MLEngine) -> dict:
    """The whole decision, from saved inputs to the answer. It reads no clock, no network and no stored state."""
    features = prepare(raw, pd.Timestamp(start))
    predictions = models.predict(features, ask["ticker"].upper())
    analysis = panel.analyze(features, news)
    verdict = panel.decide(predictions, analysis)
    danger = measure(raw)
    action = policy.advice(verdict["balance"], verdict["regime"] == "EXTREME_VOLATILITY")

    last, side = features.iloc[-1], action["if_none"]
    if side == "none" and verdict["decision"] != "HOLD":
        plan = risk.no_trade("No new trade: the vote is not strong enough to be worth the cost of trading")
    else:
        plan = risk.size_position(
            equity=ask["equity"],
            price=float(last["Close"]),
            atr=float(last["ATR"]),
            direction={"long": "BUY", "short": "SELL", "none": "HOLD"}[side],
            confidence=verdict["conviction"],
            current_drawdown=ask["current_drawdown"],
            open_risk_pct=ask["open_risk_pct"],
            cvar=danger[side]["es_975"] if danger["available"] and side != "none" else None,
        )
    return clean(
        {
            "ticker": ask["ticker"].upper(),
            "as_of": str(features.index[-1].date()),
            "price": round(float(last["Close"]), 2),
            "change_pct": round(float(features["Close"].pct_change().iloc[-1] * 100), 2),
            "month_pct": round(float(last["Momentum_20"] * 100), 2),
            "decision": verdict,
            "action": action,
            "predictions": predictions,
            "analysis": analysis,
            "risk": danger,
            "risk_plan": plan,
        }
    )


def verdict_on(ticker: str, day: str) -> dict:
    """One past day, without saving it. The research scripts use this."""
    ask = DecisionAsk(ticker=ticker, as_of=day)
    raw, start, news = asyncio.run(inputs(ticker, ask.as_of))
    return decide(ask.model_dump(mode="json"), raw, start, news, engine)


def settings() -> dict:
    return {
        "weights": dict(panel.WEIGHTS),
        "act": panel.ACT,
        "policy": asdict(policy),
        "risk": asdict(risk.config),
        "limits": asdict(LIMITS),
    }


def versions() -> dict:
    names = ("numpy", "pandas", "scipy", "xgboost", "arch", "vaderSentiment")
    return {"aegis": VERSION, "python": platform.python_version(), **{n: version(n) for n in names}}


async def keep(kind: str, ask: dict, prices: pd.DataFrame, extra: dict, result: dict) -> dict:
    key = await asyncio.to_thread(store.save, kind, ask, prices, extra, settings(), versions(), result)
    return {"id": key, **result}


@app.get("/")
async def root():
    return {"service": "Aegis", "version": app.version, "docs": "/docs"}


@app.get("/health")
async def health():
    return {"status": "ok", "data": fetcher.source}


@app.post("/decision")
async def decision(ask: DecisionAsk):
    raw, start, news = await inputs(ask.ticker, ask.as_of)
    question = ask.model_dump(mode="json")
    result = await asyncio.to_thread(decide, question, raw, start, news, engine)
    return await keep("decision", question, raw, {"start": str(start), "news": news}, result)


@app.post("/portfolio")
async def portfolio(ask: PortfolioAsk):
    """Target weights with the smallest CVaR, the risk of each holding, limits, and the orders to get there."""
    not_future(ask.as_of)
    question = ask.model_dump(mode="json")
    closes = await fetcher.closes(ask.tickers, ask.as_of)
    unknown = set(ask.holdings) - set(closes)
    if unknown:
        raise BadRequest(f"{', '.join(sorted(unknown))} is held but not in the list of stocks.")
    result = clean(await asyncio.to_thread(build, closes, ask.equity, ask.holdings))
    return await keep("portfolio", question, closes, {}, result)


@app.get("/decisions")
async def decisions(limit: int = Query(50, ge=1, le=200)):
    return {"rows": await asyncio.to_thread(store.latest, limit)}


@app.get("/decisions/check")
async def check_decisions():
    """Recompute every fingerprint, to show whether an old record was edited."""
    return await asyncio.to_thread(store.check)


@app.get("/decisions/{key}")
async def saved_decision(key: str):
    record = await asyncio.to_thread(store.get, key)
    if record is None:
        raise HTTPException(404, "There is no decision with this id.")
    return record


@app.post("/decisions/{key}/replay")
async def replay(key: str):
    """Make the decision again from its saved inputs, with fresh models, and compare every field."""
    record = await saved_decision(key)
    ask, given = record["ask"], record["inputs"]
    prices = await asyncio.to_thread(store.prices, given["prices"])
    if record["kind"] == "decision":
        job = (decide, ask, prices, given["start"], given["news"], MLEngine())
        again = await asyncio.to_thread(*job)
    else:
        again = clean(await asyncio.to_thread(build, prices, ask["equity"], ask["holdings"]))
    found = differences(record["result"], again)
    now = {"settings": settings(), "versions": versions()}
    return {
        "id": key,
        "same": not found,
        "differences": found[:50],
        "changed_since": [k for k in now if record[k] != now[k]],
    }


@app.post("/risk")
async def risk_check(ask: Ask):
    """Tomorrow's risk for one stock, and how four risk models have done on it."""
    raw, _ = await fetcher.fetch(ask.ticker, TRAIN_PERIOD)
    returns = raw["Close"].pct_change().dropna()

    def work():
        models = [validate(returns, m) for m in MODELS] if len(returns) >= RISK_DAYS + 250 else []
        return {
            "ticker": ask.ticker.upper(),
            "as_of": str(raw.index[-1].date()),
            "forecast": measure(raw),
            "models": models,
            "note": None
            if models
            else f"Testing the models needs {RISK_DAYS + 250} days. This has {len(returns)}.",
            "worst": worst_windows(returns),
            "crises": crises(returns),
        }

    return clean(await asyncio.to_thread(work))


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
                given = await inputs(name)
                ask = DecisionAsk(ticker=name).model_dump(mode="json")
                d = await asyncio.to_thread(decide, ask, *given, engine)
                v = d["decision"]
                return {
                    "ticker": name,
                    "price": d["price"],
                    "score": v["score"],
                    "decision": v["decision"],
                    "agreement": v["agreement"],
                    "month_pct": d["month_pct"],
                }
            except BadRequest as err:
                return {"ticker": name, "error": str(err)}

    rows = await asyncio.gather(*map(one, names))
    return {"rows": sorted(rows, key=lambda r: -r.get("score", 0))}


@app.post("/backtest")
async def backtest(ask: BacktestAsk):
    features = await load(ask.ticker, ask.period)
    result = await asyncio.to_thread(
        backtester.run, features, ask.initial_capital, ask.costs(), None, ask.allow_short
    )
    return clean({"ticker": ask.ticker.upper(), "period": ask.period, **result})


@app.post("/walk-forward")
async def walk_forward(ask: WalkAsk):
    features = await load(ask.ticker, ask.period)
    check = WalkForwardValidator(ask.train_window, ask.test_window, cost=ask.costs(), policy=policy)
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
