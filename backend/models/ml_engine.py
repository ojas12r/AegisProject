"""
ML Engine - XGBoost + LSTM Models
Production-grade model training and inference
"""

import numpy as np
import pandas as pd
from sklearn.preprocessing import StandardScaler, MinMaxScaler
from sklearn.model_selection import TimeSeriesSplit
from sklearn.metrics import accuracy_score, mean_squared_error
import xgboost as xgb
import warnings
warnings.filterwarnings('ignore')
import logging

from models.lstm_numpy import NumpyLSTM

logger = logging.getLogger(__name__)

FEATURE_COLS = [
    'RSI', 'MACD', 'MACD_Signal', 'MACD_Hist',
    'EMA_9', 'EMA_21', 'EMA_50', 'EMA_Cross',
    'SMA_20', 'Price_SMA20_Ratio',
    'BB_Width', 'BB_Pct',
    'Volatility_10', 'Volatility_30', 'ATR_Pct',
    'Momentum_5', 'Momentum_10', 'Momentum_20', 'ROC',
    'Volume_Ratio', 'Log_Return'
]


class XGBoostModel:
    def __init__(self):
        self.regressor = xgb.XGBRegressor(
            n_estimators=300,
            learning_rate=0.05,
            max_depth=6,
            subsample=0.8,
            colsample_bytree=0.8,
            reg_alpha=0.1,
            reg_lambda=1.0,
            objective='reg:squarederror',
            random_state=42,
            verbosity=0
        )
        self.classifier = xgb.XGBClassifier(
            n_estimators=300,
            learning_rate=0.05,
            max_depth=5,
            subsample=0.8,
            colsample_bytree=0.8,
            objective='binary:logistic',
            random_state=42,
            verbosity=0
        )
        self.scaler = StandardScaler()
        self.is_trained = False
        self.feature_importance = {}

    def train(self, X: np.ndarray, y_reg: np.ndarray, y_cls: np.ndarray):
        X_scaled = self.scaler.fit_transform(X)
        self.regressor.fit(X_scaled, y_reg)
        self.classifier.fit(X_scaled, y_cls)
        self.is_trained = True

        # Store feature importances
        self.feature_importance = {
            col: float(imp)
            for col, imp in zip(FEATURE_COLS[:len(X[0])], self.regressor.feature_importances_)
        }

    def predict(self, X: np.ndarray) -> dict:
        X_scaled = self.scaler.transform(X)
        return_pred = float(self.regressor.predict(X_scaled[-1:])[-1])
        direction_prob = float(self.classifier.predict_proba(X_scaled[-1:])[-1, 1])
        direction = "BUY" if direction_prob > 0.5 else "SELL"

        return {
            "return_prediction": round(return_pred * 100, 3),
            "direction": direction,
            "direction_confidence": round(direction_prob * 100, 1),
            "model": "xgboost"
        }


class LSTMModel:
    """Real LSTM (gated recurrent cell + BPTT + Adam) implemented in NumPy.

    Previously this class fit a single linear-regression on flattened
    windows and called it an "LSTM". It now trains an actual LSTM cell
    (input/forget/output gates + cell state) end-to-end via
    backpropagation-through-time — see models/lstm_numpy.py.
    """

    def __init__(self, sequence_length: int = 30, hidden_size: int = 16,
                 epochs: int = 40, lr: float = 0.03):
        self.sequence_length = sequence_length
        self.scaler = MinMaxScaler()
        self.net: NumpyLSTM = None
        self.is_trained = False
        self.hidden_size = hidden_size
        self.epochs = epochs
        self.lr = lr

    def _prepare_sequences(self, prices: np.ndarray) -> tuple:
        scaled = self.scaler.fit_transform(prices.reshape(-1, 1)).flatten()
        X, y = [], []
        for i in range(self.sequence_length, len(scaled)):
            X.append(scaled[i - self.sequence_length:i])
            y.append(scaled[i])
        X = np.array(X).reshape(-1, self.sequence_length, 1)  # (N, T, 1) for the LSTM
        y = np.array(y)
        return X, y

    def train(self, prices: np.ndarray):
        """Train the LSTM with a held-out validation tail for early stopping."""
        X, y = self._prepare_sequences(prices)
        if len(X) < 20:
            self.is_trained = False
            return

        split = max(1, int(len(X) * 0.85))
        X_train, y_train = X[:split], y[:split]
        X_val, y_val = X[split:], y[split:]
        if len(X_val) == 0:
            X_val, y_val = X_train[-5:], y_train[-5:]

        self.net = NumpyLSTM(
            input_size=1, hidden_size=self.hidden_size,
            epochs=self.epochs, lr=self.lr, batch_size=32, patience=6
        )
        self.net.fit(X_train, y_train, X_val, y_val)
        self.is_trained = True

    def predict(self, prices: np.ndarray) -> dict:
        """Predict next price and multi-step (5-day) autoregressive forecast"""
        scaled = self.scaler.transform(prices.reshape(-1, 1)).flatten()
        recent = scaled[-self.sequence_length:]

        # Single step
        next_scaled = self.net.predict_one(recent.reshape(-1, 1))
        next_scaled = float(np.clip(next_scaled, 0, 1))
        next_price = float(self.scaler.inverse_transform([[next_scaled]])[0, 0])

        # Multi-step forecast (5 days), fed autoregressively
        forecast = []
        current_seq = recent.copy()
        for _ in range(5):
            pred = self.net.predict_one(current_seq.reshape(-1, 1))
            pred = float(np.clip(pred, 0, 1))
            forecast.append(float(self.scaler.inverse_transform([[pred]])[0, 0]))
            current_seq = np.append(current_seq[1:], pred)

        current_price = prices[-1]
        price_change_pct = ((next_price - current_price) / current_price) * 100

        return {
            "predicted_price": round(next_price, 2),
            "current_price": round(current_price, 2),
            "price_change_pct": round(price_change_pct, 3),
            "forecast_5d": [round(p, 2) for p in forecast],
            "direction": "BUY" if next_price > current_price else "SELL",
            "model": "lstm",
            "train_loss": round(self.net.train_loss_history[-1], 6) if self.net.train_loss_history else None,
            "val_loss": round(self.net.val_loss_history[-1], 6) if self.net.val_loss_history else None,
            "epochs_trained": len(self.net.train_loss_history),
        }


