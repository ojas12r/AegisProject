"""Could this result be luck?"""

import numpy as np
from scipy.stats import kurtosis, norm, skew

YEAR = 252


def sharpe(returns, axis=-1):
    """Annual Sharpe ratio with no risk-free rate taken off."""
    r = np.asarray(returns, float)
    spread = r.std(axis, ddof=1)
    return np.divide(r.mean(axis), spread, out=np.zeros_like(spread), where=spread > 0) * np.sqrt(YEAR)


def sharpe_range(returns, draws: int = 2000, block: int = 20, seed: int = 0) -> tuple[float, float]:
    """95% range from resampling whole months, which keeps calm and rough stretches together."""
    r = np.asarray(returns, float)
    n = len(r)
    starts = np.random.default_rng(seed).integers(0, n, (draws, n // block + 1, 1))
    days = ((starts + np.arange(block)) % n).reshape(draws, -1)[:, :n]
    low, high = np.percentile(sharpe(r[days]), [2.5, 97.5])
    return round(float(low), 2), round(float(high), 2)


def deflated_sharpe(returns, trials) -> float:
    """Chance that the true Sharpe is above what the best of this many lucky trials would show.

    Bailey and Lopez de Prado (2014). `trials` holds the annual Sharpe of every variant that was tried.
    """
    r, trials = np.asarray(returns, float), np.asarray(trials, float) / np.sqrt(YEAR)
    n, k, bar = len(r), len(trials), 0.0
    if k > 1:
        euler = 0.5772156649
        bar = trials.std(ddof=1) * ((1 - euler) * norm.ppf(1 - 1 / k) + euler * norm.ppf(1 - 1 / (k * np.e)))
    s = float(sharpe(r)) / np.sqrt(YEAR)
    spread = np.sqrt(1 - skew(r) * s + (kurtosis(r, fisher=False) - 1) / 4 * s**2)
    return float(norm.cdf((s - bar) * np.sqrt(n - 1) / spread))


def timing_test(held, market) -> float:
    """Chance of doing this well with the same trades at other times.

    The positions are slid along the calendar, so a strategy that was merely long in a rising market gains nothing.
    """
    h, m = np.asarray(held, float), np.asarray(market, float)
    actual = float(h @ m)
    others = np.array([np.roll(h, k) @ m for k in range(1, len(h))])
    return float((1 + np.sum(others >= actual)) / (1 + len(others)))
