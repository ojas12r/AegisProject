# AegisProject

**An explainable algorithmic trading system combining gradient-boosted and recurrent ML models with a multi-agent reasoning layer.**

AegisProject doesn't just output a BUY/SELL signal — it runs multiple models and specialized agents in parallel, and aggregates their outputs into a final decision with a confidence score, a sized position/risk plan, and a full reasoning trace. Every signal is backed by transparent logic you can inspect, not a black box.

> **Disclaimer:** This project is for educational and research purposes only. It does not constitute financial advice, and past backtest performance does not guarantee future results. See [Disclaimer](#disclaimer).

---

## Table of Contents

- [Architecture](#architecture)
- [Machine Learning Layer](#machine-learning-layer)
- [Multi-Agent Reasoning Layer](#multi-agent-reasoning-layer)
- [Position & Risk Management](#position--risk-management)
- [Feature Engineering](#feature-engineering)
- [Backtesting](#backtesting)
- [Walk-Forward Validation](#walk-forward-validation)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [API Reference](#api-reference)
- [Tech Stack](#tech-stack)
- [Roadmap](#roadmap)
- [Disclaimer](#disclaimer)

---

## Architecture

The system is built around two core layers that run concurrently and feed into a single aggregated decision:

```
                     ┌─────────────────────┐
                     │   Data & Features    │
                     │  (yfinance + TA-lib   │
                     │   style indicators)   │
                     └──────────┬───────────┘
                                │
              ┌─────────────────┴─────────────────┐
              ▼                                     ▼
   ┌─────────────────────┐              ┌─────────────────────────┐
   │  Machine Learning     │              │  Multi-Agent Reasoning   │
   │  ─────────────────    │              │  ─────────────────────   │
   │  • XGBoost (reg/cls)  │              │  • Technical Agent        │
   │  • LSTM (NumPy, BPTT) │              │  • Sentiment Agent (real   │
   │                        │              │    news + VADER)          │
   │                        │              │  • Volatility Agent       │
   └──────────┬─────────────┘              └────────────┬──────────────┘
              │                                          │
              └──────────────────┬───────────────────────┘
                                  ▼
                     ┌─────────────────────────┐
                     │       Aggregator          │
                     │  weighted decision engine │
                     └──────────────┬────────────┘
                                    ▼
                     ┌─────────────────────────┐
                     │   Risk & Position Sizer   │
                     │  ATR stops, Kelly cap,     │
                     │  drawdown circuit-breaker  │
                     └──────────────┬────────────┘
                                    ▼
                         Final decision + sized
                          trade plan + reasoning
```

## Machine Learning Layer

**XGBoost** is trained on a comprehensive set of engineered technical features — RSI, MACD, moving averages, Bollinger Bands, volatility measures, momentum indicators, and volume-based signals — and outputs both a numerical next-day return prediction and a directional (BUY/SELL) classification.

**LSTM** is a real gated-recurrent model — input/forget/output gates and a cell state, trained end-to-end with backpropagation-through-time and Adam — implemented from scratch in NumPy rather than pulled from a heavyweight DL framework, keeping the deployment footprint small. It operates on rolling windows of historical price data to capture temporal dependencies, producing a next-day prediction plus a short-term (5-day) price trajectory. Trained models are cached per ticker and only retrained when the underlying price data changes, so repeated requests don't pay the full training cost every time.

## Multi-Agent Reasoning Layer

Three agents analyze the market independently and run **asynchronously**:

| Agent | What it does |
|---|---|
| **Technical Agent** | Evaluates RSI, MACD, EMA alignment, and Bollinger Band positioning to generate a directional signal. |
| **Sentiment Agent** | Pulls real, current headlines for the ticker via `yfinance` and scores them with VADER sentiment analysis, combined with volume/momentum patterns to detect accumulation or distribution behavior. If no headlines are available for a given cycle, it says so explicitly and falls back to volume/momentum only — it never fabricates a sentiment score. |
| **Volatility Agent** | Classifies the market into volatility regimes and identifies expansion, contraction, or extreme conditions. |

Each agent produces a decision, a confidence score, and a structured, human-readable reasoning trace.

### Aggregator

The aggregator combines outputs from XGBoost, LSTM, and all three agents into a single weighted score:

- Score **> 0.35** → `BUY`
- Score **< -0.35** → `SELL`
- Otherwise → `HOLD`

Extreme volatility conditions can override the decision to `HOLD`, regardless of score, as a risk safeguard.

## Position & Risk Management

A dedicated risk layer turns the aggregated signal into an actual **sized position**, not just a bare direction. Given account equity, current ATR, and the signal's confidence, it computes:

- **Position size** — scaled by signal confidence, capped by both a per-trade risk budget and a hard max-position-size limit
- **Stop-loss and take-profit levels** — placed at a configurable multiple of ATR from entry
- **Portfolio heat check** — tracks total risk-at-stop across open positions against a configurable ceiling
- **Drawdown circuit-breaker** — halts new entries once account drawdown exceeds a configurable threshold
- **Kelly criterion helper** — optional sizing input from historical win-rate/win-loss stats, capped at half-Kelly by default

Exposed as part of the `/decision` endpoint response (`risk_plan`).

## Feature Engineering

All indicators are implemented manually with `pandas` and `numpy` — no black-box TA library:

- RSI, MACD, EMA, SMA
- Bollinger Bands and ATR
- Volatility (10-day and 30-day rolling)
- Momentum and Rate of Change
- Volume-based indicators and log returns

## Backtesting

The backtesting module evaluates strategy performance on historical data **net of realistic trading frictions**: every position change incurs a configurable commission (bps) plus modeled slippage (bps), and results report both gross and net performance so the true cost drag is visible rather than hidden.

**Metrics reported:**

- Total return (net and gross of costs) vs. buy-and-hold benchmark
- Sharpe ratio, Sortino ratio, Calmar ratio
- Maximum drawdown
- Win rate and alpha
- Transaction cost breakdown and total cost drag

## Walk-Forward Validation

A single backtest over one arbitrary train/test split can be misleading — it only shows performance on one slice of history. The walk-forward validator instead **retrains the model from scratch on a rolling window and evaluates strictly on the following, never-before-seen window**, repeated across the full history.

It reports per-fold metrics plus aggregate statistics:

- Consistency (% of folds with positive return)
- Mean Sharpe ratio across folds
- Mean directional accuracy
- A stitched out-of-sample equity curve — what actually walking the strategy forward through time would have returned

**This is the number to trust over a single `/backtest` run.**

## Project Structure

```
AegisProject/
├── backend/
│   ├── main.py                    # FastAPI app & route definitions
│   ├── models/
│   │   ├── ml_engine.py           # XGBoost + LSTM orchestration, model caching
│   │   └── lstm_numpy.py          # Real LSTM cell, BPTT + Adam, NumPy-only
│   ├── agents/
│   │   └── cot_agents.py          # Technical / Sentiment / Volatility agents + aggregator
│   ├── backtesting/
│   │   ├── backtester.py          # Historical simulation w/ transaction costs
│   │   └── walk_forward.py        # Rolling out-of-sample validation
│   ├── risk/
│   │   └── risk_manager.py        # Position sizing, stops, Kelly, drawdown gate
│   ├── data/
│   │   └── data_fetcher.py        # yfinance OHLCV + news fetching, caching
│   ├── features/
│   │   └── feature_engineer.py    # Technical indicator computation
│   ├── requirements.txt
│   └── Dockerfile
├── frontend/
│   ├── src/
│   │   ├── app/                   # Next.js app router pages
│   │   ├── components/            # Dashboard UI (charts, panels, cards)
│   │   └── lib/                   # API client + utilities
│   └── Dockerfile
├── docker-compose.yml
└── start.sh
```

## Getting Started

### Prerequisites

- Python 3.10+
- Node.js 18+
- (Optional) Docker & Docker Compose

### Clone

```bash
git clone https://github.com/ojas12r/AegisProject.git
cd AegisProject
```

### Backend

```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload
```

The API will be available at `http://localhost:8000`, with interactive docs at `http://localhost:8000/docs`.

### Frontend

```bash
cd frontend
npm install
npm run dev
```

The dashboard runs at `http://localhost:3000` and communicates with the backend on port `8000`.

### Docker (both services)

```bash
docker compose up --build
```

## API Reference

| Endpoint | Method | Description |
|---|---|---|
| `/health` | `GET` | Service health check |
| `/predict` | `POST` | Raw ML predictions (XGBoost + LSTM) |
| `/analyze` | `POST` | Full agent reasoning output, including real news sentiment |
| `/decision` | `POST` | Final aggregated signal **plus a sized position/risk plan** |
| `/backtest` | `POST` | Historical simulation, net of transaction costs and slippage |
| `/walk-forward` | `POST` | Rolling out-of-sample validation across the full history |
| `/market-data/{ticker}` | `GET` | Raw price and indicator data |

<details>
<summary><strong>Example: <code>POST /decision</code></strong></summary>

```bash
curl -X POST http://localhost:8000/decision \
  -H "Content-Type: application/json" \
  -d '{
    "ticker": "AAPL",
    "period": "1y",
    "equity": 100000,
    "current_drawdown": 0.0,
    "open_risk_pct": 0.0
  }'
```

Returns the aggregated decision, model predictions, full agent reasoning, and a `risk_plan` with concrete position size, entry, stop-loss, and take-profit levels.

</details>

<details>
<summary><strong>Example: <code>POST /walk-forward</code></strong></summary>

```bash
curl -X POST http://localhost:8000/walk-forward \
  -H "Content-Type: application/json" \
  -d '{
    "ticker": "AAPL",
    "period": "5y",
    "train_window": 252,
    "test_window": 63,
    "step": 63,
    "transaction_cost_bps": 10,
    "slippage_bps": 5
  }'
```

Returns per-fold out-of-sample metrics plus aggregate consistency, Sharpe, and directional accuracy stats.

</details>

## Tech Stack

**Backend:** Python · FastAPI · XGBoost · scikit-learn · pandas · NumPy · yfinance · VADER Sentiment

**Frontend:** Next.js · TypeScript · Tailwind CSS · Recharts

**Infrastructure:** Docker · Docker Compose

## Roadmap

- [ ] Swap VADER for a finance-tuned sentiment model (e.g. FinBERT) for sharper headline scoring
- [ ] Extend the LSTM to multivariate inputs (volume, volatility) rather than price-only sequences
- [ ] Live paper-trading loop against a broker sandbox API
- [ ] Persist walk-forward results for historical comparison across runs

## Disclaimer

This project is for **educational and research purposes only**. It does not constitute financial advice. All trading involves risk, including the risk of loss. Backtested and walk-forward performance is simulated on historical data and does not guarantee future results.
