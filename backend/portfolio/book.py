"""One account holding many stocks: target weights, where the risk sits, limits, and the orders to get there.

The five-voice vote does not move these weights. It has not shown an edge on unseen data, so the book is built from
risk alone. Shares are bought with money the account has: no shorting and no borrowing.
"""

from dataclasses import asdict, dataclass

import numpy as np
import pandas as pd
from data.data_fetcher import BadRequest
from risk.stress import crises, worst_windows
from risk.var_engine import MIN_DAYS, conditional_vol, fit_garch, forecast

from portfolio.optimizer import min_cvar

LOOKBACK = 750  # days the optimiser learns from


@dataclass(frozen=True)
class Limits:
    max_weight: float = 0.15  # of equity in one stock
    max_cvar: float = 0.02  # one-day 97.5% CVaR of the whole account
    min_trade: float = 0.02  # of equity. A smaller difference from target is left alone


LIMITS = Limits()


def risk_of(
    returns: pd.DataFrame, weights: np.ndarray, params: dict | None = None
) -> tuple[float, float, np.ndarray]:
    """99% VaR, 97.5% CVaR, and each stock's part of that CVaR. The parts add up to the whole."""
    r = returns.to_numpy()[-1000:]
    total = r @ weights
    if not np.any(weights) or total.std() == 0:
        return 0.0, 0.0, np.zeros(len(weights))
    params = params or fit_garch(total)
    f = forecast(total, params=params)
    vol, _ = conditional_vol(total, params)
    surprise = total / vol
    tail = surprise <= np.quantile(surprise, 0.025)
    part = -(r[tail] * weights / vol[tail, None]).mean(axis=0)
    return f.var_99, f.es_975, part / part.sum() * f.es_975


def target(returns: pd.DataFrame, limits: Limits = LIMITS) -> np.ndarray:
    """Smallest-CVaR weights, scaled down into cash when the whole account would risk too much."""
    w = min_cvar(returns.to_numpy()[-LOOKBACK:], limits.max_weight)
    _, es, _ = risk_of(returns, w)
    return w * min(1.0, limits.max_cvar / es) if es > 0 else w


def rebalance(now: np.ndarray, want: np.ndarray, limits: Limits = LIMITS) -> np.ndarray:
    """Move to target only where the gap is worth a trade, or where a limit is broken."""
    small = (np.abs(want - now) < limits.min_trade) & (now <= limits.max_weight + 1e-9)
    small &= ~((want < 1e-6) & (now > 0))  # a stock with no target is sold completely
    out = np.where(small, now, want)
    return out / out.sum() if out.sum() > 1 else out


def checks(weights: np.ndarray, es: float, limits: Limits) -> list[dict]:
    cap = max(limits.max_weight, 1 / len(weights))
    rows = [
        ("Largest holding", weights.max(), cap),
        ("One-day CVaR", es, limits.max_cvar),
        ("Money invested", weights.sum(), 1.0),
    ]
    return [
        {
            "name": n,
            "value_pct": round(float(v) * 100, 2),
            "limit_pct": round(m * 100, 2),
            "ok": bool(v <= m + 5e-4),
        }
        for n, v, m in rows
    ]


def build(
    closes: pd.DataFrame, equity: float, holdings: dict | None = None, limits: Limits = LIMITS, cost_bps=15.0
):
    """The full picture for one account at the last close in `closes`."""
    returns = closes.pct_change().iloc[1:]
    if len(returns) < MIN_DAYS:
        raise BadRequest(f"These stocks share {len(returns)} days of history. A portfolio needs {MIN_DAYS}.")
    names, price = list(closes.columns), closes.iloc[-1].to_numpy(float)
    held = np.array([float((holdings or {}).get(n, 0)) for n in names])
    now = held * price / equity
    if now.sum() > 1.0005:
        raise BadRequest("These holdings are worth more than the account.")
    _, es_now, _ = risk_of(returns, now)

    want = rebalance(now, target(returns, limits), limits)
    _, es, _ = risk_of(returns, want)
    if es > limits.max_cvar:  # untraded small gaps can leave the book slightly over its budget
        want = want * limits.max_cvar / es
    # Whole shares, rounded down, leaving room for the cost of trading.
    room = 1 - cost_bps / 10_000
    shares = np.where(np.isclose(want, now, atol=1e-12), held, np.floor(want * room * equity / price + 1e-9))
    weights = shares * price / equity
    var, es, part = risk_of(returns, weights)
    change = shares - held
    traded = float(np.abs(change) @ price)
    path = pd.Series(returns.to_numpy() @ weights, index=returns.index)

    return {
        "as_of": str(closes.index[-1].date()),
        "equity": equity,
        "invested_pct": round(float(weights.sum()) * 100, 2),
        "var_pct": round(var * 100, 3),
        "cvar_pct": round(es * 100, 3),
        "cvar_amount": round(es * equity, 2),
        "holdings": sorted(
            (
                {
                    "ticker": n,
                    "shares": float(shares[i]),
                    "price": round(float(price[i]), 2),
                    "weight_pct": round(float(weights[i]) * 100, 2),
                    "cvar_share_pct": round(float(part[i] / es) * 100, 2) if es else 0.0,
                }
                for i, n in enumerate(names)
                if shares[i] > 0
            ),
            key=lambda h: -h["weight_pct"],
        ),
        "orders": [
            {"ticker": n, "side": "buy" if change[i] > 0 else "sell", "shares": abs(float(change[i]))}
            for i, n in enumerate(names)
            if change[i]
        ],
        "turnover_pct": round(traded / equity * 100, 2),
        "cost": round(traded * cost_bps / 10_000, 2),
        "checks_before": checks(now, es_now, limits),
        "checks_after": checks(weights, es, limits),
        "worst": worst_windows(path),
        "crises": crises(path),
        "limits": asdict(limits),
    }
