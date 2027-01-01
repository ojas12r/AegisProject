"""Test every risk model on 23 years of the Nifty 50, and stop the build if the default one fails.

python scripts/validate_risk.py           writes research/risk_validation.json
python scripts/validate_risk.py --check   writes nothing, exits with an error when the default model fails
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from data.data_fetcher import sample_prices
from risk.stress import crises, worst_windows
from risk.validation import PASS, score
from risk.validation import rolling as roll
from risk.var_engine import MODELS


def main(check: bool) -> int:
    returns = sample_prices()["Close"].pct_change().dropna().loc["1996":]
    rows = []
    for model in MODELS[:1] if check else MODELS:
        days = roll(returns, model)
        hits = days["loss"] > days["var_99"]
        per_year = hits.groupby(hits.index.year).sum()
        rows.append(
            {
                "model": model,
                **score(days),
                "after_a_breach_pct": round(float(hits.shift(-1)[hits].mean()) * 100, 1),
                "by_year": {int(y): int(per_year[y]) for y in (2008, 2020)},
            }
        )
        print(model, rows[-1]["breaches"], rows[-1]["tests"], "pass" if rows[-1]["passed"] else "FAIL")
    if not rows[0]["passed"]:
        print(f"The default risk model failed a test at p < {PASS}. Do not ship it.")
        return 1
    if not check:
        seen = returns.loc["2000":]
        report = {"models": rows, "worst": worst_windows(seen), "crises": crises(seen)}
        (ROOT / "research/risk_validation.json").write_text(json.dumps(report, indent=1) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main("--check" in sys.argv))
