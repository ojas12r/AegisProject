"""Runs the portfolio rules month by month on the past, against equal weights in the same stocks."""

import numpy as np
import pandas as pd
from backtesting.backtester import metrics
from backtesting.costs import Costs
from backtesting.evidence import sharpe_range

from portfolio.book import LIMITS, LOOKBACK, Limits, rebalance, target

MONTH = 21


def run(returns: pd.DataFrame, rule, cost: Costs, first: int) -> tuple[np.ndarray, float, np.ndarray]:
    """Weights drift with prices between rebalances. Each choice uses returns up to that close only."""
    r, w = returns.to_numpy(), np.zeros(returns.shape[1])
    net, traded, invested = [], 0.0, []
    for i in range(first, len(r)):
        paid = 0.0
        if (i - first) % MONTH == 0:
            want = rule(returns.iloc[:i], w)
            change = want - w
            paid = (change.clip(min=0).sum() * cost.buy - change.clip(max=0).sum() * cost.sell) / 10_000
            traded += np.abs(change).sum()
            w = want
        day = float(w @ r[i])
        net.append((1 - paid) * (1 + day) - 1)
        invested.append(w.sum())
        w = w * (1 + r[i]) / (1 + day)
    return np.array(net), traded, np.array(invested)


def backtest(closes: pd.DataFrame, cost: Costs, limits: Limits = LIMITS, first: int = LOOKBACK) -> dict:
    returns = closes.pct_change().iloc[1:]
    n = returns.shape[1]
    rules = {
        "aegis": lambda past, now: rebalance(now, target(past, limits), limits),
        "equal": lambda past, now: np.full(n, 1 / n),
    }
    index, curve, out = returns.index[first:], {}, {}
    nets = {k: run(returns, rule, cost, first) for k, rule in rules.items()}
    bench = pd.Series(nets["equal"][0], index=index)
    for k, (net, traded, invested) in nets.items():
        s = pd.Series(net, index=index)
        tail = np.sort(net)[: max(1, int(len(net) * 0.025))]
        low, high = sharpe_range(s)
        m = metrics(s, bench)
        out[k] = {
            **{x: m[x] for x in ("total_return", "cagr", "sharpe_ratio", "max_drawdown")},
            "sharpe_low": low,
            "sharpe_high": high,
            "worst_days_pct": round(float(-tail.mean()) * 100, 2),
            "turnover_per_year": round(traded / len(net) * 252, 2),
            "invested_pct": round(float(invested.mean()) * 100, 1),
        }
        curve[k] = (1 + s).cumprod()
    return {
        "from": str(index[0].date()),
        "to": str(index[-1].date()),
        "metrics": out,
        "curve": pd.DataFrame(curve),
    }
