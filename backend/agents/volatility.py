"""Names the volatility regime and can veto a trade when it is extreme."""

import pandas as pd


class VolatilityAgent:
    """Analyzes market regime and volatility conditions"""

    def analyze(self, features_df: pd.DataFrame) -> dict:
        latest = features_df.iloc[-1]
        reasoning = []

        vol_10 = latest.get("Volatility_10", 0.2)
        vol_30 = latest.get("Volatility_30", 0.2)
        bb_width = latest.get("BB_Width", 0.05)
        atr_pct = latest.get("ATR_Pct", 0.02)
        momentum_5 = latest.get("Momentum_5", 0)

        # Regime classification
        vol_percentile = min(99, max(1, (vol_10 / 0.5) * 100))

        if vol_10 < 0.15:
            regime = "LOW_VOLATILITY"
            regime_label = "Low Volatility"
            reasoning.append(f"10-day annualized volatility at {vol_10 * 100:.1f}%, which is calm.")
        elif vol_10 < 0.30:
            regime = "NORMAL"
            regime_label = "Normal Volatility"
            reasoning.append(f"Volatility at {vol_10 * 100:.1f}% annualized, which is normal.")
        elif vol_10 < 0.50:
            regime = "HIGH_VOLATILITY"
            regime_label = "Elevated Volatility"
            reasoning.append(
                f"10-day vol at {vol_10 * 100:.1f}%, which is high. Smaller positions make sense."
            )
        else:
            regime = "EXTREME_VOLATILITY"
            regime_label = "Extreme Volatility"
            reasoning.append(
                f"Volatility at {vol_10 * 100:.1f}% annualized, which is extreme. No new trades."
            )

        # Vol expansion/contraction
        if vol_10 > vol_30 * 1.3:
            reasoning.append(
                f"Short-term vol ({vol_10 * 100:.1f}%) is well above 30d average ({vol_30 * 100:.1f}%) and rising."
            )
            vol_trend = "EXPANDING"
        elif vol_10 < vol_30 * 0.7:
            reasoning.append(
                f"Short-term vol ({vol_10 * 100:.1f}%) is well below 30d average ({vol_30 * 100:.1f}%) and falling."
            )
            vol_trend = "CONTRACTING"
        else:
            reasoning.append(f"Volatility stable: 10d {vol_10 * 100:.1f}% vs 30d {vol_30 * 100:.1f}%.")
            vol_trend = "STABLE"

        # ATR context
        reasoning.append(f"The average daily range (ATR) is {atr_pct * 100:.2f}% of the price.")

        # Bollinger squeeze
        if bb_width < 0.03:
            reasoning.append(
                "Bollinger Bands are very narrow. Bands this narrow are often followed by a larger move, in either direction."
            )
        elif bb_width > 0.1:
            reasoning.append("Bollinger Bands expanded widely. Price swings are large.")

        # Risk recommendation
        if regime in ["HIGH_VOLATILITY", "EXTREME_VOLATILITY"]:
            risk_rec = "REDUCE_EXPOSURE"
            decision = "HOLD"
        elif regime == "LOW_VOLATILITY" and vol_trend == "CONTRACTING":
            risk_rec = "PREPARE_FOR_BREAKOUT"
            decision = "BUY" if momentum_5 > 0 else "SELL"
        else:
            risk_rec = "STANDARD"
            decision = "BUY" if momentum_5 > 0 else ("SELL" if momentum_5 < -0.02 else "HOLD")

        return {
            "agent": "Volatility",
            "decision": decision,
            "regime": regime,
            "regime_label": regime_label,
            "vol_trend": vol_trend,
            "risk_recommendation": risk_rec,
            "confidence": round(min(88, 40 + abs(vol_10 - 0.25) * 200), 1),
            "metrics": {
                "volatility_10d": round(vol_10 * 100, 2),
                "volatility_30d": round(vol_30 * 100, 2),
                "bb_width": round(bb_width * 100, 2),
                "atr_pct": round(atr_pct * 100, 3),
                "vol_percentile": round(vol_percentile, 1),
            },
            "reasoning": reasoning,
        }
