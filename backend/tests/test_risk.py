"""The risk engine, and the tests that are allowed to fail it."""

import numpy as np
import pandas as pd
import pytest
from data.data_fetcher import sample_prices
from risk.risk_manager import RiskManager
from risk.stress import worst_windows
from risk.validation import basel_zone, christoffersen, kupiec, rolling, shortfall_test, validate
from risk.var_engine import MIN_DAYS, TooLittleHistory, forecast


@pytest.fixture(scope="module")
def nifty():
    return sample_prices()["Close"].pct_change().dropna()


# The forecast -----------------------------------------------------------------------------------
def test_historical_var_is_the_plain_quantile():
    r = np.linspace(-0.05, 0.05, 1001)
    f = forecast(r, model="historical")
    assert f.var_99 == pytest.approx(0.049, abs=1e-4)
    assert f.es_975 == pytest.approx(0.04875, abs=1e-4)  # the mean of everything past the 97.5% point


@pytest.mark.parametrize("model", ["historical", "normal", "garch_t", "filtered"])
def test_every_model_recovers_a_known_normal_tail(model):
    r = np.random.default_rng(1).normal(0, 0.01, 1000)
    f = forecast(r, model=model)
    assert f.var_99 == pytest.approx(0.0233, rel=0.2)
    assert f.es_975 == pytest.approx(0.0234, rel=0.2)


def test_cvar_is_never_below_var_at_the_same_level(nifty):
    for model in ("historical", "normal", "garch_t", "filtered"):
        f = forecast(nifty.iloc[-1000:], model=model)
        assert f.es_975 >= f.var_975 > 0


def test_filtered_risk_rises_after_a_shock_and_plain_history_barely_moves(nifty):
    before, after = nifty.loc[:"2020-02-20"].iloc[-1000:], nifty.loc[:"2020-03-13"].iloc[-1000:]
    assert forecast(after).es_975 > 3 * forecast(before).es_975
    assert forecast(after, model="historical").es_975 < 2 * forecast(before, model="historical").es_975


def test_a_short_position_uses_the_other_tail():
    r = np.concatenate([np.full(990, 0.0), np.full(10, 0.08), np.full(10, -0.01)])
    assert forecast(r, side=-1, model="historical").es_975 > forecast(r, side=1, model="historical").es_975


def test_too_little_history_is_refused_and_never_guessed():
    with pytest.raises(TooLittleHistory):
        forecast(np.zeros(MIN_DAYS - 1))


def test_a_price_that_never_moves_does_not_break_the_model():
    assert forecast(np.zeros(600)).es_975 == 0


# The tests of the forecast ----------------------------------------------------------------------
def test_kupiec_matches_the_textbook():
    hits = np.zeros(1000, bool)
    hits[:10] = True
    assert kupiec(hits, 0.01) == pytest.approx(1)  # exactly the expected count
    hits[:20] = True
    assert kupiec(hits, 0.01) == pytest.approx(0.0050, abs=5e-4)  # LR = 7.83
    assert kupiec(np.zeros(1000, bool), 0.01) < 0.001  # no breaches at all is also wrong


def test_christoffersen_catches_breaches_that_come_together():
    together, apart = np.zeros(1000, bool), np.zeros(1000, bool)
    together[500:510] = True
    apart[50::100] = True
    assert christoffersen(together) < 0.001
    assert christoffersen(apart) > 0.5


@pytest.mark.parametrize(
    "breaches,zone", [(0, "green"), (4, "green"), (5, "amber"), (9, "amber"), (10, "red")]
)
def test_basel_zones(breaches, zone):
    assert basel_zone(breaches) == zone


def test_shortfall_test_fails_a_cvar_that_is_too_small():
    rng = np.random.default_rng(0)
    loss = rng.normal(0, 1, 20_000)
    var, es = np.full(20_000, 1.96), np.full(20_000, 2.338)
    assert shortfall_test(loss, var, es) > 0.05
    assert shortfall_test(loss, var, es * 0.9) < 0.001


def test_rolling_forecasts_never_see_the_day_they_are_judged_on(nifty):
    r = nifty.iloc[-1100:].copy()
    a = rolling(r, "filtered")
    r.iloc[-1] = -0.5
    b = rolling(r, "filtered")
    pd.testing.assert_frame_equal(a[["var_99", "es_975"]], b[["var_99", "es_975"]])


def test_the_gate_passes_the_default_and_fails_the_normal_model(nifty):
    recent = nifty.loc["2008":]
    assert validate(recent, "filtered")["passed"]
    assert not validate(recent, "normal")["passed"]


# Stress and sizing ------------------------------------------------------------------------------
def test_worst_windows_finds_the_crash(nifty):
    worst = {w["days"]: w for w in worst_windows(nifty.loc["2019":"2021"])}
    assert worst[1]["to"] == "2020-03-23"
    assert worst[1]["return_pct"] == pytest.approx(-12.98, abs=0.1)
    assert worst[21]["return_pct"] < worst[5]["return_pct"] < worst[1]["return_pct"]


def test_cvar_limits_the_size_when_the_stop_would_allow_more():
    plan = RiskManager().size_position(100_000, 100, 1, "BUY", 100, cvar=0.08)
    assert plan["limited_by"] == "cvar"
    assert plan["position_value"] * 0.08 == pytest.approx(1000)
    calm = RiskManager().size_position(100_000, 100, 1, "BUY", 100, cvar=0.02)
    assert calm["limited_by"] == "cap" and calm["position_pct_of_equity"] == 25


def test_no_risk_measure_means_no_trade():
    plan = RiskManager().size_position(100_000, 100, 1, "BUY", 100, cvar=None)
    assert not plan["tradeable"] and "history" in plan["reason"]
