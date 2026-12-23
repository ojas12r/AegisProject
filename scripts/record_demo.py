"""Record real API responses on the bundled Nifty 50 history. The frontend uses them when no backend is configured.
The daily verdicts come from record_replay.py."""

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.environ["AEGIS_DATA"] = "sample"
sys.path.insert(0, str(ROOT / "backend"))
import main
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
    "market-5y": api.get(f"/market-data/{T}?period=5y"),
}
for name, r in jobs.items():
    r.raise_for_status()
    (out / f"{name}.json").write_text(json.dumps(r.json(), separators=(",", ":")), encoding="utf-8")
print({k: len(v.content) for k, v in jobs.items()})