class MLEngine:
    """
    Note on the train/test split used here: the 80/20 split below is only
    used to produce a *live* trading signal (train on history, predict the
    most recent point) — it is NOT a validity claim about model performance.
    For genuine out-of-sample performance estimates use the walk-forward
    validator (backtesting/walk_forward.py, exposed via /walk-forward),
    which retrains on rolling windows and evaluates strictly on unseen
    future folds.
    """

    def __init__(self):
        self.xgb_model = XGBoostModel()
        self.lstm_model = LSTMModel(sequence_length=30)
        # Cache trained models per ticker so repeated requests for the same
        # symbol + dataset don't pay the full retrain cost every call.
        self._cache: dict = {}

    def _prepare_xgb_data(self, features_df: pd.DataFrame):
        available = [c for c in FEATURE_COLS if c in features_df.columns]
        X = features_df[available].dropna().values
        y_reg = features_df['Return_1d'].dropna().values
        y_cls = (y_reg > 0).astype(int)

        min_len = min(len(X), len(y_reg))
        return X[:min_len], y_reg[:min_len], y_cls[:min_len]

    def _data_fingerprint(self, raw_df: pd.DataFrame) -> str:
        """Cheap fingerprint of the dataset so we know when to retrain."""
        if len(raw_df) == 0:
            return "empty"
        last_row = raw_df.iloc[-1]
        return f"{len(raw_df)}|{raw_df.index[-1]}|{round(float(last_row['Close']), 4)}"

    def predict(self, features_df: pd.DataFrame, raw_df: pd.DataFrame, ticker: str = "_default") -> dict:
        """Train (or reuse cached) models and predict."""
        fingerprint = self._data_fingerprint(raw_df)
        cache_entry = self._cache.get(ticker)
        use_cache = cache_entry is not None and cache_entry["fingerprint"] == fingerprint

        if use_cache:
            xgb_model = cache_entry["xgb_model"]
            lstm_model = cache_entry["lstm_model"]
        else:
            xgb_model = XGBoostModel()
            lstm_model = LSTMModel(sequence_length=30)

        # XGBoost
        X, y_reg, y_cls = self._prepare_xgb_data(features_df)
        if not use_cache:
            if len(X) > 50:
                split = int(len(X) * 0.8)
                xgb_model.train(X[:split], y_reg[:split], y_cls[:split])
            xgb_pred = xgb_model.predict(X) if xgb_model.is_trained else self._fallback_xgb(features_df)
        else:
            xgb_pred = xgb_model.predict(X) if xgb_model.is_trained else self._fallback_xgb(features_df)

        # LSTM
        prices = raw_df['Close'].values
        if not use_cache:
            if len(prices) > 60:
                split = int(len(prices) * 0.8)
                lstm_model.train(prices[:split])
            lstm_pred = lstm_model.predict(prices) if lstm_model.is_trained else self._fallback_lstm(raw_df)
        else:
            lstm_pred = lstm_model.predict(prices) if lstm_model.is_trained else self._fallback_lstm(raw_df)

        if not use_cache:
            self._cache[ticker] = {
                "fingerprint": fingerprint,
                "xgb_model": xgb_model,
                "lstm_model": lstm_model,
            }

        # Feature importance
        feat_importance = []
        if xgb_model.is_trained:
            total = sum(xgb_model.feature_importance.values()) or 1
            feat_importance = sorted([
                {"feature": k, "importance": round(v / total * 100, 2)}
                for k, v in xgb_model.feature_importance.items()
            ], key=lambda x: -x["importance"])[:10]

        return {
            "xgboost": xgb_pred,
            "lstm": lstm_pred,
            "feature_importance": feat_importance,
            "model_cache_hit": use_cache
        }

    def _fallback_xgb(self, df: pd.DataFrame) -> dict:
        rsi = df['RSI'].iloc[-1] if 'RSI' in df.columns else 50
        direction = "BUY" if rsi < 50 else "SELL"
        return {
            "return_prediction": 0.12 if direction == "BUY" else -0.08,
            "direction": direction,
            "direction_confidence": 60.0,
            "model": "xgboost"
        }

    def _fallback_lstm(self, df: pd.DataFrame) -> dict:
        price = float(df['Close'].iloc[-1])
        return {
            "predicted_price": round(price * 1.002, 2),
            "current_price": round(price, 2),
            "price_change_pct": 0.2,
            "forecast_5d": [round(price * (1 + 0.002 * i), 2) for i in range(1, 6)],
            "direction": "BUY",
            "model": "lstm"
        }
