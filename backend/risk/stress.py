"""What the worst stretches on record would do to today's holdings. No model, only replay."""

import numpy as np
import pandas as pd

CRISES = {
    "2008 crash": ("2008-09-12", "2008-10-27"),
    "Covid crash, 2020": ("2020-02-19", "2020-03-23"),
}


def worst_windows(returns: pd.Series, lengths=(1, 5, 21)) -> list[dict]:
    """The worst run of each length, with its dates."""
    growth = np.log1p(returns)
    out = []
    for n in lengths:
        if len(returns) < n:
            continue
        runs = growth.rolling(n).sum()
        end = int(np.nanargmin(runs.to_numpy()))
        out.append(
            {
                "days": n,
                "from": str(returns.index[end - n + 1].date()),
                "to": str(returns.index[end].date()),
                "return_pct": round(float(np.expm1(runs.iloc[end])) * 100, 2),
            }
        )
    return out


def crises(returns: pd.Series) -> list[dict]:
    """Named crises, for histories long enough to contain the whole of them."""
    out = []
    for name, (start, end) in CRISES.items():
        if returns.index[0] <= pd.Timestamp(start) and returns.index[-1] >= pd.Timestamp(end):
            run = returns.loc[start:end].iloc[1:]
            out.append({"name": name, "return_pct": round(float((1 + run).prod() - 1) * 100, 2)})
    return out
