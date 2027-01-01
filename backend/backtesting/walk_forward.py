"""Walk-forward validation of the product itself: the five-voice vote, its trading rule and its risk plan.

Both models are trained on a rolling window, vote through the next unseen window, and are trained again. XGBoost
alone and a simple technical rule run beside the vote for comparison. News abstains, because no archive of past
headlines exists.
"""

import numpy as np
import pandas as pd
from agents.panel import Panel
from agents.policy import Policy
from models.ml_engine import FEATURE_COLS, LSTMModel, XGBoostModel
from risk.var_engine import TooLittleHistory, fit_garch, forecast

from backtesting.backtester import metrics, rule_signals, simulate
from backtesting.costs import Costs
from backtesting.evidence import sharpe_range, timing_test
from backtesting.plan import simulate_plan

PLAIN = Policy(enter=Panel.ACT, exit=Panel.ACT, allow_short=True)  # follow every change of the verdict


def report(sim: pd.DataFrame) -> dict:
    """Result after costs, before costs, how much was traded, and how sure we can be."""
    low, high = sharpe_range(sim["net"])
    return {
        **metrics(sim["net"], sim["market"]),
        "gross_return": round(float((1 + sim["gross"]).prod() - 1) * 100, 2),
        "turnover_per_year": round(float(sim["turnover"].sum() / len(sim) * 252), 1),
        "sharpe_low": low,
        "sharpe_high": high,
        "exposure_pct": round(float((sim["held"] != 0).mean() * 100), 1),
        "timing_luck": round(timing_test(sim["held"], sim["market"]), 3),
    }


def ablations(votes: pd.DataFrame, close: pd.Series, weights: dict, policy: Policy, cost) -> list[dict]:
    """What the vote makes without each voice. A voice that helps leaves a worse result behind."""
    out = []
    for gone in weights:
        rest = {k: w for k, w in weights.items() if k != gone}
        balance = sum(votes[k] * w for k, w in rest.items()) / (sum(rest.values()) or 1)
        sim = simulate(close, policy.path(balance, votes["vetoed"].to_numpy()), cost)
        m = metrics(sim["net"], sim["market"])
        out.append({"without": gone, "total_return": m["total_return"], "sharpe_ratio": m["sharpe_ratio"]})
    return out


