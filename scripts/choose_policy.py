"""Choose when to trade, without looking at the test period.

Every variant is scored on January 2012 to 14 August 2020, and every score is written to research/trials.json. The
winner is then scored once on 17 August 2020 onward, the same 693 days the README reports.
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

import pandas as pd
from agents.policy import Policy
from backtesting.backtester import simulate
from backtesting.evidence import deflated_sharpe
from backtesting.walk_forward import PLAIN, report
from data.data_fetcher import sample_prices

CHOOSE, TEST = slice(None, "2020-08-14"), slice("2020-08-17", "2023-05-31")
COST = 15.0  # basis points per side
KEEP = (
    "total_return",
    "gross_return",
    "sharpe_ratio",
    "sharpe_low",
    "sharpe_high",
    "max_drawdown",
    "turnover_per_year",
    "exposure_pct",
    "timing_luck",
)


def run(votes: pd.DataFrame, policy: Policy) -> pd.DataFrame:
    close = sample_prices()["Close"].loc[votes.index]
    return simulate(close, policy.path(votes["balance"], votes["vetoed"].to_numpy()), COST)


def main() -> dict:
    votes = pd.read_csv(ROOT / "research/votes.csv", parse_dates=["date"], index_col="date")
    early, late = votes.loc[CHOOSE], votes.loc[TEST]
    grid = [
        Policy(enter, leave, short)
        for enter in (0.25, 0.35, 0.5)
        for leave in (enter, 0.1, 0.0, -0.1, -0.25)
        for short in (True, False)
    ]
    trials = []
    for p in grid:
        r = report(run(early, p))
        trials.append(
            {"enter": p.enter, "exit": p.exit, "allow_short": p.allow_short, **{k: r[k] for k in KEEP}}
        )
    best = max(range(len(grid)), key=lambda i: trials[i]["sharpe_ratio"])
    chosen = grid[best]
    out = {
        "chosen": trials[best],
        "chance_it_is_real": round(
            deflated_sharpe(run(early, chosen)["net"], [t["sharpe_ratio"] for t in trials]), 3
        ),
        "before": {k: report(run(early, PLAIN))[k] for k in KEEP},
        "buy_and_hold": report(run(early, PLAIN))["buy_hold_return"],
        "unseen": {
            "chosen": {k: report(run(late, chosen))[k] for k in KEEP},
            "before": {k: report(run(late, PLAIN))[k] for k in KEEP},
            "buy_and_hold": report(run(late, PLAIN))["buy_hold_return"],
        },
        "trials": trials,
    }
    (ROOT / "research/trials.json").write_text(json.dumps(out, indent=1) + "\n")
    return out


if __name__ == "__main__":
    result = main()
    print(json.dumps({k: v for k, v in result.items() if k != "trials"}, indent=1))
