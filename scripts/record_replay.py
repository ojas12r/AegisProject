"""Record a verdict for every trading day of two stretches of Nifty 50 history.

Each day runs the live decision code with `as_of` set, so the models are trained again on what was known at
that close and nothing after it. Takes a few minutes.
"""

import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.environ.update(AEGIS_DATA="sample", AEGIS_DB=":memory:", OMP_NUM_THREADS="1")
sys.path.insert(0, str(ROOT / "backend"))

import main
from data.data_fetcher import sample_prices

out = ROOT / "frontend/public/demo"
STRETCHES = {
    "covid": ("2020-01-15", "2020-06-30"),
    "recent": ("2022-07-28", "2023-07-27"),
}


def weigh(day: str) -> dict:
    body = main.verdict_on("^NSEI", day)
    assert body["as_of"] == day, f"asked for {day}, got {body['as_of']}"
    return body


def save(name: str, data) -> None:
    path = out / f"{name}.json"
    path.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    print(path.name, path.stat().st_size // 1024, "KB", flush=True)


if __name__ == "__main__":
    with ProcessPoolExecutor() as pool:
        for name, (start, end) in STRETCHES.items():
            days = [str(d.date()) for d in sample_prices().loc[start:end].index]
            full = list(pool.map(weigh, days, chunksize=4))
            save(f"days-{name}", full)
