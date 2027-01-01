"""Write what the landing page is built from: every trading day against its risk forecast, recorded votes, the book.

Each day since 2000 becomes one arrow. Its loss divided by that day's 99% VaR says how deep it goes: past 1 it
breaks through. The same numbers are in research/risk_validation.json, and a frontend test compares the two.
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from data.data_fetcher import sample_prices, sample_stocks
from risk.validation import rolling

OUT = ROOT / "frontend/public/demo"
VOTES = ("2023-02-20", "2023-04-24")  # a stretch with sell, hold and buy days


def main():
    returns = sample_prices()["Close"].pct_change().dropna().loc["1996":]
    used, bell = rolling(returns, "filtered"), rolling(returns, "normal")
    days = used.index
    recorded = json.loads((OUT / "days-recent.json").read_text())
    book = json.loads((OUT / "portfolio.json").read_text())
    held = {h["ticker"]: [h["weight_pct"], h["cvar_share_pct"]] for h in book["holdings"]}
    world = {
        "from": str(days[0].date()),
        "gaps": [0, *(int(d) for d in (days[1:] - days[:-1]).days)],  # calendar days since the day before
        "depth": [round(float(x), 3) for x in used["loss"] / used["var_99"]],
        "loss": [round(float(x) * 100, 2) for x in used["loss"]],
        "bell": [i for i, x in enumerate(bell["loss"] > bell["var_99"]) if x],
        "votes": [
            {
                "date": d["as_of"],
                "call": d["decision"]["decision"],
                "stance": {v["name"]: v["stance"] for v in d["decision"]["voices"] if not v["abstained"]},
            }
            for d in recorded
            if VOTES[0] <= d["as_of"] <= VOTES[1]
        ],
        "book": [[t, *held.get(t, [0, 0])] for t in sample_stocks()],
        "invested": book["invested_pct"],
    }
    (OUT / "world.json").write_text(json.dumps(world, separators=(",", ":")), encoding="utf-8")
    through = sum(x > 1 for x in world["depth"])
    print(f"{len(days)} days, {through} came through, {len(world['bell'])} with a bell curve")


if __name__ == "__main__":
    main()
