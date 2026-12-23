"""Record a verdict for every trading day of two stretches of Nifty 50 history.

Each day goes through the public /decision endpoint with `as_of` set, so the models are trained again
on what was known at that close and nothing after it. Takes a few minutes.
"""

import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.environ["AEGIS_DATA"] = "sample"
sys.path.insert(0, str(ROOT / "backend"))

import main
from data.data_fetcher import sample_prices
from fastapi.testclient import TestClient

main.LIMIT = 10_000
api, out = TestClient(main.app), ROOT / "frontend/public/demo"
STRETCHES = {
    "covid": ("2020-01-15", "2020-06-30"),
    "recent": ("2022-07-28", "2023-07-27"),
}


def weigh(day: str) -> dict:
    response = api.post("/decision", json={"ticker": "^NSEI", "as_of": day})
    response.raise_for_status()
    body = response.json()
    assert body["as_of"] == day, f"asked for {day}, got {body['as_of']}"
    return body


def brief(d: dict) -> dict:
    """What the home page needs. The desk loads the full answers."""
    call, models, agents = d["decision"], d["predictions"], d["analysis"]
    return {
        "date": d["as_of"],
        "price": d["price"],
        "call": call["decision"],
        "balance": call["balance"],
        "vetoed": call["vetoed_by_volatility"],
        "extreme": call["regime"] == "EXTREME_VOLATILITY",
        "voices": {
            v["name"]: [v["stance"], v["effective_weight"]] for v in call["voices"] if not v["abstained"]
        },
        "technical": agents["technical"]["reasoning"][:2],
        "odds": models["xgboost"].get("probability_up"),
        "drivers": [x["feature"] for x in models["xgboost"].get("drivers", [])[:2]],
        "forecast": models["lstm"].get("change_5d_pct"),
        "volatility": agents["volatility"]["reasoning"][0],
    }


def save(name: str, data) -> None:
    path = out / f"{name}.json"
    path.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    print(path.name, path.stat().st_size // 1024, "KB", flush=True)


if __name__ == "__main__":
    short = {}
    with ProcessPoolExecutor() as pool:
        for name, (start, end) in STRETCHES.items():
            days = [str(d.date()) for d in sample_prices().loc[start:end].index]
            full = list(pool.map(weigh, days, chunksize=4))
            short[name] = [brief(d) for d in full]
            save(f"days-{name}", full)
    save("replay", short)
