"""What a trade costs, in basis points (hundredths of a percent) of the amount traded.

Indian rates from 1 April 2026: securities transaction tax and stamp duty by segment, NSE transaction charge and
SEBI fee, with 18% GST on the last two. Brokerage is left out because it depends on the broker.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class Costs:
    buy: float
    sell: float
    slippage: float = 0.0  # already included in buy and sell, kept to explain them

    @classmethod
    def flat(cls, commission: float, slippage: float) -> "Costs":
        return cls(commission + slippage, commission + slippage, slippage)


def _india(tax_buy, tax_sell, stamp_buy, exchange, slippage=5.0) -> Costs:
    fees = (exchange + 0.01) * 1.18
    return Costs(tax_buy + stamp_buy + fees + slippage, tax_sell + fees + slippage, slippage)


SCHEDULES = {
    "delivery": _india(10, 10, 1.5, 0.307),  # shares held overnight
    "futures": _india(0, 5, 0.2, 0.183),  # the only way to stay short overnight
}


def resolve(instrument: str, commission: float, slippage: float) -> Costs:
    return SCHEDULES.get(instrument) or Costs.flat(commission, slippage)
