"""Turns a verdict into a position size with a stop and a target.

Risks at most 1% of equity at a stop two ATRs away, and caps any position at 25% of equity. A stop does not help
when the price opens beyond it, so the size is also limited by CVaR: the average loss on the worst one day in
forty may cost no more than 1% of equity.
"""

from dataclasses import dataclass

import numpy as np


@dataclass
class RiskConfig:
    max_risk_per_trade: float = 0.01  # fraction of equity risked per trade (1%)
    max_cvar_pct: float = 0.01  # one-day 97.5% CVaR of a position, as a fraction of equity
    max_position_pct: float = 0.25  # hard cap: no single position > 25% of equity
    max_portfolio_heat: float = 0.06  # max total risk-at-stop across open positions (6%)
    stop_loss_atr_mult: float = 2.0  # stop placed N * ATR from entry
    take_profit_atr_mult: float = 3.0  # target placed N * ATR from entry
    max_drawdown_halt: float = 0.20  # halt new entries if account drawdown exceeds this
    min_confidence_to_trade: float = 30.0  # conviction (0-100) below this sizes to zero


class RiskManager:
    def __init__(self, config: RiskConfig = None):
        self.config = config or RiskConfig()

    def size_position(
        self,
        equity: float,
        price: float,
        atr: float,
        direction: str,
        confidence: float,
        current_drawdown: float = 0.0,
        open_risk_pct: float = 0.0,
        *,
        cvar: float | None,
    ) -> dict:
        """Return a concrete position size + stop/target for a signal.

        equity: current account equity
        price: current asset price
        atr: current Average True Range (absolute price units, not %)
        direction: "BUY" / "SELL" / "HOLD"
        confidence: 0-100 confidence score from the aggregator/agents
        current_drawdown: current account drawdown as a positive fraction (0.05 = 5%)
        open_risk_pct: sum of risk-at-stop already committed to other open positions
        cvar: one-day 97.5% CVaR of this side as a fraction of the position. None if it could not be measured
        """
        cfg = self.config

        if direction == "HOLD" or confidence < cfg.min_confidence_to_trade:
            return self.no_trade(reason="No trade: signal is HOLD or confidence below threshold")

        if current_drawdown >= cfg.max_drawdown_halt:
            return self.no_trade(
                reason=f"Trading halted: account drawdown {current_drawdown * 100:.1f}% "
                f"exceeds max_drawdown_halt ({cfg.max_drawdown_halt * 100:.0f}%)"
            )

        if atr <= 0 or price <= 0:
            return self.no_trade(reason="No trade: invalid price/ATR data")

        if cvar is None:
            return self.no_trade(reason="No trade: too little price history to measure the risk")

        # Confidence scales the fraction of the base risk budget actually used
        # (linear scaling between min_confidence_to_trade and 100)
        confidence_scale = np.clip(
            (confidence - cfg.min_confidence_to_trade) / (100 - cfg.min_confidence_to_trade), 0.0, 1.0
        )

        risk_amount = equity * cfg.max_risk_per_trade * confidence_scale

        # Respect remaining portfolio heat budget
        remaining_heat = max(0.0, cfg.max_portfolio_heat - open_risk_pct)
        risk_amount = min(risk_amount, equity * remaining_heat)

        if risk_amount <= 0:
            return self.no_trade(reason="No trade: portfolio risk budget (max_portfolio_heat) exhausted")

        stop_distance = atr * cfg.stop_loss_atr_mult
        take_profit_distance = atr * cfg.take_profit_atr_mult

        # The smallest of these limits decides the size, and the plan says which one it was.
        limits = {
            "stop": risk_amount / stop_distance * price,
            "cap": equity * cfg.max_position_pct,
            "cvar": equity * cfg.max_cvar_pct / cvar if cvar > 0 else float("inf"),
        }
        limited_by = min(limits, key=limits.get)
        position_value = limits[limited_by]
        shares = position_value / price
        risk_amount = shares * stop_distance

        if direction == "BUY":
            stop_loss_price = price - stop_distance
            take_profit_price = price + take_profit_distance
        else:  # SELL / short
            stop_loss_price = price + stop_distance
            take_profit_price = price - take_profit_distance

        risk_reward_ratio = take_profit_distance / stop_distance if stop_distance > 0 else 0

        return {
            "direction": direction,
            "shares": round(float(shares), 4),
            "position_value": round(float(position_value), 2),
            "position_pct_of_equity": round(float(position_value / equity * 100), 2),
            "entry_price": round(float(price), 2),
            "stop_loss_price": round(float(stop_loss_price), 2),
            "take_profit_price": round(float(take_profit_price), 2),
            "risk_amount": round(float(risk_amount), 2),
            "risk_pct_of_equity": round(float(risk_amount / equity * 100), 3),
            "risk_reward_ratio": round(float(risk_reward_ratio), 2),
            "cvar_amount": round(float(position_value * cvar), 2),
            "limited_by": limited_by,
            "confidence_scale": round(float(confidence_scale), 3),
            "tradeable": bool(shares > 0),
            "reason": None,
        }

    def no_trade(self, reason: str) -> dict:
        return {
            "direction": "HOLD",
            "shares": 0.0,
            "position_value": 0.0,
            "position_pct_of_equity": 0.0,
            "entry_price": None,
            "stop_loss_price": None,
            "take_profit_price": None,
            "risk_amount": 0.0,
            "risk_pct_of_equity": 0.0,
            "risk_reward_ratio": None,
            "cvar_amount": 0.0,
            "limited_by": None,
            "confidence_scale": 0.0,
            "tradeable": False,
            "reason": reason,
        }
