import type { Call, Decision } from './api';

/** Same limits as RiskConfig in backend/risk/risk_manager.py. */
const RISK = 0.01; // of equity, at full conviction
const CAP = 0.25; // of equity in one position
const FLOOR = 30; // conviction below this sizes to nothing
const STOP = 2; // average daily ranges from entry to stop
const TARGET = 3;

/**
 * Turns a verdict into a position. It runs in the page, so a new account size or a moved vote is
 * answered at once and works in the demo, which has no server.
 */
export function size(d: Decision, equity: number, call: Call, balance: number) {
  const conviction =
    balance === d.decision.balance
      ? d.decision.conviction
      : Math.round(Math.min(1, Math.abs(balance) / 0.8) * 1000) / 10;
  if (call === 'HOLD' || conviction < FLOOR || !(equity > 0)) return null;

  // The recorded stop gives the exact range. On a hold day only the rounded percentage is known.
  const { entry_price: entry, stop_loss_price: stop } = d.risk_plan;
  const range =
    entry && stop
      ? Math.abs(entry - stop) / STOP
      : (d.price * (d.analysis.volatility.metrics?.atr_pct ?? 0)) / 100;
  if (!(range > 0)) return null;

  const risk = (equity * RISK * (conviction - FLOOR)) / (100 - FLOOR);
  const shares = Math.min(risk / (range * STOP), (equity * CAP) / d.price);
  const side = call === 'BUY' ? 1 : -1;
  return {
    shares,
    entry: d.price,
    stop: d.price - side * range * STOP,
    target: d.price + side * range * TARGET,
    loss: shares * range * STOP,
    share: ((shares * d.price) / equity) * 100,
  };
}
