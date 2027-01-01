import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { rule, size } from '../src/lib/size.ts';

const days = ['recent', 'covid'].flatMap((s) =>
  JSON.parse(readFileSync(new URL(`../public/demo/days-${s}.json`, import.meta.url), 'utf8')),
);
const near = (a, b, within, what) => assert.ok(Math.abs(a - b) <= within, `${what}: ${a} vs ${b}`);
const extreme = (d) => d.decision.regime === 'EXTREME_VOLATILITY';
const plan = (d, equity) =>
  rule(d.decision.balance, extreme(d)).opens ? size(d, equity, d.decision.balance) : null;

test('the page and the backend agree on when to open and when to keep a position', () => {
  for (const d of days) {
    const mine = rule(d.decision.balance, extreme(d));
    assert.equal(mine.opens, d.action.if_none === 'long', d.as_of);
    assert.equal(mine.keeps, d.action.if_long === 'long', d.as_of);
  }
});

test('matches every trade plan the backend recorded', () => {
  let trades = 0;
  for (const d of days) {
    const mine = plan(d, 100_000);
    const theirs = d.risk_plan;
    assert.equal(!!mine, theirs.tradeable, d.as_of);
    if (!mine) continue;
    trades++;
    assert.equal(mine.limit, theirs.limited_by, d.as_of);
    near(mine.shares, theirs.shares, 0.002, `${d.as_of} shares`);
    near(mine.stop, theirs.stop_loss_price, 0.02, `${d.as_of} stop`);
    near(mine.target, theirs.take_profit_price, 0.02, `${d.as_of} target`);
    near(mine.loss, theirs.risk_amount, 0.5, `${d.as_of} loss`);
    near(mine.badDay, theirs.cvar_amount, 0.5, `${d.as_of} bad day`);
    near(mine.share, theirs.position_pct_of_equity, 0.02, `${d.as_of} share of equity`);
  }
  assert.equal(trades, 39);
});

test('five times the account buys five times the shares, with the same stop', () => {
  const d = days.find((x) => x.risk_plan.tradeable);
  const [small, large] = [plan(d, 100_000), plan(d, 500_000)];
  near(large.shares / small.shares, 5, 1e-9, 'shares');
  assert.equal(large.stop, small.stop);
});

test('a moved vote on a quiet day gets a plan, and a wild market shrinks it', () => {
  const d = days.find((x) => x.decision.decision === 'HOLD' && x.risk.available);
  const calm = size(d, 100_000, 0.8);
  assert.ok(calm.stop < d.price && calm.target > d.price);
  const wild = { ...d, risk: { ...d.risk, long: { ...d.risk.long, es_975: 0.2 } } };
  assert.equal(size(wild, 100_000, 0.8).limit, 'cvar');
  near(size(wild, 100_000, 0.8).badDay, 1000, 1e-6, 'bad day');
});

test('without a risk measure there is no plan', () => {
  const d = { ...days[0], risk: { available: false, reason: 'short history' } };
  assert.equal(size(d, 100_000, 0.8), null);
});
