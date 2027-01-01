"""Record the five-voice vote for every trading day from 2012 to July 2023.

Each day goes through the same code as a live verdict, trained again on what was known at that close. This takes
about half an hour on two cores. The result is committed, so the research scripts run without repeating it.
"""

import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.environ.update(AEGIS_DATA="sample", AEGIS_DB=":memory:", OMP_NUM_THREADS="1")
sys.path.insert(0, str(ROOT / "backend"))

import main
import pandas as pd
from data.data_fetcher import sample_prices

OUT = ROOT / "research/votes.csv"


def vote(day: str) -> dict:
    d = main.verdict_on("^NSEI", day)
    call = d["decision"]
    return {
        "date": d["as_of"],
        "balance": call["balance"],
        "vetoed": call["regime"] == "EXTREME_VOLATILITY",
        "odds": d["predictions"]["xgboost"].get("probability_up"),
        **{v["name"]: v["stance"] for v in call["voices"] if not v["abstained"]},
    }


if __name__ == "__main__":
    days = [str(d.date()) for d in sample_prices().loc["2012-01-01":].index]
    with ProcessPoolExecutor() as pool:
        rows = list(pool.map(vote, days, chunksize=8))
    pd.DataFrame(rows).to_csv(OUT, index=False)
    print(f"{len(rows)} days written to {OUT.relative_to(ROOT)}")
