import numpy as np
import pandas as pd
import pytest
from agents.panel import Panel
from backtesting.backtester import Backtester, metrics, simulate, trades_from
from backtesting.walk_forward import WalkForwardValidator
from data.data_fetcher import BadRequest, TTLCache, clean_ticker, sample_prices
from features.feature_engineer import FeatureEngineer
from models.ml_engine import FEATURE_COLS, LSTMModel, XGBoostModel
from risk.risk_manager import RiskManager


@pytest.fixture(scope="module")
def features():
    return FeatureEngineer().compute_all(sample_prices().iloc[-1600:])


def days(values):
    return pd.Series(values, index=pd.bdate_range("2024-01-01", periods=len(values)), dtype=float)


# Regressions: each of these failed on version 1 -------------------------------------------------
def test_newest_day_is_kept(features):
    assert features.index[-1] == sample_prices().index[-1]
    assert np.isnan(features["Return_1d"].iloc[-1])


def test_backtest_benchmark_covers_the_same_dates_as_the_signals(features):
    result = Backtester().run(features)
    expected = (features["Close"].iloc[-1] / features["Close"].iloc[0] - 1) * 100
    assert result["metrics"]["buy_hold_return"] == pytest.approx(expected, abs=0.02)
    assert result["equity_curve"][0]["date"] == str(features.index[0].date())


def test_lstm_is_not_locked_to_sell_on_rising_prices():
    calls = []
    for seed in range(5):
        rng = np.random.default_rng(seed)
        close = 100 * np.exp(np.cumsum(rng.normal(0.003, 0.006, 400)))
        calls.append(LSTMModel(epochs=6).train(close).predict(close)["direction"])
    assert calls.count("SELL") == 0


def test_model_without_data_abstains_instead_of_inventing(features):
    short = features.iloc[-60:]
    out = XGBoostModel().train(short[FEATURE_COLS], short["Return_1d"]).predict(short[FEATURE_COLS])
    assert out["available"] is False and out["stance"] == 0


# Leakage ----------------------------------------------------------------------------------------
def test_features_never_use_the_future():
    prices = sample_prices().iloc[-700:]
    full, cut = FeatureEngineer().compute_all(prices), FeatureEngineer().compute_all(prices.iloc[:-100])
    pd.testing.assert_frame_equal(full.loc[cut.index, FEATURE_COLS], cut[FEATURE_COLS])


def test_signal_earns_the_next_day_not_its_own():
    close = days([100, 110, 110])
    assert simulate(close, [1, 1, 1], 0)["net"].tolist() == pytest.approx([0, 0.1, 0])
    assert simulate(close, [0, 1, 1], 0)["net"].sum() == 0


def test_walk_forward_trains_only_on_the_past(features):
    seen = []

    class Spy(XGBoostModel):
        def train(self, X, y):
            seen.append(X.index[-1])
            return self

        def probability(self, X):
            assert seen[-1] < X.index[0] - pd.Timedelta(days=0)
            assert (
                len(features.loc[seen[-1] : X.index[0]]) == 3
            )  # last train day, one embargoed day, first test day
            return np.full(len(X), 0.9)

    out = WalkForwardValidator(300, 60, 0, 0, model_factory=Spy).run(features)
    assert len(out["folds"]) == (len(features) - 300) // 60
    # Always long must equal buy and hold, minus the first day before the position is on.
    assert out["aggregate"]["model"]["total_return"] == pytest.approx(
        out["aggregate"]["model"]["buy_hold_return"], abs=0.01
    )


# Accounting -------------------------------------------------------------------------------------
def test_costs_are_charged_per_unit_traded():
    sim = simulate(days([100] * 5), [1, -1, 0, 0, 0], cost=10)
    assert sim["cost"].tolist() == pytest.approx([0, 0.001, 0.002, 0.001, 0])


def test_trades_and_drawdown():
    sim = simulate(days([100, 90, 99, 99, 50]), [1, 1, 0, 0, 0], 0)
    trades = trades_from(sim)
    assert len(trades) == 1 and trades[0]["return_pct"] == pytest.approx(-1, abs=0.01)
    assert metrics(sim["net"], sim["market"])["max_drawdown"] == -10


# The bench --------------------------------------------------------------------------------------
def voices(x, lstm, t, s, v, news=True, regime="NORMAL"):
    def f(d):
        return {"available": True, "direction": d, "stance": {"BUY": 1, "SELL": -1}.get(d, 0)}

    return (
        {"xgboost": f(x), "lstm": f(lstm)},
        {
            "technical": {"decision": t},
            "sentiment": {"decision": s, "news_data_available": news},
            "volatility": {"decision": v, "regime": regime},
        },
    )


def test_unanimous_and_split_benches():
    judge = Panel().decide
    top = judge(*voices(*["BUY"] * 5))
    assert top["decision"] == "BUY" and top["score"] == 10 and top["agreement"] == 100 and not top["dissent"]
    assert judge(*voices("BUY", "SELL", "HOLD", "BUY", "SELL"))["decision"] == "HOLD"
    assert judge(*voices("BUY", "SELL", "BUY", "BUY", "BUY"))["dissent"] == ["lstm"]


def test_abstaining_voice_does_not_dilute_the_rest():
    out = Panel().decide(*voices("BUY", "BUY", "BUY", "HOLD", "BUY", news=False))
    assert out["score"] == 10
    assert sum(v["effective_weight"] for v in out["voices"]) == pytest.approx(1, abs=0.001)


def test_extreme_volatility_vetoes():
    out = Panel().decide(*voices(*["BUY"] * 5, regime="EXTREME_VOLATILITY"))
    assert out["decision"] == "HOLD" and out["vetoed_by_volatility"]


# Risk, inputs, cache ----------------------------------------------------------------------------
def test_position_respects_every_cap():
    r = RiskManager()
    plan = r.size_position(100_000, 100, 0.1, "BUY", 100, cvar=0.02)
    assert plan["position_pct_of_equity"] <= 25
    plan = r.size_position(100_000, 100, 5, "SELL", 100, cvar=0.02)
    assert (
        plan["risk_amount"] == pytest.approx(1000)
        and plan["stop_loss_price"] > 100 > plan["take_profit_price"]
    )
    assert not r.size_position(100_000, 100, 5, "BUY", 100, current_drawdown=0.25, cvar=0.02)["tradeable"]
    assert not r.size_position(100_000, 100, 5, "BUY", 100, open_risk_pct=0.06, cvar=0.02)["tradeable"]


@pytest.mark.parametrize("bad", ["", "A B", "../etc", "<script>", "X" * 40])
def test_bad_tickers(bad):
    with pytest.raises(BadRequest):
        clean_ticker(bad)


def test_cache_expires_and_is_bounded():
    now = [0]
    c = TTLCache(ttl=10, size=2, clock=lambda: now[0])
    c.put("a", 1)
    now[0] = 11
    assert c.get("a") is None
    [c.put(k, k) for k in "bcd"]
    assert c.get("b") is None and c.get("d") == "d"
