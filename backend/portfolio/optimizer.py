"""The long-only mix of stocks with the smallest CVaR, found exactly.

Rockafellar and Uryasev (2000) turn this into a linear program, so the answer is the true optimum and not the best
guess of a search.
"""

import numpy as np
from scipy import sparse as sp
from scipy.optimize import linprog


def min_cvar(returns: np.ndarray, cap: float, level: float = 0.025) -> np.ndarray:
    """returns: one row per day, one column per stock. cap: the most any stock may hold."""
    days, n = returns.shape
    cap = max(cap, 1 / n)
    # Variables: the weights, VaR, and how far each day's loss goes past VaR.
    goal = np.concatenate([np.zeros(n), [1.0], np.full(days, 1 / (level * days))])
    past_var = sp.hstack([sp.csr_matrix(-returns), -np.ones((days, 1)), -sp.eye(days)]).tocsr()
    invested = np.concatenate([np.ones(n), np.zeros(1 + days)])[None]
    bounds = [(0, cap)] * n + [(None, None)] + [(0, None)] * days
    answer = linprog(goal, past_var, np.zeros(days), invested, [1.0], bounds, method="highs")
    if not answer.success:
        raise RuntimeError(f"The optimiser did not finish: {answer.message}")
    w = np.clip(answer.x[:n], 0, None)
    return w / w.sum()
