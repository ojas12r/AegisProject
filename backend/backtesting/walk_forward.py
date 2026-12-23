"""Walk-forward validation: retrain on a rolling window, trade the next unseen window, repeat."""

import numpy as np
import pandas as pd
from models.ml_engine import FEATURE_COLS, XGBoostModel

from backtesting.backtester import metrics, rule_signals, simulate


class WalkForwardValidator:
    def __init__(
        self,
        train_window=504,
        test_window=63,
        transaction_cost_bps=10.0,
        slippage_bps=5.0,
        embargo=1,
        model_factory=XGBoostModel,
    ):
        self.train_window, self.test_window, self.embargo = train_window, test_window, embargo
        self.cost_bps = transaction_cost_bps + slippage_bps
        self.model_factory = model_factory

    def run(self, features: pd.DataFrame, ticker: str = "") -> dict:
        n, need = len(features), self.train_window + self.test_window
        if n < need:
            return {
                "ticker": ticker,
                "folds": [],
                "aggregate": None,
                "equity_curve": [],
                "note": f"Needs {need} trading days, this period has {n}. Use a longer period.",
            }

        X, target = features[FEATURE_COLS], features["Return_1d"]
        model_signal, rule_signal = np.full(n, np.nan), rule_signals(features)
        folds = []
        for start in range(self.train_window, n - self.test_window + 1, self.test_window):
            # The last training label is the return *into* the first test day, so it is embargoed.
            train = slice(start - self.train_window, start - self.embargo)
            test = slice(start, start + self.test_window)
            model = self.model_factory()
            model.train(X.iloc[train], target.iloc[train])
            prob = model.probability(X.iloc[test])
            model_signal[test] = np.select([prob >= model.upper, prob <= model.lower], [1.0, -1.0], 0.0)

            known = target.iloc[test].notna().to_numpy()
            up = target.iloc[test].to_numpy()[known] > 0
            folds.append(
                {
                    "fold": len(folds) + 1,
                    "start": str(features.index[start].date()),
                    "end": str(features.index[start + self.test_window - 1].date()),
                    "accuracy": round(float(((prob[known] > 0.5) == up).mean() * 100), 1),
                    "base_rate": round(float(max(up.mean(), 1 - up.mean()) * 100), 1),
                }
            )

        first, last = self.train_window, self.train_window + len(folds) * self.test_window
        close = features["Close"].iloc[first:last]
        model_sim = simulate(close, model_signal[first:last], self.cost_bps)
        rule_sim = simulate(close, rule_signal[first:last], self.cost_bps)
        for i, fold in enumerate(folds):
            part = slice(i * self.test_window, (i + 1) * self.test_window)
            fold["model_return"] = round(float(((1 + model_sim["net"].iloc[part]).prod() - 1) * 100), 2)
            fold["benchmark_return"] = round(
                float(((1 + model_sim["market"].iloc[part]).prod() - 1) * 100), 2
            )

        def total(s):
            return (1 + s).cumprod()

        beat = sum(f["model_return"] > f["benchmark_return"] for f in folds)
        return {
            "ticker": ticker,
            "config": {
                "train_window": self.train_window,
                "test_window": self.test_window,
                "embargo": self.embargo,
                "cost_bps": self.cost_bps,
            },
            "folds": folds,
            "aggregate": {
                "num_folds": len(folds),
                "folds_beating_buy_hold": beat,
                "mean_accuracy": round(float(np.mean([f["accuracy"] for f in folds])), 1),
                "mean_base_rate": round(float(np.mean([f["base_rate"] for f in folds])), 1),
                "model": metrics(model_sim["net"], model_sim["market"]),
                "rule": metrics(rule_sim["net"], rule_sim["market"]),
            },
            "equity_curve": [
                {
                    "date": str(d.date()),
                    "model": round(float(a), 4),
                    "rule": round(float(b), 4),
                    "benchmark": round(float(c), 4),
                }
                for d, a, b, c in zip(
                    close.index,
                    total(model_sim["net"]),
                    total(rule_sim["net"]),
                    total(model_sim["market"]),
                    strict=False,
                )
            ],
        }
