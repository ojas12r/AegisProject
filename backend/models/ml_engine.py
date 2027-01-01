"""Two learners with one contract: predict the next day's direction, or say "no opinion"."""

import logging

import numpy as np
import pandas as pd
import xgboost as xgb

from models.lstm_numpy import NumpyLSTM

logger = logging.getLogger(__name__)

# Scale-free features only. Raw price levels (EMA_9, SMA_20, MACD in rupees) were removed: a tree
# cannot extrapolate to a price it never saw, so on a trending stock they were pure noise.
FEATURE_COLS = [
    "RSI",
    "MACD_Pct",
    "MACD_Hist_Pct",
    "EMA_Cross",
    "Price_SMA20_Ratio",
    "Price_SMA200_Ratio",
    "BB_Width",
    "BB_Pct",
    "Volatility_10",
    "Volatility_30",
    "ATR_Pct",
    "Momentum_5",
    "Momentum_10",
    "Momentum_20",
    "Volume_Ratio",
    "Log_Return",
]
LABELS = {
    "RSI": "RSI",
    "MACD_Pct": "MACD",
    "MACD_Hist_Pct": "MACD momentum",
    "EMA_Cross": "Short-term trend",
    "Price_SMA20_Ratio": "Distance from 20-day average",
    "Price_SMA200_Ratio": "Distance from 200-day average",
    "BB_Width": "Bollinger width",
    "BB_Pct": "Bollinger position",
    "Volatility_10": "10-day volatility",
    "Volatility_30": "30-day volatility",
    "ATR_Pct": "Daily range",
    "Momentum_5": "5-day momentum",
    "Momentum_10": "10-day momentum",
    "Momentum_20": "20-day momentum",
    "Volume_Ratio": "Volume vs average",
    "Log_Return": "Last day's return",
}


def abstain(model: str, reason: str) -> dict:
    """A model without enough data has no opinion. It never makes one up."""
    return {"model": model, "available": False, "direction": "HOLD", "stance": 0.0, "reason": reason}


class XGBoostModel:
    upper, lower = 0.55, 0.45  # inside this band the edge is smaller than trading costs

    def __init__(self):
        # Shallow and heavily regularised: daily returns are mostly noise and deep trees memorise it.
        self.model = xgb.XGBClassifier(
            n_estimators=120,
            learning_rate=0.03,
            max_depth=3,
            min_child_weight=20,
            subsample=0.7,
            colsample_bytree=0.7,
            reg_lambda=5.0,
            random_state=42,
            n_jobs=2,
            verbosity=0,
        )
        self.trained = False

    def train(self, X: pd.DataFrame, next_return: pd.Series):
        keep = next_return.notna().to_numpy()
        y = (next_return[keep] > 0).astype(int)
        if keep.sum() < 150 or y.nunique() < 2:
            return self
        self.model.fit(X[keep], y)
        self.trained = True
        return self

    def probability(self, X: pd.DataFrame) -> np.ndarray:
        if not self.trained:
            return np.full(len(X), 0.5)
        return self.model.predict_proba(X)[:, 1]

    def predict(self, X: pd.DataFrame) -> dict:
        if not self.trained:
            return abstain("xgboost", "Fewer than 150 labelled days")
        row = X.iloc[[-1]]
        p = float(self.probability(row)[0])
        # Exact SHAP values from XGBoost itself: how far each input moved this one prediction, in log-odds.
        contrib = self.model.get_booster().predict(xgb.DMatrix(row), pred_contribs=True)[0][:-1]
        drivers = sorted(
            (
                {"feature": LABELS[c], "value": round(float(row[c].iloc[0]), 4), "push": round(float(v), 4)}
                for c, v in zip(FEATURE_COLS, contrib, strict=False)
            ),
            key=lambda d: -abs(d["push"]),
        )
        return {**self.opinion(p), "drivers": drivers[:8]}

    def opinion(self, p: float) -> dict:
        """Turns the odds of a rise into a vote. The live verdict and the walk-forward both use this."""
        return {
            "model": "xgboost",
            "available": True,
            "direction": "BUY" if p >= self.upper else "SELL" if p <= self.lower else "HOLD",
            "probability_up": round(p * 100, 1),
            "stance": round(float(np.clip((p - 0.5) / 0.15, -1, 1)), 3),
        }


class LSTMModel:
    """The NumPy LSTM, now trained on standardised returns.

    It used to be trained on min-max scaled *prices* with the output clipped to the training range.
    On any rising stock today's price sits above that range, so the forecast was always below the
    current price and the model could only say SELL. Returns are stationary, so that cannot happen.
    """

    def __init__(self, window: int = 20, hidden_size: int = 12, epochs: int = 25, lr: float = 0.01):
        self.window, self.hidden_size, self.epochs, self.lr = window, hidden_size, epochs, lr
        self.net = None

    def train(self, close: np.ndarray):
        r = np.diff(np.log(close))
        if len(r) < self.window + 100:
            return self
        cut = int(len(r) * 0.85)
        self.mean, self.std = (
            float(r[:cut].mean()),
            float(r[:cut].std()) or 1e-9,
        )  # fitted on the training part only
        z = np.clip((r - self.mean) / self.std, -4, 4)
        X = np.lib.stride_tricks.sliding_window_view(z[:-1], self.window)[..., None]
        y = z[self.window :]
        split = cut - self.window
        self.net = NumpyLSTM(
            input_size=1,
            hidden_size=self.hidden_size,
            epochs=self.epochs,
            lr=self.lr,
            batch_size=64,
            patience=4,
        )
        self.net.fit(X[:split], y[:split], X[split:], y[split:])
        return self

    def predict(self, close: np.ndarray) -> dict:
        if self.net is None:
            return abstain("lstm", "Fewer than 120 days of prices")
        z = list(np.clip((np.diff(np.log(close[-self.window - 1 :])) - self.mean) / self.std, -4, 4))
        path, price = [], float(close[-1])
        for _ in range(5):
            step = float(np.clip(self.net.predict_one(np.array(z[-self.window :]).reshape(-1, 1)), -3, 3))
            z.append(step)
            price *= float(np.exp(step * self.std + self.mean))
            path.append(round(price, 2))
        change = path[-1] / float(close[-1]) - 1
        # Compare the 5-day forecast with a normal 5-day move: tiny forecasts are not signals.
        strength = change / (self.std * np.sqrt(5))
        direction = "BUY" if strength > 0.15 else "SELL" if strength < -0.15 else "HOLD"
        return {
            "model": "lstm",
            "available": True,
            "direction": direction,
            "stance": round(float(np.clip(strength / 0.5, -1, 1)), 3),
            "current_price": round(float(close[-1]), 2),
            "forecast_5d": path,
            "change_5d_pct": round(change * 100, 2),
        }


class MLEngine:
    def __init__(self, cache_size: int = 32):
        self.cache, self.cache_size = {}, cache_size

    def predict(self, features: pd.DataFrame, ticker: str = "") -> dict:
        """Train on everything known so far and predict the next session. Validity is judged by walk-forward, not here."""
        key = (ticker, len(features), str(features.index[-1]), round(float(features["Close"].iloc[-1]), 4))
        if key not in self.cache:
            X, close = features[FEATURE_COLS], features["Close"].to_numpy()
            result = {
                "xgboost": XGBoostModel().train(X, features["Return_1d"]).predict(X),
                "lstm": LSTMModel().train(close).predict(close),
            }
            if len(self.cache) >= self.cache_size:
                self.cache.pop(next(iter(self.cache)))
            self.cache[key] = result
        return self.cache[key]
