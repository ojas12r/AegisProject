"""Tests a risk model must pass before anyone should size a position with it.

Each test returns a p-value. Below 0.05 the model fails.

- Kupiec: did the loss go past VaR as often as promised?
- Christoffersen: or did the breaches arrive in clusters, when they hurt most?
- Shortfall test (McNeil and Frey): on the days past VaR, was the average loss as large as CVaR said?
"""

import numpy as np
import pandas as pd
from scipy.special import xlogy
from scipy.stats import chi2

from risk.var_engine import WINDOW, fit_garch, forecast

REFIT = 21  # trading days between GARCH refits in a rolling test
PASS = 0.05


def _bernoulli(hits: float, n: float, p: float) -> float:
    return float(xlogy(n - hits, 1 - p) + xlogy(hits, p))


def kupiec(hits: np.ndarray, level: float) -> float:
    n, x = len(hits), int(np.sum(hits))
    ratio = -2 * (_bernoulli(x, n, level) - _bernoulli(x, n, x / n))
    return float(chi2.sf(max(0.0, ratio), 1))


def christoffersen(hits: np.ndarray) -> float:
    """Independence: a breach today must not make a breach tomorrow more likely."""
    before, after = np.asarray(hits[:-1], bool), np.asarray(hits[1:], bool)
    calm, hot = np.sum(~before), np.sum(before)
    if hot == 0 or after.sum() == 0:
        return 1.0
    from_calm, from_hot = np.sum(~before & after), np.sum(before & after)
    pooled = (from_calm + from_hot) / (calm + hot)
    one = _bernoulli(from_calm + from_hot, calm + hot, pooled)
    two = _bernoulli(from_calm, calm, from_calm / calm) + _bernoulli(from_hot, hot, from_hot / hot)
    return float(chi2.sf(max(0.0, -2 * (one - two)), 1))


def basel_zone(breaches: int) -> str:
    """Basel MAR32: breaches of 99% VaR in 250 trading days."""
    return "green" if breaches <= 4 else "amber" if breaches <= 9 else "red"


def shortfall_test(loss, var, es, draws: int = 4000, seed: int = 0) -> float:
    """One-sided bootstrap: a low p-value means losses past VaR were larger than CVaR allowed for."""
    loss, var, es = (np.asarray(a, float) for a in (loss, var, es))
    past = loss > var
    gap = (loss[past] - es[past]) / var[past]
    if len(gap) < 5 or gap.std() == 0:
        return float("nan")

    def score(x, axis=-1):
        return x.mean(axis) / (x.std(axis, ddof=1) / np.sqrt(x.shape[axis]))

    rng = np.random.default_rng(seed)
    sample = rng.choice(gap - gap.mean(), (draws, len(gap)))
    return float(np.mean(score(sample) >= score(gap)))


def rolling(returns: pd.Series, model: str = "filtered", side: int = 1) -> pd.DataFrame:
    """One forecast per day, each made from the days before it only."""
    r, rows, params = returns.to_numpy(float), [], None
    for i in range(WINDOW, len(r)):
        past = r[i - WINDOW : i]
        if model in ("filtered", "garch_t") and (i - WINDOW) % REFIT == 0:
            params = fit_garch(past)
        f = forecast(past, side, model, params)
        rows.append((f.var_99, f.var_975, f.es_975))
    out = pd.DataFrame(rows, columns=["var_99", "var_975", "es_975"], index=returns.index[WINDOW:])
    out.insert(0, "loss", -side * r[WINDOW:])
    return out


def score(days: pd.DataFrame) -> dict:
    hits = (days["loss"] > days["var_99"]).to_numpy()
    by_year = hits.astype(int).cumsum()
    last_250 = by_year - np.concatenate([np.zeros(250, int), by_year[:-250]]) if len(hits) > 250 else by_year
    tests = {
        "right_number": kupiec(hits, 0.01),
        "spread_out": christoffersen(hits),
        "cvar_large_enough": shortfall_test(days["loss"], days["var_975"], days["es_975"]),
    }
    return {
        "days": len(days),
        "from": str(days.index[0].date()),
        "to": str(days.index[-1].date()),
        "breaches": int(hits.sum()),
        "expected": round(len(days) * 0.01, 1),
        "worst_250_days": int(last_250.max()),
        "zone_now": basel_zone(int(last_250[-1])),
        "zone_worst": basel_zone(int(last_250.max())),
        "tests": {k: round(v, 4) for k, v in tests.items()},
        "passed": all(v >= PASS for v in tests.values()),
    }


def validate(returns: pd.Series, model: str = "filtered", side: int = 1) -> dict:
    return {"model": model, **score(rolling(returns, model, side))}
