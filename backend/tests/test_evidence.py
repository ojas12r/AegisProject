"""What gets tested is what ships: the five-voice vote, its trading rule, its costs and its risk plan."""

import numpy as np
import pandas as pd
import pytest
from agents.panel import Panel
from agents.policy import Policy
from backtesting.backtester import simulate
from backtesting.costs import SCHEDULES, Costs
from backtesting.evidence import deflated_sharpe, sharpe, sharpe_range, timing_test
from backtesting.plan import simulate_plan
from backtesting.walk_forward import WalkForwardValidator, ablations
from data.data_fetcher import sample_prices
from features.feature_engineer import FeatureEngineer
from models.ml_engine import FEATURE_COLS, LSTMModel, XGBoostModel


@pytest.fixture(scope="module")
def features():
    return FeatureEngineer().compute_all(sample_prices().iloc[-1600:])


@pytest.fixture(scope="module")
def result(features):
    return WalkForwardValidator(504, 63).run(features.iloc[-760:])


def days(values):
    return pd.Series(values, index=pd.bdate_range("2024-01-01", periods=len(values)), dtype=float)


# The trading rule -------------------------------------------------------------------------------
def test_a_position_is_kept_until_the_vote_really_turns():
    p = Policy(enter=0.25, exit=0.0, allow_short=True)
    assert p.path([0.1, 0.3, 0.1, 0.05, -0.1, 0.3]) == [0, 1, 1, 1, 0, 1]
    assert p.path([-0.3, -0.1, 0.1]) == [-1, -1, 0]
    assert p.path([0.3, -0.3]) == [1, -1]  # a strong opposite vote reverses at once


def test_without_a_band_the_rule_is_the_plain_verdict():
    p = Policy(enter=0.25, exit=0.25, allow_short=True)
    votes = np.random.default_rng(0).uniform(-0.6, 0.6, 300)
    assert p.path(votes) == [1 if v >= 0.25 else -1 if v <= -0.25 else 0 for v in votes]


def test_extreme_volatility_closes_the_position():
    assert Policy(enter=0.25, exit=0.0).path([0.5, 0.5, 0.5], [False, True, False]) == [1, 0, 1]


def test_long_only_never_goes_short():
    assert Policy(enter=0.25, exit=0.0, allow_short=False).path([-0.9, 0.5, -0.9]) == [0, 1, 0]


# Costs ------------------------------------------------------------------------------------------
def test_buying_and_selling_can_cost_different_amounts():
    sim = simulate(days([100] * 5), [1, -1, 0, 0, 0], Costs(buy=10, sell=20))
    assert sim["cost"].tolist() == pytest.approx([0, 0.001, 0.004, 0.001, 0])


def test_indian_schedules_match_the_published_rates():
    d, f = SCHEDULES["delivery"], SCHEDULES["futures"]
    assert d.buy - d.slippage == pytest.approx(11.87, abs=0.01)  # 10 STT + 1.5 stamp + exchange, SEBI, GST
    assert d.sell - d.slippage == pytest.approx(10.37, abs=0.01)
    assert f.sell - f.slippage == pytest.approx(5.23, abs=0.01)  # STT on futures is charged on the sale only
    assert f.buy - f.slippage == pytest.approx(0.43, abs=0.01)


# Could it be luck? ------------------------------------------------------------------------------
def test_sharpe_range_contains_zero_for_noise_and_not_for_a_real_edge():
    rng = np.random.default_rng(3)
    low, high = sharpe_range(rng.normal(0, 0.01, 700))
    assert low < 0 < high
    low, _ = sharpe_range(rng.normal(0.002, 0.01, 2000))
    assert low > 0


def test_more_trials_make_the_same_result_less_convincing():
    r = np.random.default_rng(5).normal(0.0006, 0.01, 1000)
    one, many = deflated_sharpe(r, [sharpe(r)]), deflated_sharpe(r, np.linspace(-1, sharpe(r), 40))
    assert many < one <= 1


# The risk plan ----------------------------------------------------------------------------------
def bars(rows):
    return pd.DataFrame(
        rows, columns=["Open", "High", "Low", "Close"], index=pd.bdate_range("2024-01-01", periods=len(rows))
    ).assign(ATR=1.0)


def run_plan(rows, side, **kw):
    b = bars(rows)
    n = len(b)
    return simulate_plan(b, side, np.full(n, 100.0), np.full(n, 0.01), cost=Costs(0, 0), **kw)


