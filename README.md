# AegisProject

AegisProject is a production-grade AI-powered algorithmic trading system that combines machine learning models with a multi-agent reasoning framework to generate explainable trading signals. Instead of producing a single prediction, the system runs multiple models and specialized agents in parallel and aggregates their outputs into a final decision with a confidence score and reasoning trace.

## Architecture

The system is built around two core layers:

* **Machine Learning Layer**

  * XGBoost model for regression (next-day return) and classification (BUY/SELL)
  * LSTM model for time-series forecasting and multi-step price prediction

* **Multi-Agent Reasoning Layer**

  * Technical Analysis Agent
  * Market Sentiment Agent
  * Volatility and Regime Agent
  * Aggregator (final decision engine)

## Machine Learning Models

The XGBoost model is trained on a comprehensive set of engineered technical features including RSI, MACD, moving averages, Bollinger Bands, volatility measures, momentum indicators, and volume-based signals. It outputs both a numerical return prediction and a directional classification.

The LSTM is a real gated-recurrent model — input/forget/output gates and a cell state, trained end-to-end with backpropagation-through-time and Adam — implemented from scratch in NumPy rather than pulled in from a DL framework, to keep the deployment footprint small. It operates on rolling windows of historical price data to capture temporal dependencies and generate next-day predictions along with a short-term price trajectory. Trained models are cached per ticker (invalidated when the underlying price data changes) so repeated requests don't pay the full retraining cost every time.

## Multi-Agent Framework

Three agents analyze the market independently and run asynchronously:

* **Technical Agent** evaluates RSI, MACD, EMA alignment, and Bollinger Band positioning to generate a directional signal.
* **Sentiment Agent** pulls real, current headlines for the ticker (via yfinance) and scores them with VADER sentiment analysis, combined with volume/momentum patterns to detect accumulation or distribution behavior. If no headlines are available for a given cycle, it says so explicitly and falls back to volume/momentum only, rather than fabricating a score.
* **Volatility Agent** classifies the market into different volatility regimes and identifies expansion, contraction, or extreme conditions.

Each agent produces a decision, confidence score, and structured reasoning.

## Aggregator

The aggregator combines outputs from:

* XGBoost
* LSTM
* Technical Agent
* Sentiment Agent
* Volatility Agent

It applies a weighted scoring system to generate the final signal:

* Score > 0.35 → BUY
* Score < -0.35 → SELL
* Otherwise → HOLD

Extreme volatility conditions can override decisions to HOLD for risk management.

## Position & Risk Management

A separate risk layer turns the aggregated signal into an actual sized position rather than a bare direction. Given account equity, current ATR, and the signal's confidence, it computes:

* Position size, scaled by signal confidence and capped by both a per-trade risk budget and a hard max-position-size limit
* Stop-loss and take-profit levels, placed at a multiple of ATR from entry
* A portfolio-heat check across open positions, and a drawdown circuit-breaker that halts new entries past a configurable threshold
* An optional Kelly-criterion helper for sizing from historical win-rate/win-loss stats, capped at half-Kelly by default

This is exposed as part of `/decision`.

## Feature Engineering

All indicators are implemented manually using pandas and numpy. The system includes:

* RSI, MACD, EMA, SMA
* Bollinger Bands and ATR
* Volatility (10-day and 30-day)
* Momentum and Rate of Change
* Volume-based indicators and log returns

## Backtesting

The system includes a backtesting module to evaluate strategy performance on historical data, net of realistic trading frictions: every position change incurs a configurable commission (bps) plus modeled slippage (bps), and the backtest reports both gross and net performance so the actual cost drag is visible rather than hidden.

Key metrics:

* Total return (net and gross of costs) vs benchmark
* Sharpe ratio
* Sortino ratio
* Calmar ratio
* Maximum drawdown
* Win rate and alpha
* Transaction cost breakdown and total cost drag

### Walk-Forward Validation

A single backtest over one arbitrary train/test split can be misleading — it only tells you how the strategy did on one slice of history. The walk-forward validator instead retrains the model from scratch on a rolling window and evaluates strictly on the following, never-before-seen window, repeated across the full history. It reports per-fold metrics plus aggregate stats: consistency (% of folds with positive return), mean Sharpe across folds, mean directional accuracy, and a stitched out-of-sample equity curve showing what actually walking the strategy forward through time would have returned. This is the number to trust over a single `/backtest` run.

## API

The backend exposes REST endpoints for:

* `/predict` – ML predictions
* `/analyze` – agent reasoning outputs (including real news sentiment)
* `/decision` – final aggregated signal, plus a sized position/risk plan
* `/backtest` – historical simulation, net of transaction costs and slippage
* `/walk-forward` – rolling out-of-sample validation across the full history
* `/market-data/{ticker}` – price and indicator data

## Tech Stack

* **Backend:** Python, FastAPI, XGBoost, scikit-learn, pandas, numpy, yfinance, VADER (news sentiment)
* **Frontend:** Next.js, TypeScript, Tailwind CSS, Recharts
* **Infrastructure:** Docker, Docker Compose

## Running Locally

Clone the repository and start both backend and frontend:

```bash
git clone https://github.com/ojas12r/algo-trading-ai.git
cd algo-trading-ai
```

Backend:

```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload
```

Frontend:

```bash
cd frontend
npm install
npm run dev
```

The frontend runs on port 3000 and communicates with the backend on port 8000.

## Data Source

Market data is sourced from Yahoo Finance using the yfinance library with split-adjusted prices for consistency.

## Disclaimer

This project is for educational and research purposes only. It does not constitute financial advice. Past performance does not guarantee future results.