class WalkForwardValidator:
    def __init__(
        self,
        train_window=504,
        test_window=63,
        transaction_cost_bps=10.0,
        slippage_bps=5.0,
        embargo=1,
        model_factory=XGBoostModel,
        cost: Costs | None = None,
        policy: Policy | None = None,
    ):
        self.train_window, self.test_window, self.embargo = train_window, test_window, embargo
        self.cost = cost or Costs.flat(transaction_cost_bps, slippage_bps)
        self.policy = policy or Policy()
        self.model_factory = model_factory

    def votes(self, features: pd.DataFrame) -> pd.DataFrame:
        """One row per unseen day: every voice, their balance, and XGBoost's odds."""
        X, target = features[FEATURE_COLS], features["Return_1d"]
        close, panel, rows = features["Close"].to_numpy(), Panel(), []
        for fold, start in enumerate(self.starts(len(features))):
            # The last training label is the return *into* the first test day, so it is embargoed.
            train = slice(start - self.train_window, start - self.embargo)
            model = self.model_factory()
            model.train(X.iloc[train], target.iloc[train])
            net = LSTMModel().train(close[train])
            odds = model.probability(X.iloc[start : start + self.test_window])
            for i in range(start, start + self.test_window):
                today = features.iloc[[i]]
                p = float(odds[i - start])
                predictions = {"xgboost": model.opinion(p), "lstm": net.predict(close[: i + 1])}
                analysis = {
                    "technical": panel.technical.analyze(today),
                    "volatility": panel.volatility.analyze(today),
                    "sentiment": {"available": False},
                }
                d = panel.decide(predictions, analysis)
                rows.append(
                    {
                        "fold": fold,
                        "odds": p,
                        "model": {"BUY": 1.0, "SELL": -1.0}.get(predictions["xgboost"]["direction"], 0.0),
                        "balance": d["balance"],
                        "conviction": d["conviction"],
                        "vetoed": d["regime"] == "EXTREME_VOLATILITY",
                        **{v["name"]: v["stance"] for v in d["voices"] if not v["abstained"]},
                    }
                )
        first = self.train_window
        return pd.DataFrame(rows, index=features.index[first : first + len(rows)])

    def starts(self, n: int) -> range:
        return range(self.train_window, n - self.test_window + 1, self.test_window)

    def cvar(self, close: pd.Series, side: np.ndarray, first: int) -> np.ndarray:
        """Each day's CVaR for the side it holds, measured with the days up to that close."""
        r, params, out = close.pct_change().to_numpy()[1:], None, np.full(len(side), np.nan)
        for k, s in enumerate(side):
            past = r[: first + k]
            if k % 21 == 0:
                params = None
            if not s and params is not None:
                continue
            try:
                params = params or fit_garch(past[-1000:])
                out[k] = forecast(past, int(s) or 1, params=params).es_975
            except TooLittleHistory:
                params = None
        return out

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

        votes = self.votes(features)
        first, last = self.train_window, self.train_window + len(votes)
        seen = features.iloc[first:last]
        close, extreme = seen["Close"], votes["vetoed"].to_numpy()
        side = np.array(self.policy.path(votes["balance"], extreme))
        sims = {
            "vote": simulate(close, side, self.cost),
            "vote_daily": simulate(close, PLAIN.path(votes["balance"], extreme), self.cost),
            "model": simulate(close, votes["model"], self.cost),
            "rule": simulate(close, rule_signals(features)[first:last], self.cost),
        }
        plan = simulate_plan(
            seen, side, votes["conviction"].to_numpy(), self.cvar(features["Close"], side, first), self.cost
        )
        plan_net = plan["equity"].pct_change().fillna(plan["equity"].iloc[0] / 100_000 - 1)
        low, high = sharpe_range(plan_net)

        up = features["Return_1d"].iloc[first:last]
        known = up.notna()
        folds = []
        for i in range(len(votes) // self.test_window):
            part = slice(i * self.test_window, (i + 1) * self.test_window)
            k = known.iloc[part].to_numpy()
            rose = up.iloc[part].to_numpy()[k] > 0
            odds = votes["odds"].iloc[part].to_numpy()[k]

            def total(s, part=part):
                return round(float((1 + s.iloc[part]).prod() - 1) * 100, 2)

            folds.append(
                {
                    "fold": i + 1,
                    "start": str(close.index[part.start].date()),
                    "end": str(close.index[part.stop - 1].date()),
                    "accuracy": round(float(((odds > 0.5) == rose).mean() * 100), 1),
                    "base_rate": round(float(max(rose.mean(), 1 - rose.mean()) * 100), 1),
                    "vote_return": total(sims["vote"]["net"]),
                    "model_return": total(sims["model"]["net"]),
                    "benchmark_return": total(sims["vote"]["market"]),
                }
            )

        present = {k: w for k, w in Panel.WEIGHTS.items() if k in votes}
        balance = votes[list(present)].mean(axis=1)
        even = metrics(
            *(simulate(close, self.policy.path(balance, extreme), self.cost)[k] for k in ("net", "market"))
        )
        growth = {k: (1 + s["net"]).cumprod() for k, s in sims.items()}
        bench = (1 + sims["vote"]["market"]).cumprod()
        return {
            "ticker": ticker,
            "config": {
                "train_window": self.train_window,
                "test_window": self.test_window,
                "embargo": self.embargo,
                "buy_cost_bps": round(self.cost.buy, 2),
                "sell_cost_bps": round(self.cost.sell, 2),
                "enter": self.policy.enter,
                "exit": self.policy.exit,
            },
            "folds": folds,
            "aggregate": {
                "num_folds": len(folds),
                "folds_beating_buy_hold": sum(f["vote_return"] > f["benchmark_return"] for f in folds),
                "mean_accuracy": round(float(np.mean([f["accuracy"] for f in folds])), 1),
                "mean_base_rate": round(float(np.mean([f["base_rate"] for f in folds])), 1),
                **{k: report(s) for k, s in sims.items()},
                "plan": {
                    **metrics(plan_net, sims["vote"]["market"]),
                    "sharpe_low": low,
                    "sharpe_high": high,
                    "trades": len(plan["trades"]),
                    "exits": pd.Series([t["why"] for t in plan["trades"]], dtype=object)
                    .value_counts()
                    .to_dict(),
                    "halted_on": plan["halted_on"],
                },
                "equal_weights": {k: even[k] for k in ("total_return", "sharpe_ratio")},
            },
            "ablations": ablations(votes, close, present, self.policy, self.cost),
            "equity_curve": [
                {
                    "date": str(d.date()),
                    "vote": round(float(growth["vote"].iloc[i]), 4),
                    "model": round(float(growth["model"].iloc[i]), 4),
                    "rule": round(float(growth["rule"].iloc[i]), 4),
                    "benchmark": round(float(bench.iloc[i]), 4),
                }
                for i, d in enumerate(close.index)
            ],
        }
