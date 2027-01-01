"""How much can this position lose tomorrow?

VaR at 99% is the loss to expect on one day in a hundred. CVaR at 97.5% (expected shortfall) is the average
loss on the worst one day in forty. Both are fractions of the position: 0.03 means 3% of its value.

The default, filtered historical simulation, scales past surprises by today's volatility: a GJR-GARCH model
tracks how rough the market is now, and the shape of the tail comes from what really happened. The other three
are kept as challengers. risk/validation.py decides which of them deserves to be the default.
"""

import warnings
from dataclasses import asdict, dataclass

import numpy as np
from scipy.signal import lfilter
from scipy.stats import norm, t

WINDOW = 1000  # trading days each forecast learns from
MIN_DAYS = 500  # fewer than this and there is no honest tail to measure
MODELS = ("filtered", "garch_t", "historical", "normal")
NORMAL_DAYS = 250  # the textbook model looks at one year


class TooLittleHistory(ValueError):
    """There are not enough days to measure a tail. The caller must not size a position."""


@dataclass(frozen=True)
class RiskForecast:
    model: str
    days: int
    var_99: float
    var_975: float
    es_975: float

    def as_dict(self) -> dict:
        return {k: round(v, 6) if isinstance(v, float) else v for k, v in asdict(self).items()}


def fit_garch(returns: np.ndarray) -> dict:
    """GJR-GARCH(1,1) with Student t shocks, fitted on percent returns for numerical stability."""
    from arch import arch_model

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        fitted = arch_model(returns * 100, vol="GARCH", p=1, o=1, q=1, dist="t").fit(disp="off")
    p = fitted.params
    return {
        "mu": p["mu"],
        "omega": p["omega"],
        "alpha": p["alpha[1]"],
        "gamma": p["gamma[1]"],
        "beta": min(p["beta[1]"], 0.9999),
        "nu": p["nu"],
    }


def conditional_vol(returns: np.ndarray, p: dict) -> tuple[np.ndarray, float]:
    """Yesterday-based volatility for every day in the window, and the forecast for the day after it."""
    shock = returns * 100 - p["mu"]
    push = p["omega"] + (p["alpha"] + p["gamma"] * (shock < 0)) * shock**2
    start = float(np.mean(shock[:75] ** 2))
    # v[t+1] = push[t] + beta * v[t], solved in one pass
    variance, _ = lfilter([1.0], [1.0, -p["beta"]], push, zi=[p["beta"] * start])
    variance = np.concatenate([[start], variance])
    return np.sqrt(variance[:-1]), float(np.sqrt(variance[-1]))


def _tail(sample: np.ndarray, level: float) -> tuple[float, float]:
    """Quantile and the mean beyond it, both as positive losses."""
    q = np.quantile(sample, level)
    return -float(q), -float(sample[sample <= q].mean())


def forecast(returns, side: int = 1, model: str = "filtered", params: dict | None = None) -> RiskForecast:
    """Risk for the next trading day, from daily returns up to and including today.

    side: 1 for a long position, -1 for a short one, which loses when the price rises.
    params: GARCH parameters fitted earlier, so a long backtest does not refit every day.
    """
    r = np.asarray(returns, dtype=float)
    r = r[np.isfinite(r)][-WINDOW:]
    if len(r) < MIN_DAYS:
        raise TooLittleHistory(f"{len(r)} days of history. Measuring risk needs at least {MIN_DAYS}.")
    if model not in MODELS:
        raise ValueError(f"Unknown risk model {model!r}")
    if r.std() == 0:
        return RiskForecast(model, len(r), 0.0, 0.0, 0.0)

    if model == "historical":
        v99, (v975, es) = _tail(side * r, 0.01)[0], _tail(side * r, 0.025)
    elif model == "normal":
        last = side * r[-NORMAL_DAYS:]
        m, s = last.mean(), last.std(ddof=1)
        v99, v975 = (-(m + s * norm.ppf(a)) for a in (0.01, 0.025))
        es = s * norm.pdf(norm.ppf(0.025)) / 0.025 - m
    else:
        p = params or fit_garch(r)
        vol, tomorrow = conditional_vol(r, p)
        if model == "filtered":
            surprise = side * (r * 100 - p["mu"]) / vol
            v99, (v975, es) = _tail(surprise, 0.01)[0], _tail(surprise, 0.025)
        else:
            nu, unit = p["nu"], np.sqrt((p["nu"] - 2) / p["nu"])  # t rescaled to unit variance
            v99, v975 = (-unit * t.ppf(a, nu) for a in (0.01, 0.025))
            q = t.ppf(0.025, nu)
            es = unit * t.pdf(q, nu) / 0.025 * (nu + q**2) / (nu - 1)
        drift = side * p["mu"]
        v99, v975, es = ((tomorrow * x - drift) / 100 for x in (v99, v975, es))
    # A strong drift can push a forecast below zero. Reporting a negative loss would invite a bigger position.
    return RiskForecast(model, len(r), *(max(0.0, float(x)) for x in (v99, v975, es)))
