# Aegis

Five independent models vote on a stock. Aegis weighs the votes, explains each one, and shows how the method did on data it had never seen.

![The Aegis landing page, with a buy verdict shown on a balance](docs/screenshot.jpg)

The demo plays 360 recorded days of the Nifty 50. Drag the line to a date, or drag a vote to see what would have changed the call. With the backend running, Aegis weighs any stock on any past day, using only what was known at that close.

**Stack:** FastAPI, XGBoost, an LSTM written in NumPy, Next.js, TypeScript, Docker.

## Run it

```bash
python start.py            # any Yahoo Finance symbol
python start.py --sample   # bundled Nifty 50 prices, no internet needed
```

Opens at http://localhost:3000. Needs Python 3.12+ and Node.js 20+. `docker compose up --build` works too.

## How a verdict is made

| Voice | Weight | What it looks at |
|---|---|---|
| Technical | 30% | RSI, MACD, moving averages, Bollinger Bands |
| XGBoost | 25% | 16 features, with SHAP values for every call |
| LSTM | 15% | The sequence of recent returns |
| News | 15% | Sentiment of recent headlines |
| Volatility | 15% | The market regime. It can veto a trade |

A voice with no data abstains and its weight is shared out. The result becomes a score from 1 to 10, and the risk layer turns it into a position size with a stop.

```
backend/data -> features -> models + agents -> agents/panel.py -> risk -> main.py -> frontend
```

## Does it work?

Nifty 50, August 2020 to May 2023: 11 unseen quarters, 0.15% cost per trade.

| | Aegis | Buy and hold |
|---|---|---|
| Total return | +21.8% | +64.8% |
| Worst fall | −13.9% | −17.2% |
| Direction accuracy | 55.7% | 58.6% for always guessing the common direction |

No. It has no edge on this index, and the app shows both results on its front page. The value of the project is the testing: walk-forward validation, a gap between training and test data, costs on every trade, and signals that are never paired with prices from the wrong day.

## Tests

```bash
cd backend && pip install -r requirements-dev.txt && python -m pytest
```

`scripts/record_replay.py` records the verdicts that the demo replays.

## Limits

- Yahoo Finance is an unofficial source and may rate-limit.
- The vote weights are chosen by hand.
- The cache and rate limiter live in memory, so they are per process.

For research and education. Not investment advice. History is in [CHANGELOG.md](CHANGELOG.md).
