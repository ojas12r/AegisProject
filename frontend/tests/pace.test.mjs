import assert from 'node:assert/strict';
import test from 'node:test';
import { Pace } from '../src/world/pace.ts';

/** Runs frames until the quality stops changing. `cost` gives the milliseconds of work at each level. */
const settle = (start, cost, screen = 1000 / 60) => {
  const pace = new Pace(start, cost.length - 1);
  for (let i = 0; i < 2000; i++) {
    // A screen shows a frame only on its next refresh, so 17 ms of work takes 33 ms.
    const ms = Math.ceil(cost[pace.level] / screen - 1e-9) * screen;
    pace.frame(ms / 1000);
  }
  return pace.level;
};

test('a fast machine keeps the quality it started with', () => {
  assert.equal(settle(0, [9, 7, 5, 4, 3]), 0);
});

test('it goes past a step that the screen hides', () => {
  // Levels 2 and 3 both take two refreshes, and only level 4 fits in one.
  assert.equal(settle(2, [60, 45, 32, 20, 14]), 4);
});

test('when nothing helps, it goes back to where it started', () => {
  assert.equal(settle(2, [33, 33, 33, 33, 33]), 2);
});

test('a pause, such as another tab, is not a slow frame', () => {
  const pace = new Pace(0, 4);
  for (let i = 0; i < 500; i++) pace.frame(0.1);
  assert.equal(pace.level, 0);
});
