import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { size } from '../src/lib/size.ts';

const days = ['recent', 'covid'].flatMap((s) =>
  JSON.parse(readFileSync(new URL(`../public/demo/days-${s}.json`, import.meta.url), 'utf8')),
);
const near = (a, b, within, what) => assert.ok(Math.abs(a - b) <= within, `${what}: ${a} vs ${b}`);
const plan = (d, equity) => size(d, equity, d.decision.decision, d.decision.balance);

test('matches every trade plan the backend recorded', () => {
  let trades = 0;
  for (const d of days) {
    const mine = plan(d, 100_000);
    const theirs = d.risk_plan;
    assert.equal(!!mine, theirs.tradeable, d.as_of);
    if (!mine) continue;
    trades++;
    near(mine.shares, theirs.shares, 0.002, `${d.as_of} shares`);
    near(mine.stop, theirs.stop_loss_price, 0.02, `${d.as_of} stop`);
    near(mine.target, theirs.take_profit_price, 0.02, `${d.as_of} target`);
    near(mine.loss, theirs.risk_amount, 0.5, `${d.as_of} loss`);
    near(mine.share, theirs.position_pct_of_equity, 0.02, `${d.as_of} share of equity`);
  }
  assert.equal(trades, 177);
});

test('five times the account buys five times the shares, with the same stop', () => {
  const d = days.find((x) => x.risk_plan.tradeable);
  const [small, large] = [plan(d, 100_000), plan(d, 500_000)];
  near(large.shares / small.shares, 5, 1e-9, 'shares');
  assert.equal(large.stop, small.stop);
});

test('a moved vote on a hold day gets a plan on the right side', () => {
  const d = days.find((x) => x.decision.decision === 'HOLD');
  const buy = size(d, 100_000, 'BUY', 0.5);
  const sell = size(d, 100_000, 'SELL', -0.5);
  assert.ok(buy.stop < d.price && buy.target > d.price);
  assert.ok(sell.stop > d.price && sell.target < d.price);
  assert.equal(size(d, 100_000, 'HOLD', 0.1), null);
});
