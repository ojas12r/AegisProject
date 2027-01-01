"""Record real API responses on the bundled Nifty 50 history. The frontend uses them when no backend is configured.
The daily verdicts come from record_replay.py."""

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.environ.update(AEGIS_DATA="sample", AEGIS_DB=":memory:")
sys.path.insert(0, str(ROOT / "backend"))
import main
from data.data_fetcher import sample_stocks
from fastapi.testclient import TestClient

main.LIMIT = 10_000
api, out = TestClient(main.app), ROOT / "frontend/public/demo"
T = "^NSEI"
jobs = {
    "walk-forward": api.post("/walk-forward", json={"ticker": T}),
    **{
        f"backtest-{p}": api.post("/backtest", json={"ticker": T, "period": p})
        for p in ("6mo", "1y", "2y", "5y")
    },
    "portfolio": api.post("/portfolio", json={"tickers": list(sample_stocks()), "equity": 1_000_000}),
    "market-5y": api.get(f"/market-data/{T}?period=5y"),
}
for name, r in jobs.items():
    r.raise_for_status()
    (out / f"{name}.json").write_text(json.dumps(r.json(), separators=(",", ":")), encoding="utf-8")
# These are research results over the whole history, not API answers.
for name, source in {"risk": "risk_validation", "portfolio-test": "portfolio", "trials": "trials"}.items():
    (out / f"{name}.json").write_text(
        (ROOT / f"research/{source}.json").read_text(encoding="utf-8"), encoding="utf-8"
    )
print({k: len(v.content) for k, v in jobs.items()})
