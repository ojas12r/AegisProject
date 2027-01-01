/** Where every bead goes in each chapter. The window is always 10 units tall, with 0, 0 in the middle. */
import type { Days } from './days.ts';
import letters from './letters.json' with { type: 'json' };

export type Frame = { w: number; narrow: boolean };
export type Layout = { x: Float32Array; y: Float32Array; r: Float32Array };
export const TALL = 10;
export const ROWS = 11;
export const PER_ROW = 63;

const layout = (n: number): Layout => ({
  x: new Float32Array(n),
  y: new Float32Array(n),
  r: new Float32Array(n),
});
/** How much of its place a bead fills */
const FILL = 0.47;

/** The outlines of AEGIS as polygons, with the curves cut into short lines. */
function outlines() {
  const rings: [number, number][][] = [];
  for (const letter of letters.letters as [string, ...number[]][][])
    for (const [verb, ...p] of letter) {
      if (verb === 'M') rings.push([[p[0], p[1]]]);
      const ring = rings[rings.length - 1];
      const [x, y] = ring[ring.length - 1];
      if (verb === 'L') ring.push([p[0], p[1]]);
      if (verb === 'Q')
        for (let k = 1; k <= 8; k++) {
          const t = k / 8;
          const u = 1 - t;
          ring.push([
            u * u * x + 2 * u * t * p[0] + t * t * p[2],
            u * u * y + 2 * u * t * p[1] + t * t * p[3],
          ]);
        }
    }
  return rings;
}

/** The stretches of a horizontal line that are inside the letters. */
function inside(rings: [number, number][][], y: number): number[] {
  const cuts: number[] = [];
  for (const ring of rings)
    ring.forEach(([x1, y1], i) => {
      const [x2, y2] = ring[(i + 1) % ring.length];
      if (y1 > y !== y2 > y) cuts.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
    });
  return cuts.sort((a, b) => a - b);
}

/** Packs beads like a honeycomb inside the name. */
function pack(rings: [number, number][][], pitch: number): [number, number][] {
  const out: [number, number][] = [];
  const edge = pitch * 0.42;
  let row = 0;
  for (let y = edge; y < 0.7; y += pitch * 0.866, row++) {
    const cuts = inside(rings, y);
    for (let k = 0; k + 1 < cuts.length; k += 2) {
      const shift = (row % 2) * 0.5;
      const first = Math.ceil((cuts[k] + edge) / pitch - shift);
      for (let c = first; (c + shift) * pitch <= cuts[k + 1] - edge; c++)
        out.push([(c + shift) * pitch, y]);
    }
  }
  return out;
}

/** The largest beads that still leave a place in the name for every day. */
function fit(count: number) {
  const rings = outlines();
  let [low, high] = [0.005, 0.05];
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    if (pack(rings, middle).length >= count) low = middle;
    else high = middle;
  }
  // Nudge the size until there is a place for every bead and hardly any to spare.
  let spots = pack(rings, low);
  for (let pitch = low * 0.985; pitch < low * 1.01 && spots.length > count; pitch += low * 6e-5) {
    const tried = pack(rings, pitch);
    if (tried.length >= count && tried.length < spots.length) [spots, low] = [tried, pitch];
  }
  spots.sort((a, b) => a[0] - b[0]);
  return { spots, low };
}

let packed: { spots: [number, number][]; low: number } | undefined;

/** The name, written in all the days from left to right. On a tall window it runs down the page. */
export function name(count: number, f: Frame): Layout {
  const { spots, low } = (packed ??= fit(count));
  const out = layout(count);
  const high_ = 0.6875;
  const size = f.narrow
    ? Math.min((TALL * 0.7) / letters.width, (f.w * 0.72) / high_)
    : Math.min((f.w * 0.94) / letters.width, (TALL * 0.7) / high_);
  for (let i = 0; i < count; i++) {
    const [x, y] = spots[i];
    const [a, b] = [(x - letters.width / 2) * size, (y - high_ / 2) * size];
    out.x[i] = f.narrow ? b : a;
    out.y[i] = f.narrow ? 0.55 - a : b;
    out.r[i] = low * size * FILL;
  }
  return out;
}

