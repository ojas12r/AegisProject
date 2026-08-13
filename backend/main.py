"""
Algorithmic Trading System - FastAPI Backend
Production-grade ML + Multi-Agent Reasoning Engine
"""

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import uvicorn
import asyncio
from typing import Optional

from models.ml_engine import MLEngine
from agents.cot_agents import MPFCoTOrchestrator
from data.data_fetcher import DataFetcher
from features.feature_engineer import FeatureEngineer
from backtesting.backtester import Backtester
from backtesting.walk_forward import WalkForwardValidator
from risk.risk_manager import RiskManager

app = FastAPI(
    title="AlgoTrading AI System",
    description="Production-grade algorithmic trading with ML + Multi-Agent Reasoning",
    version="1.1.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Initialize core modules
ml_engine = MLEngine()
cot_orchestrator = MPFCoTOrchestrator()
data_fetcher = DataFetcher()
feature_engineer = FeatureEngineer()
backtester = Backtester()
walk_forward_validator = WalkForwardValidator()
risk_manager = RiskManager()


def _require_features(features_df, ticker: str, period: str):
    """Guard against empty feature sets (e.g. period too short for the
    longest technical-indicator warmup window, like 200-day SMA/EMA).
    Raises ValueError, which route handlers translate to HTTP 400."""
    if features_df is None or len(features_df) == 0:
        raise ValueError(
            f"Not enough usable data for {ticker} over period='{period}' after "
            f"computing technical indicators (some require ~200 trading days of "
            f"warmup). Try a longer period, e.g. '1y' or '2y'."
        )


class PredictRequest(BaseModel):
    ticker: str = "AAPL"
    period: str = "1y"


class AnalyzeRequest(BaseModel):
    ticker: str = "AAPL"
    period: str = "1y"


class DecisionRequest(BaseModel):
    ticker: str = "AAPL"
    period: str = "1y"
    equity: float = 100000.0                # account equity, used for position sizing
    current_drawdown: float = 0.0           # current account drawdown as a fraction (0.05 = 5%), for risk gating
    open_risk_pct: float = 0.0              # risk already committed to other open positions, as a fraction of equity


class BacktestRequest(BaseModel):
    ticker: str = "AAPL"
    period: str = "2y"
    initial_capital: float = 100000.0
    transaction_cost_bps: float = 10.0      # commission, in basis points of notional traded
    slippage_bps: float = 5.0               # modeled slippage/spread cost, in basis points


class WalkForwardRequest(BaseModel):
    ticker: str = "AAPL"
    period: str = "5y"
    train_window: int = 252
    test_window: int = 63
    step: int = 63
    transaction_cost_bps: float = 10.0
    slippage_bps: float = 5.0


@app.get("/")
async def root():
    return {"status": "AlgoTrading AI System Online", "version": "1.0.0"}


@app.get("/health")
async def health():
    return {
        "status": "healthy",
        "models": ["xgboost", "lstm (numpy, BPTT-trained)"],
        "agents": ["technical", "sentiment (real news + VADER)", "volatility"],
        "risk_management": "enabled",
    }


@app.post("/predict")
async def predict(req: PredictRequest):
    """Returns ML predictions from XGBoost and LSTM models"""
    try:
        df = await data_fetcher.fetch(req.ticker, req.period)
        features_df = feature_engineer.compute_all(df)
        _require_features(features_df, req.ticker, req.period)
        predictions = ml_engine.predict(features_df, df, req.ticker)
        return {
            "ticker": req.ticker,
            "predictions": predictions,
            "status": "success"
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/analyze")
async def analyze(req: AnalyzeRequest):
    """Runs MPF CoT multi-agent reasoning pipeline"""
    try:
        df = await data_fetcher.fetch(req.ticker, req.period)
        features_df = feature_engineer.compute_all(df)
        _require_features(features_df, req.ticker, req.period)
        news_headlines = await data_fetcher.fetch_news(req.ticker)
        analysis = await cot_orchestrator.run(features_df, df, req.ticker, news_headlines=news_headlines)
        return {
            "ticker": req.ticker,
            "analysis": analysis,
            "status": "success"
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/decision")
async def decision(req: DecisionRequest):
    """Returns final aggregated decision with confidence + reasoning + a sized position/risk plan"""
    try:
        df = await data_fetcher.fetch(req.ticker, req.period)
        features_df = feature_engineer.compute_all(df)
        _require_features(features_df, req.ticker, req.period)
        news_headlines = await data_fetcher.fetch_news(req.ticker)

        # Run ML and agents concurrently
        predictions, analysis = await asyncio.gather(
            asyncio.to_thread(ml_engine.predict, features_df, df, req.ticker),
            cot_orchestrator.run(features_df, df, req.ticker, news_headlines=news_headlines)
        )

        final_decision = cot_orchestrator.aggregate_decision(predictions, analysis)

        # Position sizing / risk management for the aggregated signal
        latest = features_df.iloc[-1]
        current_price = float(df['Close'].iloc[-1])
        atr = float(latest.get('ATR', current_price * 0.02))  # fallback ~2% if ATR missing

        risk_plan = risk_manager.size_position(
            equity=req.equity,
            price=current_price,
            atr=atr,
            direction=final_decision["decision"],
            confidence=final_decision["confidence"],
            current_drawdown=req.current_drawdown,
            open_risk_pct=req.open_risk_pct,
        )

        return {
            "ticker": req.ticker,
            "decision": final_decision,
            "predictions": predictions,
            "analysis": analysis,
            "risk_plan": risk_plan,
            "status": "success"
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/backtest")
async def backtest(req: BacktestRequest):
    """Runs backtesting simulation with performance metrics, net of transaction costs + slippage"""
    try:
        df = await data_fetcher.fetch(req.ticker, req.period)
        features_df = feature_engineer.compute_all(df)
        _require_features(features_df, req.ticker, req.period)
        results = backtester.run(
            features_df, df, req.initial_capital,
            transaction_cost_bps=req.transaction_cost_bps,
            slippage_bps=req.slippage_bps,
        )
        return {
            "ticker": req.ticker,
            "backtest": results,
            "status": "success"
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/walk-forward")
async def walk_forward(req: WalkForwardRequest):
    """Runs rolling walk-forward validation: retrains on each window and evaluates
    strictly out-of-sample on the following window, repeated across history.
    This is the methodologically sound way to estimate real performance —
    use it instead of trusting a single /backtest run at face value."""
    try:
        df = await data_fetcher.fetch(req.ticker, req.period)
        features_df = feature_engineer.compute_all(df)

        validator = WalkForwardValidator(
            train_window=req.train_window,
            test_window=req.test_window,
            step=req.step,
            transaction_cost_bps=req.transaction_cost_bps,
            slippage_bps=req.slippage_bps,
        )
        results = validator.run(features_df, df, ticker=req.ticker)
        return {
            "ticker": req.ticker,
            "walk_forward": results,
            "status": "success"
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/market-data/{ticker}")
async def market_data(ticker: str, period: str = Query(default="1y")):
    """Fetches OHLCV data + computed indicators"""
    try:
        df = await data_fetcher.fetch(ticker, period)
        features_df = feature_engineer.compute_all(df)
        _require_features(features_df, ticker, period)
        data = features_df.tail(252).reset_index()
        data['Date'] = data['Date'].astype(str)
        return {
            "ticker": ticker,
            "data": data.to_dict(orient="records"),
            "status": "success"
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
