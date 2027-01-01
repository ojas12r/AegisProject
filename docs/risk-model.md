# The risk model

**Purpose.** Forecast how much a position or a long-only portfolio can lose on the next trading day, so that its size can be limited. It is not meant for options, leverage, intraday risk or holding periods longer than a day.

## Method

1. Fit a GJR-GARCH(1,1) model with Student t shocks to the last 1,000 daily returns. It follows how rough the market is now, and lets falls raise volatility more than rises.
2. Divide each past return by its volatility on that day. What is left is the surprise.
3. Take the worst surprises on record and multiply them by tomorrow's volatility.

VaR (99%) is the loss passed on one day in a hundred. CVaR (97.5%) is the average loss on the worst one day in forty. A short position uses the other tail. With fewer than 500 days of history there is no forecast, and no trade is sized.

## How it is used

| Where        | Limit                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------- |
| One position | CVaR of at most 1% of equity, beside the stop-based size and the 25% cap. The smallest wins |
| A portfolio  | CVaR of at most 2% of equity. The rest stays in cash                                        |

## Tests

The three tests, and the result for each model, are in the README and in `research/risk_validation.json`. Each forecast uses only earlier days. GARCH is refitted every 21 days in the test, and at every decision in the app.

In CI, the model in use must reach p of at least 0.05 on all three tests.

## Known limits

- **It reacts, it does not foresee.** The first day of a crash is measured with yesterday's calm. In 2020 it had 12 breaches, against 2 or 3 in a normal year.
- **It was tested on one index.** `POST /risk` runs the same tests on any stock with about five years of history, where few breaches are expected and the tests are weak.
- **The one-day horizon assumes you can sell.** A stock that stops trading, or hits a circuit limit, can lose more.
- **A portfolio forecast uses today's weights on past returns.** It misses links between stocks that have never shown up in the history.

## When to look again

Run `python scripts/validate_risk.py` after any change to the model, and when new data arrives. Ten or more breaches in 250 days means the sizes should be cut until the reason is known.

## Sources

- Basel Committee, [MAR32: backtesting](https://www.bis.org/committees/bcbs/basel-framework/81326/chapter.pdf)
- Barone-Adesi, Giannopoulos and Vosper (1999), filtered historical simulation
- Kupiec (1995) and Christoffersen (1998), VaR tests
- McNeil and Frey (2000), the shortfall test
- Rockafellar and Uryasev (2000), CVaR optimisation
- Bailey and López de Prado (2014), [the deflated Sharpe ratio](https://papers.ssrn.com/abstract=2460551)