def test_a_stop_fills_at_the_stop_and_a_gap_fills_at_the_open():
    flat = [100, 100.5, 99.5, 100]
    stopped = run_plan([flat, [100, 100, 97, 99], flat], [1, 1, 1])
    assert stopped["trades"][0]["exit"] == 98 and stopped["trades"][0]["why"] == "stop"
    gapped = run_plan([flat, [94, 95, 93, 94], flat], [1, 1, 1])
    assert gapped["trades"][0]["exit"] == 94 and gapped["trades"][0]["why"] == "gap"


def test_a_day_that_touches_both_levels_counts_as_the_loss():
    out = run_plan([[100, 100, 100, 100], [100, 104, 97, 100], [100] * 4], [1, 1, 1])
    assert out["trades"][0]["why"] == "stop"


def test_after_a_stop_it_waits_for_a_new_signal():
    rows = [[100, 100, 100, 100], [100, 100, 97, 100], [100] * 4, [100] * 4, [100] * 4]
    assert len(run_plan(rows, [1, 1, 1, 1, 1])["trades"]) == 1
    assert len(run_plan(rows, [1, 1, 0, 1, 0])["trades"]) == 2


def test_the_drawdown_halt_works_without_being_told_the_drawdown():
    rows, side = [], []
    for _ in range(60):  # every trade gaps through its stop
        rows += [[100, 100, 100, 100], [88, 88, 88, 88], [100, 100, 100, 100]]
        side += [1, 0, 0]
    out = run_plan(rows, side)
    assert out["halted_on"] is not None
    assert -0.24 < out["equity"].min() / 100_000 - 1 <= -0.2


# The walk-forward -------------------------------------------------------------------------------
def test_walk_forward_trades_the_vote_and_labels_every_line(result):
    a = result["aggregate"]
    assert {"vote", "vote_daily", "plan", "model", "rule"} <= set(a)
    assert {"vote", "model", "rule", "benchmark"} <= set(result["equity_curve"][0])
    for name in ("vote", "model", "rule"):
        assert a[name]["sharpe_low"] < a[name]["sharpe_ratio"] < a[name]["sharpe_high"]


def test_the_band_trades_less_than_the_raw_verdict(result):
    a = result["aggregate"]
    assert a["vote"]["turnover_per_year"] < a["vote_daily"]["turnover_per_year"]


def test_the_test_uses_the_same_weighing_as_the_live_verdict(features):
    window = features.iloc[-760:]
    votes = WalkForwardValidator(504, 63).votes(window)
    start, today = 504 + 63 * 3, 504 + len(votes) - 1  # the last window, and its last day
    train = window.iloc[start - 504 : start - 1]
    past = window.iloc[: today + 1]
    predictions = {
        "xgboost": XGBoostModel().train(train[FEATURE_COLS], train["Return_1d"]).predict(past[FEATURE_COLS]),
        "lstm": LSTMModel().train(train["Close"].to_numpy()).predict(past["Close"].to_numpy()),
    }
    analysis = Panel().analyze(past, [])
    live = Panel().decide(predictions, analysis)
    assert votes.index[-1] == past.index[-1]
    assert votes["balance"].iloc[-1] == live["balance"]


def test_every_voice_is_removed_once(result):
    assert {r["without"] for r in result["ablations"]} == {"technical", "xgboost", "lstm", "volatility"}


def test_removing_a_silent_voice_changes_nothing():
    votes = pd.DataFrame({"technical": [0.5, 0.5], "xgboost": [0.0, 0.0], "vetoed": [False, False]})
    out = ablations(votes, days([100, 101]), {"technical": 1.0, "xgboost": 0.0}, Policy(0.25, 0), 0)
    assert next(r for r in out if r["without"] == "xgboost")["total_return"] == pytest.approx(1.0)


def test_timing_test_tells_foresight_from_a_lucky_trend():
    market = pd.Series(np.random.default_rng(1).normal(0.0005, 0.01, 800))
    knows = (market > 0).astype(float)
    assert timing_test(knows, market) < 0.01
    assert timing_test(pd.Series(np.tile([1.0] * 20 + [0.0] * 20, 20)), market) > 0.05


def test_a_long_only_rule_tells_a_short_holder_to_close():
    advice = Policy(enter=0.5, exit=-0.25).advice(0.1)
    assert advice == {"if_none": "none", "if_long": "long", "if_short": "none"}
