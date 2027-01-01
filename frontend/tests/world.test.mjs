import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { landings } from '../src/world/arrows.ts';
import { daysSeen, eyeAt, votesSeen } from '../src/world/path.ts';
import { chapterTime } from '../src/world/timeline.ts';
import { VOICES } from '../src/world/voices.ts';
import { yearOf } from '../src/world/days.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const world = JSON.parse(read('../public/demo/world.json'));
const risk = JSON.parse(read('../public/demo/risk.json'));
const [used] = risk.models;

test('the arrows that come through are the breaches in the risk report', () => {
  assert.equal(world.depth.length, used.days);
  assert.equal(world.from, used.from);
  assert.equal(world.depth.filter((d) => d > 1).length, used.breaches);
  assert.equal(world.bell.length, risk.models.find((m) => m.model === 'normal').breaches);
});

test('a year of arrows matches the report for that year', () => {
  for (const year of ['2008', '2020']) {
    const [first, last] = yearOf(world, Number(year));
    const through = world.depth.slice(first, last + 1).filter((d) => d > 1).length;
    assert.equal(through, used.by_year[year], year);
  }
});

test('up days land on the sand and down days on the shield', () => {
  const all = landings(world.depth, new Set(world.bell));
  all.forEach((a, i) => {
    const [x, y, z] = a.at;
    if (world.depth[i] <= 0) assert.ok(a.kind === 0 && y === 0 && z > 0.2, `day ${i}`);
    else assert.ok(a.kind > 0 && Math.hypot(x, y - 1.02) < 1, `day ${i}`);
    assert.equal(a.kind === 2, world.depth[i] > 1, `day ${i}`);
  });
  const extra = all.filter((a) => a.kind === 3).length;
  const both = world.bell.filter((i) => world.depth[i] > 1).length;
  assert.equal(extra, world.bell.length - both);
});

test('the rings are as wide as the weights the backend uses', () => {
  const weights = read('../../backend/agents/panel.py').match(/WEIGHTS = \{(.*?)\}/)[1];
  for (const [key, , weight] of VOICES)
    assert.equal(Number(weights.match(new RegExp(`"${key}": ([\\d.]+)`))[1]), weight, key);
});

test('the scroll covers every day, and the camera stays above the sand', () => {
  assert.equal(daysSeen(2.14), 0);
  assert.equal(daysSeen(2.85), 1);
  assert.equal(votesSeen(1.74), 1);
  for (let t = 0; t <= 6; t += 0.01) assert.ok(eyeAt(t)[1] > 0.3, `at ${t}`);
  assert.equal(chapterTime([0, 100, 400, 1000], 250), 1.5);
});
