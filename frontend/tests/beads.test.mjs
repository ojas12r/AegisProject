import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { dayOn, read } from '../src/beads/days.ts';
import { ROWS, abacus, line, name, parade, pile } from '../src/beads/layouts.ts';
import { chapterTime } from '../src/beads/timeline.ts';
import { VOICES } from '../src/beads/voices.ts';

const file = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const load = (name) => JSON.parse(file(`../public/demo/${name}.json`));
const data = load('beads');
const days = read(data);
const risk = load('risk');
const walk = load('walk-forward');
const wide = { w: 16, narrow: false };
const tall = { w: 4.6, narrow: true };

test('the beads that break the forecast are the ones in the risk report', () => {
  const used = risk.models[0];
  const bell = risk.models.find((m) => m.model === 'normal');
  assert.equal(days.count, used.days);
  assert.equal(days.past.length, used.breaches);
  assert.equal(days.pastBell.length, bell.breaches);
  for (const [year, n] of Object.entries(used.by_year))
    assert.equal(days.past.filter((i) => days.year[i] === Number(year)).length, n, year);
  assert.equal(days.crash.length, used.by_year['2020']);
});

test('the abacus holds the days of the walk-forward, a quarter on each wire', () => {
  const tested = days.held.flatMap((h, i) => (h < 0 ? [] : [i]));
  assert.equal(tested.length, walk.equity_curve.length);
  assert.equal(walk.folds.length, ROWS);
  const iso = (i) => new Date(days.date[i]).toISOString().slice(0, 10);
  walk.folds.forEach((q, n) => assert.equal(iso(tested[n * 63]), q.start));
  const share = (100 * tested.filter((i) => days.held[i]).length) / tested.length;
  assert.ok(Math.abs(share - walk.aggregate.vote.exposure_pct) < 0.1, `${share}`);
});

test('the price drawn from the moves ends where the market did', () => {
  const first = days.held.findIndex((h) => h >= 0);
  const grew = days.price[first + 692] / days.price[first - 1];
  assert.ok(Math.abs(grew - 1 - walk.aggregate.vote.buy_hold_return / 100) < 0.01, `${grew}`);
});

test('the wall stands between the days inside the forecast and the days past it', () => {
  for (const f of [wide, tall])
    for (const fell of [days.used, days.bell]) {
      const p = pile(fell, f);
      fell.forEach((x, i) => assert.equal(p.x[i] < p.wall, x > 1, `day ${i}`));
    }
});

test('no two beads lie on each other in the name, the piles or the abacus', () => {
  for (const f of [wide, tall]) {
    const rest = pile(days.bell, f);
    for (const l of [name(days.count, f), pile(days.used, f), rest, abacus(days, rest, f)]) {
      const cell = 0.25;
      const grid = new Map();
      for (let i = 0; i < days.count; i++) {
        if (l.y[i] < -5) continue;
        const [cx, cy] = [Math.floor(l.x[i] / cell), Math.floor(l.y[i] / cell)];
        for (let a = -1; a < 2; a++)
          for (let b = -1; b < 2; b++)
            for (const j of grid.get(`${cx + a},${cy + b}`) ?? []) {
              const gap = Math.hypot(l.x[i] - l.x[j], l.y[i] - l.y[j]);
              assert.ok(gap > (l.r[i] + l.r[j]) * 0.99, `${i} and ${j}`);
            }
        const key = `${cx},${cy}`;
        grid.set(key, [...(grid.get(key) ?? []), i]);
      }
    }
  }
});

test('the name uses every bead and stays inside the window', () => {
  for (const f of [wide, tall]) {
    const n = name(days.count, f);
    for (let i = 0; i < days.count; i++)
      assert.ok(Math.abs(n.x[i]) < f.w / 2 && Math.abs(n.y[i]) < 5 && n.r[i] > 0);
  }
});

test('the crash lifts twelve beads and sinks the rest', () => {
  const rest = pile(days.used, wide);
  const p = parade(rest, days.crash, wide);
  for (let i = 0; i < days.count; i++)
    assert.equal(p.y[i] > rest.y[i] - 1, days.crash.includes(i), `day ${i}`);
});

test('a picked date finds its trading day, or the one before', () => {
  const iso = (i) => new Date(days.date[i]).toISOString().slice(0, 10);
  assert.equal(iso(dayOn(days, Date.parse('2020-03-23'))), '2020-03-23');
  assert.equal(iso(dayOn(days, Date.parse('2020-03-22'))), '2020-03-20');
  assert.equal(dayOn(days, Date.parse('1990-01-01')), 0);
  assert.equal(dayOn(days, Date.parse('2040-01-01')), days.count - 1);
});

test('time runs from left to right on the price line', () => {
  const l = line(days, wide);
  for (let i = 1; i < days.count; i++) assert.ok(l.x[i] > l.x[i - 1]);
});

test('the weights on the page are the ones the backend uses', () => {
  const weights = file('../../backend/agents/panel.py').match(/WEIGHTS = \{(.*?)\}/)[1];
  for (const [key, , weight] of VOICES)
    assert.equal(Number(weights.match(new RegExp(`"${key}": ([\\d.]+)`))[1]), weight, key);
});

test('the scroll finds its chapter', () => {
  assert.equal(chapterTime([0, 100, 400, 1000], 250), 1.5);
});
