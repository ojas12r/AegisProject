"""Run the portfolio rules on 20 US stocks and write research/portfolio.json.

The limits in portfolio/book.py were set before this ran and were not tuned on the result.
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from backtesting.costs import Costs
from data.data_fetcher import sample_stocks
from portfolio.backtest import backtest


def main() -> dict:
    out = backtest(sample_stocks(), Costs.flat(10, 5))
    weekly = out["curve"].iloc[::5]
    out["curve"] = [
        {"date": str(d.date()), "aegis": round(float(a), 4), "equal": round(float(e), 4)}
        for d, a, e in zip(weekly.index, weekly["aegis"], weekly["equal"], strict=True)
    ]
    (ROOT / "research/portfolio.json").write_text(json.dumps(out, separators=(",", ":")) + "\n")
    return out


if __name__ == "__main__":
    print(json.dumps({k: v for k, v in main().items() if k != "curve"}, indent=1))
