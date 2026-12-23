"""Runs the three agents, then weighs their votes together with the two models."""

import asyncio

import numpy as np
import pandas as pd

from .sentiment import SentimentAgent
from .technical import TechnicalAgent
from .volatility import VolatilityAgent


class Panel:
    WEIGHTS = {"technical": 0.30, "xgboost": 0.25, "lstm": 0.15, "sentiment": 0.15, "volatility": 0.15}
    ACT = 0.25  # net weighted stance needed before the panel recommends anything

    def __init__(self):
        self.technical = TechnicalAgent()
        self.sentiment = SentimentAgent()
        self.volatility = VolatilityAgent()

    async def run(
        self,
        features_df: pd.DataFrame,
        news_headlines: list | None = None,
    ) -> dict:
        t_result, s_result, v_result = await asyncio.gather(
            asyncio.to_thread(self.technical.analyze, features_df),
            asyncio.to_thread(self.sentiment.analyze, features_df, news_headlines),
            asyncio.to_thread(self.volatility.analyze, features_df),
        )

        return {"technical": t_result, "sentiment": s_result, "volatility": v_result}

    def decide(self, predictions: dict, analysis: dict) -> dict:
        """Weigh every voice that has an opinion. Voices without data abstain and their weight is
        shared among the rest."""
        full = {"BUY": 1.0, "HOLD": 0.0, "SELL": -1.0}
        voices = []
        for name, weight in self.WEIGHTS.items():
            source = predictions.get(name) if name in ("xgboost", "lstm") else analysis.get(name)
            source = source or {}
            silent = source.get("available") is False or (
                name == "sentiment" and not source.get("news_data_available", True)
            )
            stance = 0.0 if silent else float(source.get("stance", full.get(source.get("decision"), 0.0)))
            voices.append(
                {
                    "name": name,
                    "weight": weight,
                    "stance": round(stance, 3),
                    "abstained": silent,
                    "says": "ABSTAIN"
                    if silent
                    else source.get("direction") or source.get("decision", "HOLD"),
                }
            )

        present = sum(v["weight"] for v in voices if not v["abstained"]) or 1.0
        for v in voices:
            v["effective_weight"] = 0.0 if v["abstained"] else round(v["weight"] / present, 4)
            v["pull"] = round(v["effective_weight"] * v["stance"], 4)
        balance = sum(v["pull"] for v in voices)
        verdict = "BUY" if balance >= self.ACT else "SELL" if balance <= -self.ACT else "HOLD"

        regime = analysis.get("volatility", {}).get("regime", "NORMAL")
        vetoed = regime == "EXTREME_VOLATILITY" and verdict != "HOLD"
        if vetoed:
            verdict = "HOLD"

        sign = {"BUY": 1, "SELL": -1}.get(verdict)
        agree = sum(
            v["effective_weight"]
            for v in voices
            if not v["abstained"] and ((np.sign(v["stance"]) == sign) if sign else abs(v["stance"]) < 0.34)
        )
        dissent = [v["name"] for v in voices if not v["abstained"] and v["stance"] * (sign or 0) < 0]
        return {
            "decision": verdict,
            "score": round(float(np.clip(5.5 + 4.5 * balance, 1, 10)), 1),  # 1 = strong sell, 10 = strong buy
            "balance": round(float(balance), 4),
            "agreement": round(float(agree) * 100, 1),  # weight on the verdict's side, not a win probability
            "conviction": round(float(min(1.0, abs(balance) / 0.8)) * 100, 1),
            "voices": voices,
            "dissent": dissent,
            "vetoed_by_volatility": vetoed,
            "regime": regime,
        }
