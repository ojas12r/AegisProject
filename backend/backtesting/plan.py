"""Trades the full risk plan day by day: size, stop, target, gaps, costs and the drawdown halt.

Entries fill at the close that produced the signal. If the next day opens beyond the stop, the exit fills at that
open, not at the stop. If one day touches both the stop and the target, it counts as the stop. After an exit, the
next entry waits for a new signal.
"""

import numpy as np
import pandas as pd
from risk.risk_manager import RiskManager

from backtesting.costs import Costs


def simulate_plan(bars, side, conviction, cvar, cost: Costs, equity: float = 100_000.0, risk=None) -> dict:
    """side: 1, -1 or 0 at each close. cvar: fraction of the position at risk for that side."""
    risk = risk or RiskManager()
    o, h, lo, c, atr = (bars[k].to_numpy(float) for k in ("Open", "High", "Low", "Close", "ATR"))
    cash_equity, peak, held, waiting = equity, equity, None, 0
    curve, trades, halted = [], [], None

    def leave(i, price, why):
        nonlocal cash_equity, held
        d = held["side"]
        bps = cost.sell if d > 0 else cost.buy
        cash_equity += d * held["shares"] * (price - held["mark"]) - held["shares"] * price * bps / 1e4
        trades.append(
            {
                "side": "long" if d > 0 else "short",
                "from": held["from"],
                "to": str(bars.index[i].date()),
                "entry": held["entry"],
                "exit": float(price),
                "why": why,
            }
        )
        held = None

    for i in range(len(c)):
        now = int(side[i])
        if held:
            d, stop, target = held["side"], held["stop"], held["target"]
            if d * (o[i] - stop) <= 0:
                leave(i, o[i], "gap")
            elif d * ((lo[i] if d > 0 else h[i]) - stop) <= 0:
                leave(i, stop, "stop")
            elif d * ((h[i] if d > 0 else lo[i]) - target) >= 0:
                leave(i, target, "target")
            if held is None:
                waiting = d
            else:
                cash_equity += d * held["shares"] * (c[i] - held["mark"])
                held["mark"] = c[i]
                if now != d:
                    leave(i, c[i], "signal")
        if now != waiting:
            waiting = 0
        peak = max(peak, cash_equity)
        if held is None and now and not waiting:
            plan = risk.size_position(
                equity=cash_equity,
                price=c[i],
                atr=atr[i],
                direction="BUY" if now > 0 else "SELL",
                confidence=float(conviction[i]),
                current_drawdown=1 - cash_equity / peak,
                cvar=None if cvar[i] is None or np.isnan(cvar[i]) else float(cvar[i]),
            )
            if plan["tradeable"]:
                bps = cost.buy if now > 0 else cost.sell
                cash_equity -= plan["position_value"] * bps / 1e4
                held = {
                    "side": now,
                    "shares": plan["shares"],
                    "entry": float(c[i]),
                    "mark": c[i],
                    "stop": plan["stop_loss_price"],
                    "target": plan["take_profit_price"],
                    "from": str(bars.index[i].date()),
                }
            elif 1 - cash_equity / peak >= risk.config.max_drawdown_halt:
                halted = halted or str(bars.index[i].date())
        curve.append(cash_equity)
    return {"equity": pd.Series(curve, index=bars.index), "trades": trades, "halted_on": halted}
