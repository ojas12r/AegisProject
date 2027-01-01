"""When to trade on a vote, and when to sit still.

A plain verdict flips whenever the vote crosses one line, and every flip pays costs. This rule needs a clear vote
to open a position, then keeps it until the vote has really turned. scripts/choose_policy.py picked the two numbers
on 2012 to 2020 only. Nothing after 14 August 2020 was used to choose them.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class Policy:
    enter: float = 0.5  # net vote needed to open a position
    exit: float = -0.25  # the position is closed once the vote on its side falls below this
    allow_short: bool = False

    def step(self, held: int, balance: float, extreme: bool = False) -> int:
        """The position to hold after today's close: 1 long, -1 short, 0 none."""
        if extreme:
            return 0
        if not self.allow_short:
            held = max(held, 0)
        if balance >= self.enter:
            return 1
        if balance <= -self.enter:
            return -1 if self.allow_short else 0
        return held if held and held * balance >= self.exit else 0

    def path(self, balances, extreme=None) -> list[int]:
        held, out = 0, []
        for i, b in enumerate(balances):
            held = self.step(held, float(b), bool(extreme[i]) if extreme is not None else False)
            out.append(held)
        return out

    def advice(self, balance: float, extreme: bool = False) -> dict:
        """What to do today, for someone who already holds the stock and for someone who does not."""
        words = {1: "long", -1: "short", 0: "none"}
        return {
            "if_none": words[self.step(0, balance, extreme)],
            "if_long": words[self.step(1, balance, extreme)],
            "if_short": words[self.step(-1, balance, extreme)],
        }
