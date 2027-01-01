"""Vectorised backtest. Signals formed at today's close are held over tomorrow's return, net of costs."""

import numpy as np
import pandas as pd

from backtesting.costs import Costs

TRADING_DAYS = 252


def rule_signals(df: pd.DataFrame) -> np.ndarray:
    """The transparent technical rule: four votes, act when at least two net votes agree."""
    score = (
        np.where(df["RSI"] < 35, 1, np.where(df["RSI"] > 65, -1, 0))
        + np.where(df["MACD"] > df["MACD_Signal"], 1, -1)
        + np.where(df["EMA_Cross"] > 0, 1, -1)
        + np.where(df["Momentum_5"] > 0.02, 1, np.where(df["Momentum_5"] < -0.02, -1, 0))
    )
    return np.where(score >= 2, 1.0, np.where(score <= -2, -1.0, 0.0))


def simulate(close: pd.Series, signals, cost: float | Costs = 15.0, allow_short: bool = True) -> pd.DataFrame:
    """Row t earns signal[t-1] * return[t]; changing position at t-1 is charged on that trade's first day.

    cost: basis points per unit traded, or separate rates for buying and selling."""
    cost = cost if isinstance(cost, Costs) else Costs(cost, cost)
    position = pd.Series(np.asarray(signals, dtype=float), index=close.index)
    if not allow_short:
        position = position.clip(lower=0)
    held = position.shift(1).fillna(0.0)
    market = close.pct_change().fillna(0.0)
    change = held.diff().fillna(held)
    gross = held * market
    paid = (change.clip(lower=0) * cost.buy - change.clip(upper=0) * cost.sell) / 10_000
    return pd.DataFrame(
        {
            "held": held,
            "market": market,
            "gross": gross,
            "cost": paid,
            "turnover": change.abs(),
            "net": gross - paid,
        }
    )


def trades_from(sim: pd.DataFrame) -> list[dict]:
    """Group consecutive days with the same non-zero position into one trade."""
    out, block = [], (sim["held"] != sim["held"].shift()).cumsum()
    for _, days in sim.groupby(block):
        side = days["held"].iloc[0]
        if side:
            out.append(
                {
                    "side": "long" if side > 0 else "short",
                    "from": str(days.index[0].date()),
                    "to": str(days.index[-1].date()),
                    "days": len(days),
                    "return_pct": round(float(((1 + days["net"]).prod() - 1) * 100), 2),
                }
            )
    return out


def metrics(net: pd.Series, market: pd.Series) -> dict:
    equity, bench = (1 + net).cumprod(), (1 + market).cumprod()
    years = max(len(net) / TRADING_DAYS, 1 / TRADING_DAYS)
    peak = np.maximum(equity.cummax(), 1.0)
    drawdown = float((equity / peak - 1).min())
    spread, downside = net.std(), np.sqrt((net.clip(upper=0) ** 2).mean())
    cagr = float(equity.iloc[-1] ** (1 / years) - 1)
    bench_peak = np.maximum(bench.cummax(), 1.0)
    return {
        "total_return": round((float(equity.iloc[-1]) - 1) * 100, 2),
        "buy_hold_return": round((float(bench.iloc[-1]) - 1) * 100, 2),
        "excess_return": round(float(equity.iloc[-1] - bench.iloc[-1]) * 100, 2),
        "cagr": round(cagr * 100, 2),
        "sharpe_ratio": round(float(net.mean() / spread * np.sqrt(TRADING_DAYS)), 2) if spread > 0 else 0.0,
        "sortino_ratio": round(float(net.mean() / downside * np.sqrt(TRADING_DAYS)), 2)
        if downside > 0
        else 0.0,
        "calmar_ratio": round(cagr / abs(drawdown), 2) if drawdown < 0 else 0.0,
        "max_drawdown": round(drawdown * 100, 2),
        "buy_hold_max_drawdown": round(float((bench / bench_peak - 1).min()) * 100, 2),
    }


class Backtester:
    def run(
        self,
        features: pd.DataFrame,
        initial_capital: float = 100_000.0,
        cost: Costs = Costs.flat(10, 5),
        signals=None,
        allow_short: bool = True,
    ) -> dict:
        """`features` carries its own Close column, so prices and signals can never drift apart.

        (The previous version paired feature rows, which start ~200 days in, with the *first* rows
        of a separate raw price frame. Every reported return belonged to the wrong dates.)
        """
        if len(features) < 2:
            raise ValueError("Not enough data to backtest.")
        signals = rule_signals(features) if signals is None else np.asarray(signals)
        if len(signals) != len(features):
            raise ValueError("signals and features must have the same length")
        sim = simulate(features["Close"], signals, cost, allow_short)
        trades = trades_from(sim)
        equity, bench = (
            initial_capital * (1 + sim["net"]).cumprod(),
            initial_capital * (1 + sim["market"]).cumprod(),
        )
        wins = [t for t in trades if t["return_pct"] > 0]
        result = metrics(sim["net"], sim["market"])
        result.update(
            {
                "win_rate": round(len(wins) / len(trades) * 100, 1) if trades else 0.0,
                "exposure_pct": round(float((sim["held"] != 0).mean() * 100), 1),
                "cost_drag_pct": round(float(((1 + sim["gross"]).prod() - (1 + sim["net"]).prod()) * 100), 2),
                "initial_capital": initial_capital,
                "final_capital": round(float(equity.iloc[-1]), 2),
            }
        )
        return {
            "metrics": result,
            "equity_curve": [
                {"date": str(d.date()), "strategy": round(float(a), 2), "benchmark": round(float(b), 2)}
                for d, a, b in zip(sim.index, equity, bench, strict=False)
            ],
            "trades": trades[-50:],
            "total_trades": len(trades),
            "costs": {"buy_bps": round(cost.buy, 2), "sell_bps": round(cost.sell, 2)},
        }
