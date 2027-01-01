import type { Decision, Limit } from './api';

/** Same limits as RiskConfig in backend/risk/risk_manager.py. */
const RISK = 0.01; // of equity, lost at the stop, at full conviction
const CVAR = 0.01; // of equity, lost on the worst one day in forty
const CAP = 0.25; // of equity in one position
const FLOOR = 30; // conviction below this sizes to nothing
const STOP = 2; // average daily ranges from entry to stop
const TARGET = 3;

/** Same values as Policy in backend/agents/policy.py. */
const ENTER = 0.5;
const EXIT = -0.25;

/** What the trading rule does with a vote. Long only, and slow to change its mind, to save costs. */
export const rule = (balance: number, extreme: boolean) => ({
  opens: !extreme && balance >= ENTER,
  keeps: !extreme && balance >= EXIT,
});

/**
 * Turns a vote strong enough to act on into a position. It runs in the page, so a new account size
 * or a moved vote is answered at once and works in the demo, which has no server.
 */
export function size(d: Decision, equity: number, balance: number) {
  const conviction =
    balance === d.decision.balance
      ? d.decision.conviction
      : Math.round(Math.min(1, Math.abs(balance) / 0.8) * 1000) / 10;
  if (!d.risk.available || conviction < FLOOR || !(equity > 0)) return null;

  // The recorded stop gives the exact range. On other days only the rounded percentage is known.
  const { entry_price: entry, stop_loss_price: stop } = d.risk_plan;
  const range =
    entry && stop
      ? Math.abs(entry - stop) / STOP
      : (d.price * (d.analysis.volatility.metrics?.atr_pct ?? 0)) / 100;
  if (!(range > 0)) return null;

  const risk = (equity * RISK * (conviction - FLOOR)) / (100 - FLOOR);
  const cvar = d.risk.long.es_975;
  const limits: [Limit, number][] = [
    ['stop', (risk / (range * STOP)) * d.price],
    ['cap', equity * CAP],
    ['cvar', cvar > 0 ? (equity * CVAR) / cvar : Infinity],
  ];
  const [limit, value] = limits.reduce((a, b) => (b[1] < a[1] ? b : a));
  const shares = value / d.price;
  return {
    shares,
    limit,
    entry: d.price,
    stop: d.price - range * STOP,
    target: d.price + range * TARGET,
    loss: shares * range * STOP,
    badDay: value * cvar,
    share: (value / equity) * 100,
  };
}
