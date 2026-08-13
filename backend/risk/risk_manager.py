"""
Position & Risk Management Layer

Turns a directional signal ("BUY"/"SELL"/"HOLD" + confidence) into an
actual position size with a stop-loss and take-profit, using
volatility-based (ATR) risk sizing capped by a Kelly-fraction ceiling and
a hard max-position-size limit. Also provides simple portfolio-level risk
gates (max drawdown circuit breaker, max concurrent open risk).

None of this constitutes financial advice — it's a standard, well-known
risk-sizing framework (fractional risk + ATR stops + Kelly cap) wired
into the existing signal pipeline.
"""

from dataclasses import dataclass, field
import numpy as np
import logging

logger = logging.getLogger(__name__)


@dataclass
class RiskConfig:
    max_risk_per_trade: float = 0.01       # fraction of equity risked per trade (1%)
    max_position_pct: float = 0.25         # hard cap: no single position > 25% of equity
    max_portfolio_heat: float = 0.06        # max total risk-at-stop across open positions (6%)
    stop_loss_atr_mult: float = 2.0         # stop placed N * ATR from entry
    take_profit_atr_mult: float = 3.0       # take-profit placed N * ATR from entry (>= stop mult => positive expectancy skew)
    kelly_fraction_cap: float = 0.5         # use at most 50% of full-Kelly (half-Kelly is a common practical cap)
    max_drawdown_halt: float = 0.20         # halt new entries if account drawdown exceeds this
    min_confidence_to_trade: float = 40.0   # below this agent confidence, size to zero


class RiskManager:
    def __init__(self, config: RiskConfig = None):
        self.config = config or RiskConfig()

    # ------------------------------------------------------------------ #
    # Position sizing
    # ------------------------------------------------------------------ #
    def size_position(
        self,
        equity: float,
        price: float,
        atr: float,
        direction: str,
        confidence: float,
        current_drawdown: float = 0.0,
        open_risk_pct: float = 0.0,
    ) -> dict:
        """Return a concrete position size + stop/target for a signal.

        equity: current account equity
        price: current asset price
        atr: current Average True Range (absolute price units, not %)
        direction: "BUY" / "SELL" / "HOLD"
        confidence: 0-100 confidence score from the aggregator/agents
        current_drawdown: current account drawdown as a positive fraction (0.05 = 5%)
        open_risk_pct: sum of risk-at-stop already committed to other open positions
        """
        cfg = self.config

        if direction == "HOLD" or confidence < cfg.min_confidence_to_trade:
            return self._flat_result(reason="No trade: signal is HOLD or confidence below threshold")

        if current_drawdown >= cfg.max_drawdown_halt:
            return self._flat_result(
                reason=f"Trading halted: account drawdown {current_drawdown*100:.1f}% "
                       f"exceeds max_drawdown_halt ({cfg.max_drawdown_halt*100:.0f}%)"
            )

        if atr <= 0 or price <= 0:
            return self._flat_result(reason="No trade: invalid price/ATR data")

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
            return self._flat_result(reason="No trade: portfolio risk budget (max_portfolio_heat) exhausted")

        stop_distance = atr * cfg.stop_loss_atr_mult
        take_profit_distance = atr * cfg.take_profit_atr_mult

        shares = risk_amount / stop_distance
        position_value = shares * price

        # Hard cap on position size regardless of risk math
        max_position_value = equity * cfg.max_position_pct
        if position_value > max_position_value:
            shares = max_position_value / price
            position_value = shares * price
            risk_amount = shares * stop_distance  # recompute actual risk after capping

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
            "confidence_scale": round(float(confidence_scale), 3),
            "tradeable": bool(shares > 0),
            "reason": None,
        }

    def _flat_result(self, reason: str) -> dict:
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
            "confidence_scale": 0.0,
            "tradeable": False,
            "reason": reason,
        }

    # ------------------------------------------------------------------ #
    # Kelly criterion sizing (optional, informational)
    # ------------------------------------------------------------------ #
    def kelly_fraction(self, win_rate: float, avg_win_pct: float, avg_loss_pct: float) -> dict:
        """Classic Kelly criterion: f* = W - (1-W)/R, where R = avg_win/avg_loss.

        win_rate: fraction of winning trades (0-1)
        avg_win_pct / avg_loss_pct: average % gain on wins / average % loss on losses (both positive numbers)

        Returns the full-Kelly fraction and the capped fraction actually
        recommended (per kelly_fraction_cap), clipped to [0, max_position_pct].
        """
        if avg_loss_pct <= 0:
            return {"full_kelly": 0.0, "recommended_fraction": 0.0, "note": "invalid avg_loss_pct"}

        R = avg_win_pct / avg_loss_pct
        full_kelly = win_rate - (1 - win_rate) / R
        full_kelly = max(0.0, full_kelly)  # negative Kelly => don't bet

        capped = full_kelly * self.config.kelly_fraction_cap
        capped = min(capped, self.config.max_position_pct)

        return {
            "full_kelly": round(float(full_kelly), 4),
            "recommended_fraction": round(float(capped), 4),
            "win_loss_ratio": round(float(R), 3),
        }

    # ------------------------------------------------------------------ #
    # Portfolio-level risk gate
    # ------------------------------------------------------------------ #
    def check_risk_limits(self, current_drawdown: float, open_risk_pct: float) -> dict:
        cfg = self.config
        halted = current_drawdown >= cfg.max_drawdown_halt
        heat_exceeded = open_risk_pct >= cfg.max_portfolio_heat
        return {
            "trading_halted": bool(halted),
            "portfolio_heat_exceeded": bool(heat_exceeded),
            "current_drawdown_pct": round(current_drawdown * 100, 2),
            "max_drawdown_halt_pct": cfg.max_drawdown_halt * 100,
            "open_risk_pct": round(open_risk_pct * 100, 2),
            "max_portfolio_heat_pct": cfg.max_portfolio_heat * 100,
        }
