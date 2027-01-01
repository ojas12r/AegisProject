import asyncio

import numpy as np
import pandas as pd
import pytest
from backtesting.costs import Costs
from data.data_fetcher import BadRequest, DataFetcher, sample_stocks
from portfolio.backtest import backtest
from portfolio.book import Limits, build
from portfolio.optimizer import min_cvar


@pytest.fixture(scope="module")
def closes():
    return sample_stocks().loc["2017":"2020-03-31"]


def cvar(r, w):
    loss = np.sort(-(r @ w))[::-1]
    return loss[: int(len(loss) * 0.025)].mean()


# The optimiser ----------------------------------------------------------------------------------
def test_weights_are_long_only_add_to_one_and_respect_the_cap(closes):
    w = min_cvar(closes.pct_change().dropna().to_numpy(), cap=0.15)
    assert w.sum() == pytest.approx(1) and w.min() >= 0 and w.max() <= 0.15 + 1e-9


def test_no_random_portfolio_has_a_lower_cvar(closes):
    r = closes.pct_change().dropna().to_numpy()[-520:]
    best = cvar(r, min_cvar(r, cap=1))
    for w in np.random.default_rng(0).dirichlet(np.ones(r.shape[1]), 300):
        assert cvar(r, w) >= best - 1e-9


def test_a_cap_too_small_to_invest_everything_is_loosened_to_equal_weights():
    r = np.random.default_rng(0).normal(0, 0.01, (600, 4))
    assert min_cvar(r, cap=0.1) == pytest.approx([0.25] * 4)


# The book ---------------------------------------------------------------------------------------
def test_risk_by_holding_adds_up_to_the_whole(closes):
    b = build(closes, equity=1_000_000)
    assert sum(h["cvar_share_pct"] for h in b["holdings"]) == pytest.approx(100, abs=0.1)
    assert b["cvar_pct"] <= Limits().max_cvar * 100 + 1e-6


def test_a_crash_moves_money_to_cash(closes):
    calm, crash = build(closes.loc[:"2020-02-14"], 1_000_000), build(closes.loc[:"2020-03-20"], 1_000_000)
    assert calm["invested_pct"] > 95 and crash["invested_pct"] < 50


def test_small_differences_are_not_traded(closes):
    first = build(closes, 1_000_000)
    held = {h["ticker"]: h["shares"] for h in first["holdings"]}
    again = build(closes, 1_000_000, held)
    assert again["orders"] == []
    assert again["turnover_pct"] == 0


def test_a_broken_limit_is_reported(closes):
    last = closes.iloc[-1]
    b = build(closes, 1_000_000, {"AAPL": 400_000 / last["AAPL"]})
    assert next(c for c in b["checks_before"] if c["name"] == "Largest holding")["ok"] is False
    assert all(c["ok"] for c in b["checks_after"])


def test_orders_never_spend_more_than_the_account(closes):
    b = build(closes, 1_000_000)
    last = closes.iloc[-1]
    spent = sum(o["shares"] * last[o["ticker"]] for o in b["orders"])
    assert spent + b["cost"] <= 1_000_000
    assert all(float(o["shares"]).is_integer() for o in b["orders"])


def test_too_little_history_is_refused(closes):
    with pytest.raises(BadRequest):
        build(closes.iloc[:300], 1_000_000)


# The backtest -----------------------------------------------------------------------------------
def test_portfolio_backtest_never_sees_the_future(closes):
    changed = closes.copy()
    changed.iloc[-30:] *= np.linspace(1, 3, 30)[:, None]
    a, b = (backtest(c, Costs(15, 15))["curve"] for c in (closes, changed))
    cut = len(a) - 31
    pd.testing.assert_frame_equal(a.iloc[:cut], b.iloc[:cut])


def test_costs_reduce_the_result(closes):
    free, paid = (backtest(closes, Costs(c, c))["curve"]["aegis"].iloc[-1] for c in (0, 50))
    assert paid < free


def test_live_prices_are_joined_on_the_days_every_stock_traded(monkeypatch):
    days = pd.bdate_range("2024-01-01", periods=5)
    prices = {
        "TCS.NS": pd.DataFrame({"Close": [1.0, 2, 3, 4, 5]}, index=days),
        "INFY.NS": pd.DataFrame({"Close": [9.0, 8, 7, 6]}, index=days[1:]),
    }
    source = DataFetcher("yahoo")

    async def fetch(name, *_):
        return prices[name], days[0]

    monkeypatch.setattr(source, "fetch", fetch)
    table = asyncio.run(source.closes(["tcs.ns", "INFY.NS", "TCS.NS"]))
    assert list(table.columns) == ["TCS.NS", "INFY.NS"] and len(table) == 4
