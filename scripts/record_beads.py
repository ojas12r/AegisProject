"""Write what the landing page is made of: every trading day since 2000 as one bead.

Each bead knows how far the market moved that day, and what the risk model in use and a bell curve had each forecast
the evening before. The days of the walk-forward also know if Aegis held the index. A frontend test compares all of
it with research/risk_validation.json and the walk-forward.
"""

import asyncio
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.environ.update(AEGIS_DATA="sample", AEGIS_DB=":memory:", OMP_NUM_THREADS="1")
sys.path.insert(0, str(ROOT / "backend"))

import main
from backtesting.walk_forward import WalkForwardValidator
from data.data_fetcher import sample_prices
from risk.validation import rolling

OUT = ROOT / "frontend/public/demo"
DAY = "2023-01-18"  # the day the page looks at closely. Its five votes disagree


def walk_forward():
    """The days of the walk-forward behind the site's figures, and if Aegis held the index on each."""
    ask = main.WalkAsk(ticker="^NSEI")
    features = asyncio.run(main.load(ask.ticker, ask.period))
    test = WalkForwardValidator(ask.train_window, ask.test_window, cost=ask.costs(), policy=main.policy)
    votes = test.votes(features)
    side = main.policy.path(votes["balance"], votes["vetoed"].to_numpy())
    return str(votes.index[0].date()), [0, *side[:-1]]  # a vote after the close is held from the next day


def record():
    close = sample_prices()["Close"]
    returns = close.pct_change().dropna().loc["1996":]
    used, bell = rolling(returns, "filtered"), rolling(returns, "normal")
    days = used.index
    names = [str(d.date()) for d in days]
    first, held = walk_forward()
    (one,) = [d for d in json.loads((OUT / "days-recent.json").read_text()) if d["as_of"] == DAY]
    beads = {
        "from": names[0],
        "gaps": [0, *(int(d) for d in (days[1:] - days[:-1]).days)],  # calendar days since the day before
        "start": round(float(close.loc[: days[0]].iloc[-2]), 2),
        # Hundredths of a percent. The two limits are losses, so they are written without a sign.
        "move": [round(float(x) * 1e4) for x in returns.loc[days]],
        "limit": [round(float(x) * 1e4, 1) for x in used["var_99"]],
        "bell": [round(float(x) * 1e4, 1) for x in bell["var_99"]],
        "tested": [names.index(first), "".join(map(str, held))],
        "one": {
            "day": names.index(DAY),
            "call": one["decision"]["decision"],
            "votes": {v["name"]: v["stance"] for v in one["decision"]["voices"] if not v["abstained"]},
        },
    }
    (OUT / "beads.json").write_text(json.dumps(beads, separators=(",", ":")), encoding="utf-8")
    past = [sum(-m > v for m, v in zip(beads["move"], beads[k], strict=True)) for k in ("limit", "bell")]
    print(f"{len(days)} days, {past[0]} past the forecast, {past[1]} past a bell curve, {sum(held)} held")


if __name__ == "__main__":
    record()
