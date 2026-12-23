"""Votes from RSI, MACD, moving averages and Bollinger Bands."""

import numpy as np
import pandas as pd


class TechnicalAgent:
    """Analyzes technical indicators and generates BUY/SELL signal with reasoning"""

    def analyze(self, features_df: pd.DataFrame) -> dict:
        latest = features_df.iloc[-1]
        signals = []
        reasoning_steps = []

        # RSI Analysis
        rsi = latest.get("RSI", 50)
        if rsi < 30:
            signals.append(2)  # Strong buy
            reasoning_steps.append(f"RSI at {rsi:.1f} is below 30, which is oversold.")
        elif rsi < 45:
            signals.append(1)
            reasoning_steps.append(f"RSI at {rsi:.1f} is close to oversold.")
        elif rsi > 70:
            signals.append(-2)
            reasoning_steps.append(f"RSI at {rsi:.1f} is above 70, which is overbought.")
        elif rsi > 55:
            signals.append(-1)
            reasoning_steps.append(f"RSI at {rsi:.1f} is high, close to overbought.")
        else:
            signals.append(0)
            reasoning_steps.append(f"RSI at {rsi:.1f} is neutral.")

        # MACD Analysis
        macd = latest.get("MACD", 0)
        macd_signal = latest.get("MACD_Signal", 0)
        macd_hist = latest.get("MACD_Hist", 0)
        if macd > macd_signal and macd_hist > 0:
            signals.append(2)
            reasoning_steps.append(
                f"MACD ({macd:.4f}) > Signal ({macd_signal:.4f}), and the gap is widening. Momentum is up."
            )
        elif macd > macd_signal:
            signals.append(1)
            reasoning_steps.append("MACD above signal line, but the gap is narrowing.")
        elif macd < macd_signal and macd_hist < 0:
            signals.append(-2)
            reasoning_steps.append(f"MACD ({macd:.4f}) < Signal ({macd_signal:.4f}). Momentum is down.")
        else:
            signals.append(-1)
            reasoning_steps.append("MACD is slightly below its signal line.")

        # EMA Cross
        ema_cross = latest.get("EMA_Cross", 0)
        if ema_cross > 0.01:
            signals.append(1)
            reasoning_steps.append(f"Short EMA above Long EMA by {ema_cross * 100:.2f}%. The trend is up.")
        elif ema_cross < -0.01:
            signals.append(-1)
            reasoning_steps.append("Short EMA below Long EMA. The trend is down.")
        else:
            signals.append(0)
            reasoning_steps.append("The two averages are level. No clear trend.")

        # Bollinger Band position
        bb_pct = latest.get("BB_Pct", 0.5)
        if bb_pct < 0.15:
            signals.append(2)
            reasoning_steps.append(
                f"Price at {bb_pct * 100:.1f}% of Bollinger Band range, near the lower band."
            )
        elif bb_pct > 0.85:
            signals.append(-2)
            reasoning_steps.append(f"Price at {bb_pct * 100:.1f}% of Bollinger Band, near the upper band.")
        else:
            signals.append(0)
            reasoning_steps.append(f"Price at {bb_pct * 100:.1f}% within the Bollinger Bands.")

        # Compute final signal
        avg_signal = np.mean(signals)
        if avg_signal >= 1.2:
            decision = "BUY"
            strength = "Strong"
        elif avg_signal >= 0.3:
            decision = "BUY"
            strength = "Moderate"
        elif avg_signal <= -1.2:
            decision = "SELL"
            strength = "Strong"
        elif avg_signal <= -0.3:
            decision = "SELL"
            strength = "Moderate"
        else:
            decision = "HOLD"
            strength = "Neutral"

        confidence = min(95, max(30, abs(avg_signal) * 30 + 40))

        return {
            "agent": "Technical",
            "decision": decision,
            "strength": strength,
            "confidence": round(confidence, 1),
            "signal_score": round(avg_signal, 3),
            "reasoning": reasoning_steps,
            "indicators": {
                "RSI": round(rsi, 2),
                "MACD": round(macd, 4),
                "MACD_Signal": round(macd_signal, 4),
                "BB_Pct": round(bb_pct, 3),
                "EMA_Cross": round(ema_cross, 4),
            },
        }