export type Line = Layout & { xOf: (time: number) => number; yOf: (price: number) => number };
/** The price of the index: time from left to right, and equal steps up for equal percentages. */
export function line(days: Days, f: Frame): Line {
  const out = layout(days.count);
  const [first, last] = [days.date[0], days.date[days.count - 1]];
  const [low, high] = [Math.log(Math.min(...days.price)), Math.log(Math.max(...days.price))];
  const side = f.narrow ? 0.25 : 0.75;
  const xOf = (time: number) =>
    -f.w / 2 + side + ((time - first) / (last - first)) * (f.w - side * 2);
  const tall = f.narrow ? 4.4 : 6.2;
  const yOf = (price: number) => -3.9 + ((Math.log(price) - low) / (high - low)) * tall;
  for (let i = 0; i < days.count; i++) {
    out.x[i] = xOf(days.date[i]);
    out.y[i] = yOf(days.price[i]);
    out.r[i] = f.narrow ? 0.036 : 0.05;
  }
  return { ...out, xOf, yOf };
}

export type Pile = Layout & { wall: number; floor: number; level: Float32Array };
/**
 * The days stacked by how hard they fell against a forecast, the worst on the left. The forecast itself is the wall.
 * Days past it are drawn larger, because there are so few.
 */
export function pile(fell: number[], f: Frame): Pile {
  const count = fell.length;
  const out = layout(count);
  const level = new Float32Array(count);
  const worst = Math.max(...fell);
  const floor = -3.75;
  const zero = f.w * (f.narrow ? 0.3 : 0.2);
  const unit = (zero + f.w / 2 - (f.narrow ? 0.35 : 0.8)) / worst;
  const tallest = f.narrow ? 4.2 : 6;
  const stack = (pitch: number, keep: (x: number) => boolean) => {
    const tops = new Map<number, number>();
    let high = 0;
    for (let i = 0; i < count; i++) {
      if (!keep(fell[i])) continue;
      // Columns are counted from the wall, so none of them stands across it.
      const column = Math.floor(((1 - fell[i]) * unit) / pitch);
      const k = tops.get(column) ?? 0;
      tops.set(column, k + 1);
      high = Math.max(high, k + 1);
      level[i] = k;
      out.x[i] = zero - unit + (column + 0.5) * pitch;
      out.y[i] = floor + (k + 0.5) * pitch;
      out.r[i] = pitch * FILL;
    }
    return high * pitch;
  };
  let [low, high] = [0.01, 0.2];
  for (let i = 0; i < 20; i++) {
    const middle = (low + high) / 2;
    if (stack(middle, (x) => x <= 1) > tallest) high = middle;
    else low = middle;
  }
  stack(low, (x) => x <= 1);
  stack(low * (f.narrow ? 2 : 2.6), (x) => x > 1);
  return { ...out, wall: zero - unit, floor, level };
}

/** A few days in rows of large beads. The pile sinks to make room. */
export function parade(rest: Layout, chosen: number[], f: Frame): Layout {
  const out = {
    x: rest.x.slice(),
    y: rest.y.map((y) => y - (f.narrow ? 4.6 : 4.4)),
    r: rest.r.slice(),
  };
  const across = f.narrow ? 4 : chosen.length;
  const pitch = (f.w - (f.narrow ? 0.5 : 1.5)) / across;
  chosen.forEach((day, i) => {
    out.x[day] = ((i % across) - (across - 1) / 2) * pitch;
    out.y[day] = (f.narrow ? 0.9 : -0.35) - Math.floor(i / across) * (pitch + 0.75);
    out.r[day] = pitch * 0.4;
  });
  return out;
}

export type Frames = Layout & { rows: number[]; left: number; right: number };
/** The tested days on eleven wires, a quarter on each. Held days slide to the left and days in cash to the right. */
export function abacus(days: Days, rest: Layout, f: Frame): Frames {
  const out = { x: rest.x.slice(), y: new Float32Array(days.count), r: rest.r.slice() };
  const left = f.narrow ? -f.w / 2 + 0.25 : -f.w * 0.325;
  const right = f.narrow ? f.w / 2 - 0.25 : f.w * 0.3;
  const pitch = (right - left) / (PER_ROW * 1.14);
  const gap = 0.5;
  const top = f.narrow ? 0.6 : 0.95;
  const rows = Array.from({ length: ROWS }, (_, i) => top - i * gap);
  const first = days.held.findIndex((h) => h >= 0);
  const on = new Array(ROWS).fill(0);
  const off = new Array(ROWS).fill(0);
  for (let i = 0; i < days.count; i++) {
    if (days.held[i] < 0) {
      out.y[i] = -TALL * 0.5 - 1 - (i % 97) / 40; // they fall out of the picture
      continue;
    }
    const row = Math.min(ROWS - 1, Math.floor((i - first) / PER_ROW));
    out.x[i] = days.held[i] ? left + (on[row]++ + 0.5) * pitch : right - (off[row]++ + 0.5) * pitch;
    out.y[i] = rows[row];
    out.r[i] = pitch * 0.5;
  }
  return { ...out, rows, left, right };
}
