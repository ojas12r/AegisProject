# Changelog

## 3.0

- **Correction: the published result was not the vote's.** The README and the site showed +21.8% as Aegis. That was XGBoost alone. The walk-forward now trades the five-voice vote, and XGBoost has its own line. The vote with the old trading rule made +2.3%.
- **A risk engine that is tested.** One-day VaR and CVaR from filtered historical simulation, three challenger models, and a CI check that fails the build when the model in use fails Kupiec, Christoffersen or the shortfall test. CVaR now limits every position.
- **Portfolios.** Up to 30 stocks, exact smallest-CVaR weights, risk by holding, limits, whole-share orders, and a 22-year backtest.
- **Far less trading.** A position needs a strong vote to open and is kept until the vote turns. Long only. Chosen from 30 variants on 2012 to August 2020, all of them published. Turnover fell from 68 to 11 times the account a year.
- **Every decision is saved and can be replayed** from its exact prices, settings and versions, with a check for edited records.
- **Luck is shown.** Each result has a 95% Sharpe range, a random-timing test and its cost before and after. The chosen rule has a deflated Sharpe ratio.
- **The trade plan is backtested** with its sizes, stops, targets, gaps and drawdown halt.
- **A new landing page.** One bead for every trading day since 2000. Pick a day and follow it through the price, the risk forecast and the backtest. The demo and portfolio pages share the new look.
- **Indian cost schedules** for delivery and futures, at the rates from 1 April 2026.

Changed for API users: `/decision` adds `id`, `action` and `risk`. In `/walk-forward`, `aggregate.vote` is the headline result. `/backtest` reports `costs.buy_bps` and `costs.sell_bps`.

## 2.1.1

- **The trade plan can be resized in the demo.** The account box was switched off there. Position sizing now also runs in the page, and a test checks it against every plan the backend recorded.
- **The score and the trade plan follow a moved vote.** Both used to stay on the recorded verdict.

## 2.1

- **Any day, not only today.** `/decision` and `/market-data` take `as_of`. The history is cut at that close before anything is computed, and a test deletes the later prices to prove the answer does not change.
- **New landing page.** The product in a window, how a verdict is made, the test result, what it has and has not achieved, and how to run it. No scroll effects and no animation library.
- **The demo is its own page.** Play 360 recorded days, drag the line to a date, or drag a vote to see what would have changed the call.
- **The LSTM trains about 20 times faster.** It now processes a batch at once instead of one sample at a time. Predictions match the old code to 15 decimal places.

## 2.0

These were real bugs. Each one has a regression test in `backend/tests/test_core.py`.

1. **The backtest used the wrong dates.** Indicator rows start about 200 days in, but they were paired with the *first* rows of the price series. On a 504-day Nifty sample the reported return was −17.9%; aligned, it is −2.9%.
2. **Live signals were a week old.** Dropping rows with missing *future* returns also dropped the five newest trading days.
3. **The LSTM could only say SELL on a rising stock.** It was trained on min-max scaled prices and clipped to the training range, so any new high was forecast to fall. It now learns returns.
4. **Walk-forward scored one strategy and traded another.** It measured XGBoost accuracy but backtested the technical rule. Now the model's own signals are traded, with an embargo day between train and test.
5. **Missing data produced invented predictions.** Fallbacks returned a hard-coded "BUY, 60%". Now the model abstains.
6. **The Docker setup could not work.** The browser was told to call `http://backend:8000`, a name that only exists inside Docker.

Also: expiring bounded cache, ticker validation, rate limiting, restricted CORS, errors that do not leak internals, Wilder smoothing for RSI and ATR.

### Also in this version

- The five voices moved from one 460-line file into `agents/`, one file each. The old name promised chain-of-thought reasoning, which these rules never did.
- Removed Kelly sizing and portfolio checks that nothing called.
- `python start.py` runs both halves on Windows, macOS and Linux.
