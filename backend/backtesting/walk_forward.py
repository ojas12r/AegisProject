"""
Walk-Forward Validation

The rest of the system (MLEngine.predict) trains once on an 80/20 split
purely to produce a live signal — that split is arbitrary and doesn't tell
you how the strategy would have actually performed out-of-sample over
time. This module implements proper walk-forward validation: the model is
retrained from scratch on a rolling training window and evaluated strictly
on the following, never-before-seen test window, repeated across the
whole history. This is the standard way to sanity-check a trading system
before trusting its backtest numbers.
"""

import numpy as np
import pandas as pd
import logging
from sklearn.metrics import accuracy_score

from models.ml_engine import XGBoostModel, FEATURE_COLS
from backtesting.backtester import Backtester

logger = logging.getLogger(__name__)


class WalkForwardValidator:
    def __init__(
        self,
        train_window: int = 252,
        test_window: int = 63,
        step: int = 63,
        transaction_cost_bps: float = 10.0,
        slippage_bps: float = 5.0,
    ):
        """
        train_window: number of rows used to train each fold (default ~1 trading year)
        test_window: number of rows used to evaluate each fold, strictly after training data (default ~1 quarter)
        step: how far to slide the window forward between folds (default = test_window, i.e. non-overlapping test periods)
        """
        self.train_window = train_window
        self.test_window = test_window
        self.step = step
        self.transaction_cost_bps = transaction_cost_bps
        self.slippage_bps = slippage_bps
        self.backtester = Backtester()

    def run(self, features_df: pd.DataFrame, raw_df: pd.DataFrame, ticker: str = "") -> dict:
        n = len(features_df)
        folds = []
        start = 0

        if n < self.train_window + self.test_window:
            return {
                "ticker": ticker,
                "folds": [],
                "aggregate": None,
                "note": (
                    f"Not enough data for walk-forward validation: have {n} rows, "
                    f"need at least {self.train_window + self.test_window} "
                    f"(train_window={self.train_window} + test_window={self.test_window}). "
                    f"Try a longer period."
                ),
            }

        fold_idx = 0
        while start + self.train_window + self.test_window <= n:
            train_feat = features_df.iloc[start: start + self.train_window]
            test_feat = features_df.iloc[start + self.train_window: start + self.train_window + self.test_window]

            train_raw = raw_df.loc[raw_df.index.isin(train_feat.index)]
            test_raw = raw_df.loc[raw_df.index.isin(test_feat.index)]

            fold_result = self._run_fold(fold_idx, train_feat, test_feat, train_raw, test_raw)
            folds.append(fold_result)

            fold_idx += 1
            start += self.step

        aggregate = self._aggregate(folds)

        return {
            "ticker": ticker,
            "config": {
                "train_window": self.train_window,
                "test_window": self.test_window,
                "step": self.step,
                "transaction_cost_bps": self.transaction_cost_bps,
                "slippage_bps": self.slippage_bps,
            },
            "folds": folds,
            "aggregate": aggregate,
        }

    def _run_fold(self, fold_idx: int, train_feat: pd.DataFrame, test_feat: pd.DataFrame,
                   train_raw: pd.DataFrame, test_raw: pd.DataFrame) -> dict:
        # --- Train XGBoost fresh on this fold's training window only ---
        X_train, y_reg_train, y_cls_train = self._prepare_xgb_data(train_feat)
        model = XGBoostModel()
        directional_accuracy = None

        if len(X_train) > 30:
            model.train(X_train, y_reg_train, y_cls_train)

            X_test, y_reg_test, y_cls_test = self._prepare_xgb_data(test_feat)
            if model.is_trained and len(X_test) > 0:
                X_test_scaled = model.scaler.transform(X_test)
                preds = model.classifier.predict(X_test_scaled)
                directional_accuracy = round(float(accuracy_score(y_cls_test, preds)) * 100, 2)

        # --- Out-of-sample backtest of the technical-rule strategy on the test window ---
        bt_result = self.backtester.run(
            test_feat, test_raw,
            initial_capital=100_000.0,
            transaction_cost_bps=self.transaction_cost_bps,
            slippage_bps=self.slippage_bps,
        )

        date_start = str(test_feat.index[0].date()) if hasattr(test_feat.index[0], "date") else str(test_feat.index[0])
        date_end = str(test_feat.index[-1].date()) if hasattr(test_feat.index[-1], "date") else str(test_feat.index[-1])

        return {
            "fold": fold_idx,
            "train_rows": len(train_feat),
            "test_rows": len(test_feat),
            "test_period": {"start": date_start, "end": date_end},
            "xgboost_directional_accuracy": directional_accuracy,
            "backtest_metrics": bt_result["metrics"],
            "total_trades": bt_result["total_trades"],
        }

    def _prepare_xgb_data(self, features_df: pd.DataFrame):
        available = [c for c in FEATURE_COLS if c in features_df.columns]
        X = features_df[available].dropna().values
        y_reg = features_df['Return_1d'].dropna().values
        y_cls = (y_reg > 0).astype(int)
        min_len = min(len(X), len(y_reg))
        return X[:min_len], y_reg[:min_len], y_cls[:min_len]

    def _aggregate(self, folds: list) -> dict:
        if not folds:
            return None

        returns = [f["backtest_metrics"]["total_return"] for f in folds]
        sharpes = [f["backtest_metrics"]["sharpe_ratio"] for f in folds]
        win_rates = [f["backtest_metrics"]["win_rate"] for f in folds]
        max_dds = [f["backtest_metrics"]["max_drawdown"] for f in folds]
        accuracies = [f["xgboost_directional_accuracy"] for f in folds if f["xgboost_directional_accuracy"] is not None]

        positive_folds = sum(1 for r in returns if r > 0)

        # Stitched out-of-sample equity: compound each fold's net return sequentially,
        # which is what actually walking this strategy forward through time would have returned.
        stitched_equity = 100_000.0
        for r in returns:
            stitched_equity *= (1 + r / 100)
        stitched_total_return = (stitched_equity / 100_000.0 - 1) * 100

        return {
            "num_folds": len(folds),
            "positive_folds": positive_folds,
            "consistency_pct": round(positive_folds / len(folds) * 100, 1),
            "mean_return_per_fold": round(float(np.mean(returns)), 2),
            "std_return_per_fold": round(float(np.std(returns)), 2),
            "mean_sharpe": round(float(np.mean(sharpes)), 3),
            "mean_win_rate": round(float(np.mean(win_rates)), 1),
            "worst_fold_drawdown": round(float(np.min(max_dds)), 2),
            "mean_directional_accuracy": round(float(np.mean(accuracies)), 2) if accuracies else None,
            "stitched_oos_total_return_pct": round(float(stitched_total_return), 2),
            "stitched_oos_final_capital": round(float(stitched_equity), 2),
        }
