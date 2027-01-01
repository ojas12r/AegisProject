/** Where the camera is at each moment of the scroll, and what the scene is doing there. */
import { step, track, type Keys } from './timeline.ts';

type Point = readonly [x: number, y: number, z: number];
const EYE: Keys<Point> = [
  [0, [0, 0.66, 5.3]],
  [0.5, [-0.1, 0.8, 5.1]],
  [1.14, [-1.1, 1.2, 5.0]],
  [1.9, [-0.5, 1.05, 4.75]],
  [2.16, [4.5, 0.85, 3.3]],
  [2.86, [4.9, 1.0, 2.1]],
  [3.02, [3.4, 1.25, -1.9]],
  [3.16, [1.25, 1.2, -4.1]],
  [3.9, [0.55, 1.05, -3.7]],
  [4.26, [-8.6, 1.9, -13.2]],
  [4.86, [-8.1, 1.7, -12.8]],
  [5.2, [-6.8, 2.0, -12.9]],
];
const LOOK: Keys<Point> = [
  [0, [0, 0.84, 0]],
  [0.5, [0, 0.9, 0]],
  [1.14, [-0.72, 1.0, 0]],
  [1.9, [-0.72, 1.0, 0]],
  [2.16, [0, 1.25, 1.05]],
  [2.86, [0, 1.2, 0.8]],
  [3.02, [0.3, 1.1, 0]],
  [3.16, [0.95, 1.02, 0]],
  [3.9, [0.95, 1.02, 0]],
  [4.26, [-0.9, 1.6, -5.6]],
  [4.86, [-0.5, 1.6, -5.4]],
  [5.2, [-0.5, 7, 0]],
];
export const eyeAt = (t: number) => track(t, EYE);
export const lookAt = (t: number) => track(t, LOOK);

/** 0 in the bright haze, 1 under the arrows. */
export const dusk = (t: number) =>
  track(t, [
    [1.9, 0],
    [2.25, 1],
    [3.9, 1],
    [4.3, 0.55],
    [4.85, 0.55],
    [5.2, 1],
  ]);
/** How far the rings stand apart. */
export const apart = (t: number) => step(0.72, 1.14, t) * (1 - step(1.86, 2.06, t));
/** Part of the recorded stretch of votes that has passed. */
export const votesSeen = (t: number) => step(1.2, 1.74, t);
/** Part of the 5,860 days that has passed. Even, so a year always takes the same scroll. */
export const daysSeen = (t: number) => Math.min(1, Math.max(0, (t - 2.14) / 0.7));
/** Leaves only the arrows of one year lit. */
export const pick = (t: number) => step(3.36, 3.43, t) * (1 - step(3.58, 3.64, t));
/** The arrows that only the bell curve lets through. */
export const bell = (t: number) => step(3.66, 3.74, t) * (1 - step(3.95, 4.05, t));
/** The other shields standing up. */
export const wall = (t: number) => step(4.04, 4.4, t);
