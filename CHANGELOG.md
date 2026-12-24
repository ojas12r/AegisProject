# Changelog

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
