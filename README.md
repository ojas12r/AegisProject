# Aegis

Five independent models vote on a stock. Aegis weighs the votes, explains each one, measures how much a bad day could cost, and shows how the whole method did on data it had never seen.

![The Aegis landing page: the name spelled in 5,860 beads, one for each trading day](docs/screenshot.jpg)

The demo plays 360 recorded days of the Nifty 50. Drag the line to a date, or drag a vote to see what would have changed the call. With the backend running, Aegis weighs any stock on any past day, using only what was known at that close.

**Stack:** FastAPI, XGBoost, an LSTM written in NumPy, GARCH risk models, SQLite, Next.js, TypeScript, Docker.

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

A voice with no data abstains and its weight is shared out. The result is a score from 1 to 10. A new position needs a strong vote and is kept until the vote turns, because acting on every small change cost more than it earned.

```
backend/data -> features -> models + agents -> agents/panel.py -> agents/policy.py -> risk -> main.py -> frontend
                                                                  portfolio (many stocks) ^      audit (every decision)
```

## Does it work?

It has not shown an edge. Nifty 50, 17 August 2020 to 31 May 2023, 11 unseen quarters, costs of 0.15% each way:

| | Return | Before costs | Worst fall | Sharpe, 95% range | Traded a year |
|---|---|---|---|---|---|
| Buy and hold | +64.8% | +64.8% | −17.2% | 1.24 | once |
| **Aegis, the five-voice vote** | **+32.9%** | +39.0% | −10.6% | 1.15 (−0.22 to 2.56) | 11× the account |
| The same vote, acting on every change | +2.3% | +35.6% | −12.2% | 0.13 (−1.19 to 1.51) | 68× |
| XGBoost alone | +21.8% | +89.0% | −13.9% | 0.68 (−0.42 to 1.83) | 107× |

**Correction:** versions before 3.0 showed XGBoost's +21.8% under the name Aegis. The vote itself had not been backtested.

- **It could be luck.** With the same trades on random dates, 26% of tries do at least as well before costs.
- **The trading rule was chosen on earlier data.** 30 variants were scored on 2012 to August 2020, and all 30 are in [`research/trials.json`](research/trials.json). The winner made +41% there while the index made +141%. After allowing for 30 tries, the chance that its edge was real is 9%. The later years had been looked at before with older rules, so they are not perfectly clean.
- **Retraining daily, as the app does, made +50.7%** over the same 693 days. The quarterly result above is the cautious one, and the one you can run on any stock.
- **The trade plan's stops and targets did not help.** With its small sizes, 15 trades made −0.8%.

## Risk

Before sizing anything, Aegis forecasts tomorrow's VaR (99%) and CVaR (97.5%). Four models were tested on 5,860 days of the Nifty 50 since 2000. About 59 breaches are expected, and p below 0.05 is a fail.

| Model | Breaches | Right number (Kupiec) | Not in clusters (Christoffersen) | CVaR large enough | |
|---|---|---|---|---|---|
| **Filtered historical, in use** | 65 | 0.41 | 0.75 | 0.48 | pass |
| GJR-GARCH, Student t | 71 | 0.12 | 0.88 | 0.05 | pass, barely |
| Plain history, 1,000 days | 71 | 0.12 | under 0.001 | 0.19 | fail |
| Normal, 250 days | 116 | under 0.001 | under 0.001 | under 0.001 | fail |

`scripts/validate_risk.py --check` runs in CI and stops the build if the model in use fails. None of the four handled 2020: the best had 11 breaches that year and the one in use had 12, which is Basel's red zone. Details and limits are in [docs/risk-model.md](docs/risk-model.md).

## Portfolio

`POST /portfolio` takes up to 30 stocks and what you own. It finds the long-only mix with the smallest CVaR (an exact linear program), holds cash until the whole account risks at most 2% on the worst one day in forty, shows how much of the risk each stock carries, and lists the orders. Small differences are not traded.

20 US stocks, December 2000 to December 2022, rebalanced monthly, after costs:

| | A year | Worst fall | Average of the worst 2.5% of days | Sharpe |
|---|---|---|---|---|
| Aegis | +9.6% | −28.5% | −2.06%, against a 2% limit | 0.85 |
| Equal amounts | +13.2% | −48.7% | −3.66% | 0.74 |

All 20 companies were still large in 2022, which flatters both. The vote does not move these weights, because it has not earned that.

## Every decision can be made again

Each answer is saved in SQLite with its exact prices, settings and library versions. `POST /decisions/{id}/replay` retrains the models from the saved prices and compares every field. Records are chained by fingerprint, so `GET /decisions/check` finds an edited one.

## The landing page

One bead for every trading day of the Nifty 50 since 2000, 5,860 in all. The same beads spell the name, draw the price, pile up against the risk forecast and end as the tested quarters. You can pick a date and follow that day down the page. The code is in `frontend/src/beads`, the data in `frontend/public/demo/beads.json`, and a test compares it with the risk report and the walk-forward. With reduced motion, or without WebGL or JavaScript, the same words stand with still pictures.

## Tests

```bash
cd backend && pip install -r requirements-dev.txt && python -m pytest
```

| Script | What it does |
|---|---|
| `validate_risk.py` | Tests the four risk models |
| `choose_policy.py` | Scores the 30 trading rules, then the winner on unseen days |
| `backtest_portfolio.py` | Runs the portfolio rules over 22 years |
| `record_votes.py` | Records the vote for every day since 2012 |
| `record_demo.py`, `record_replay.py`, `record_beads.py` | Record what the demo and the landing page show, run in this order |

## Limits

- Yahoo Finance is an unofficial source and may rate-limit.
- The vote weights are chosen by hand, and may have been influenced by the years they are tested on.
- The vote has been tested on one index. The news voice has never been tested, because no archive of past headlines exists.
- No live or paper trading yet. Drawdown and open risk are what you tell it.
- Backtest costs are a flat 0.15% unless you choose the Indian delivery or futures schedule.
- There is no login, so run it on your own machine or behind one.
- The cache and rate limiter live in memory, so they are per process.

For research and education. Not investment advice. History is in [CHANGELOG.md](CHANGELOG.md).
