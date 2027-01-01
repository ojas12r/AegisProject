/** Moves every bead from one chapter to the next. Scroll sets the time, so scrolling back undoes it exactly. */
import { read, type Data, type Days } from './days.ts';
import { Painter } from './draw.ts';
import {
  TALL,
  abacus,
  line,
  name,
  parade,
  pile,
  type Frame,
  type Frames,
  type Layout,
  type Line,
  type Pile,
} from './layouts.ts';
import { clamp, step } from './timeline.ts';

/** When each change starts and ends, in chapters. */
export const WHEN = {
  zoom: [0.42, 1.1],
  line: [1.78, 2.32],
  pile: [2.8, 3.24],
  crash: [3.46, 3.53],
  calm: [3.64, 3.7],
  bell: [3.73, 3.8],
  abacus: [4.0, 4.42],
} as const;

type Colour = readonly [number, number, number];
const INK: Colour = [26, 28, 38];
const HOT: Colour = [255, 66, 24];
const PEARL: Colour = [236, 237, 232];
const OWN: Colour = [255, 200, 20];
const GROUND: Colour = [0.86, 0.875, 0.88];
const ALARM: Colour = [0.98, 0.26, 0.1];

export type Spot = { x: number; y: number; r: number };
export type Report = {
  time: number;
  /** The bead being followed, and the one under the pointer, in page pixels */
  followed: Spot;
  pointed: (Spot & { day: number }) | null;
  crash: Spot[];
  rows: Spot[];
  wall: { x: number; top: number; bottom: number };
  line: { years: { year: number; x: number }[]; bottom: number };
};
type Options = { canvas: HTMLCanvasElement; data: Data; onFrame: (r: Report) => void };

/** Seconds for the beads to drop into the name when the page opens */
const BORN = 2.1;

const part = (t: number, [from, to]: readonly [number, number]) => clamp((t - from) / (to - from));
const smooth = (x: number) => x * x * (3 - 2 * x);

export class Beads {
  readonly days: Days;
  follow: number;
  private painter: Painter;
  private spots: Float32Array;
  private tints: Uint8Array;
  private order: number[] = [];
  private delay: Float32Array;
  private time = 0;
  private goal = 0;
  private f: Frame = { w: 16, narrow: false };
  private at!: { name: Layout; line: Line; pile: Pile; crash: Layout; bell: Pile; abacus: Frames };
  private width = 1;
  private height = 1;
  private pointer: [number, number] | null = null;
  private lean: [number, number] = [0, 0];
  private push: Float32Array;
  private pushed = false;
  private frame = 0;
  private last = 0;
  private dirty = true;
  private born = 0;
  private sets: { past: Set<number>; bell: Set<number>; crash: Set<number> };

  constructor(private o: Options) {
    const days = (this.days = read(o.data));
    this.painter = new Painter(o.canvas, days.count);
    this.spots = new Float32Array(days.count * 4);
    this.tints = new Uint8Array(days.count * 4);
    this.push = new Float32Array(days.count * 4);
    this.delay = Float32Array.from({ length: days.count }, (_, i) => (i * 0.6180339887) % 1);
    this.sets = {
      past: new Set(days.past),
      bell: new Set(days.pastBell),
      crash: new Set(days.crash),
    };
    this.follow = o.data.one.day;
    this.pick(this.follow);
    this.resize();
    addEventListener('resize', this.resize);
    addEventListener('pointermove', this.point, { passive: true });
    addEventListener('pointerdown', this.tap, { passive: true });
    document.documentElement.addEventListener('pointerleave', this.leave);
    document.addEventListener('visibilitychange', this.wake);
  }

  /** The bead to follow is drawn last, over the rest. */
  pick(day: number) {
    this.follow = day;
    const { past, bell } = this.sets;
    const top = (i: number) => (i === day ? 2 : past.has(i) || bell.has(i) ? 1 : 0);
    this.order = Array.from(this.days.used.keys()).sort((a, b) => top(a) - top(b) || a - b);
    this.dirty = true;
  }

  resize = () => {
    const { clientWidth, clientHeight } = this.o.canvas;
    this.width = clientWidth || innerWidth;
    this.height = clientHeight || innerHeight;
    const aspect = this.width / this.height;
    const f = (this.f = { w: TALL * aspect, narrow: aspect < 0.9 });
    this.painter.resize(this.width, this.height, Math.min(devicePixelRatio, 2));
    const { days } = this;
    const fell = pile(days.used, f);
    const bell = pile(days.bell, f);
    this.at = {
      name: name(days.count, f),
      line: line(days, f),
      pile: fell,
      crash: parade(fell, days.crash, f),
      bell,
      abacus: abacus(days, bell, f),
    };
    this.dirty = true;
  };

  private point = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    this.pointer = [e.clientX, e.clientY];
    this.dirty = true;
  };
  /** On a touch screen a tap points at a bead. */
  private tap = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') return;
    this.pointer = [e.clientX, e.clientY];
    this.dirty = true;
  };
  private leave = () => {
    this.pointer = null;
    this.dirty = true;
  };
  seek(time: number) {
    this.goal = time;
  }
  wake = () => {
    if (document.hidden) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    } else if (!this.frame) {
      this.last = performance.now();
      this.frame = requestAnimationFrame(this.tick);
    }
  };
  private tick = (now: number) => {
    this.frame = requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.born = Math.min(BORN, this.born + dt);
    this.last = now;
    const before = this.time;
    this.time += (this.goal - this.time) * (1 - Math.exp(-dt * 8));
    if (Math.abs(this.goal - this.time) < 1e-5) this.time = this.goal;
    const aim = this.pointer
      ? [(this.pointer[0] / this.width) * 2 - 1, 1 - (this.pointer[1] / this.height) * 2]
      : [0, 0];
    const ease = 1 - Math.exp(-dt * 4);
    const moved = Math.hypot(aim[0] - this.lean[0], aim[1] - this.lean[1]) > 0.002;
    this.lean[0] += (aim[0] - this.lean[0]) * ease;
    this.lean[1] += (aim[1] - this.lean[1]) * ease;
    // Nothing moves on its own, so a page at rest costs nothing.
    if (before === this.time && !moved && !this.pushed && !this.dirty && this.born === BORN) return;
    this.dirty = false;
    this.draw(dt);
  };
  pose(time: number) {
    cancelAnimationFrame(this.frame);
    this.frame = -1;
    this.born = BORN;
    this.time = this.goal = time;
    this.draw(0);
  }

  /** From one layout to another, each bead in its own time, thrown a little off the wall on the way. */
  private between(
    a: Layout,
    b: Layout,
    i: number,
    p: number,
    late: number,
    lift: number,
    fall: number,
    out: number[],
  ) {
    const k = clamp(p * 1.55 - late * 0.55);
    const e = smooth(k);
    const across = fall ? 1 - (1 - e) ** 2 : e;
    const down = fall ? e * e : e;
    out[0] = a.x[i] + (b.x[i] - a.x[i]) * across;
    out[1] = a.y[i] + (b.y[i] - a.y[i]) * down;
    out[2] = Math.sin(Math.PI * e) * lift * (0.35 + this.delay[i]);
    out[3] = a.r[i] + (b.r[i] - a.r[i]) * e;
  }

  private place(i: number, t: number, out: number[]) {
    const { at, delay, days } = this;
    const own = delay[i];
    const along = i / days.count;
    if (t < WHEN.line[0]) this.zoom(i, smooth(part(t, WHEN.zoom)), out);
    else if (t < WHEN.pile[0]) {
      const p = part(t, WHEN.line);
      this.zoom(i, 1, out);
      const [x, y, , r] = out;
      // The rest wait just outside the window.
      const far = Math.hypot(x, y);
      const near = i === this.o.data.one.day ? 1 : Math.min(1, (this.f.w * 0.75 + 3) / far);
      const from = {
        x: x * near,
        y: y * near,
        r: i === this.o.data.one.day ? r : at.line.r[i] * 3,
      };
      const e = smooth(clamp(p * 1.5 - along * 0.3 - own * 0.2));
      out[0] = from.x + (at.line.x[i] - from.x) * e;
      out[1] = from.y + (at.line.y[i] - from.y) * e;
      out[2] = Math.sin(Math.PI * e) * 2.4 * own;
      out[3] = from.r * (at.line.r[i] / from.r) ** e;
    } else if (t < WHEN.crash[0]) {
      const late = clamp(at.pile.level[i] / 90) * 0.6 + own * 0.4;
      this.between(at.line, at.pile, i, part(t, WHEN.pile), late, 2.2, 1, out);
    } else if (t < WHEN.calm[0])
      this.between(at.pile, at.crash, i, part(t, WHEN.crash), own, 2.5, 0, out);
    else if (t < WHEN.bell[0])
      this.between(at.crash, at.pile, i, part(t, WHEN.calm), own, 2.5, 0, out);
    else if (t < WHEN.abacus[0])
      this.between(at.pile, at.bell, i, part(t, WHEN.bell), own, 0.9, 0, out);
    else {
      const late = days.held[i] < 0 ? own * 0.6 : 0.2 + own * 0.8;
      this.between(at.bell, at.abacus, i, part(t, WHEN.abacus), late, 1.6, 0, out);
    }
    if (i === this.follow && i !== this.o.data.one.day && t < WHEN.line[0]) return;
    if (i === this.follow && t > WHEN.line[0])
      out[3] = Math.max(out[3], this.f.narrow ? 0.13 : 0.15);
  }

  /** Into the name until one bead fills the window. Its neighbours move aside to leave it alone. */
  private zoom(i: number, e: number, out: number[]) {
    const { name: a } = this.at;
    const day = this.o.data.one.day;
    const { narrow, w } = this.f;
    const size = narrow ? Math.min(w * 0.4, 1.95) : Math.min(3.35, w * 0.235);
    const grow = (size / a.r[day]) ** e;
    const aside = 1 + 1.6 * e;
    const x = a.x[day] + ((narrow ? 0 : -w * 0.5 + 4.6) - a.x[day]) * smooth(clamp(e * 1.25));
    const y = a.y[day] + ((narrow ? 1.9 : -0.1) - a.y[day]) * smooth(clamp(e * 1.25));
    out[0] = x + (a.x[i] - a.x[day]) * grow * aside;
    out[1] = y + (a.y[i] - a.y[day]) * grow * aside;
    out[2] = 0;
    out[3] = a.r[i] * grow;
  }

  private draw(dt: number) {
    const t = this.time;
    const { spots, tints, push, days, sets, follow, painter } = this;
    const unit = this.height / TALL;
    const alarm = step(WHEN.crash[0], WHEN.crash[1], t) * (1 - step(WHEN.calm[0], WHEN.calm[1], t));
    const sorted = step(WHEN.pile[0] + 0.1, WHEN.pile[1], t);
    const bell = step(WHEN.bell[0], WHEN.bell[1], t);
    const tested = step(WHEN.abacus[0], WHEN.abacus[1], t);
    const away = this.pointer && [
      (this.pointer[0] - this.width / 2) / unit,
      (this.height / 2 - this.pointer[1]) / unit,
    ];
    const playing = t < WHEN.zoom[0] && dt > 0;
    this.pushed = false;
    const out = [0, 0, 0, 0];
    const c = [0, 0, 0];
    const mix = (to: Colour, k: number) => {
      for (let n = 0; n < 3; n++) c[n] += (to[n] - c[n]) * k;
    };
    let found = -1;
    let best = Infinity;
    for (let n = 0; n < days.count; n++) {
      const i = this.order[n];
      this.place(i, t, out);
      // In the name, beads roll away from the pointer and back.
      if (playing || push[i * 4] || push[i * 4 + 1]) {
        const k = i * 4;
        let [fx, fy] = [-push[k] * 60, -push[k + 1] * 60];
        if (playing && away) {
          const [dx, dy] = [out[0] + push[k] - away[0], out[1] + push[k + 1] - away[1]];
          const d = Math.hypot(dx, dy) + 1e-4;
          if (d < 0.75) {
            const force = ((0.75 - d) / 0.75) * 70;
            fx += (dx / d) * force;
            fy += (dy / d) * force;
          }
        }
        const drag = Math.exp(-dt * 9);
        push[k + 2] = (push[k + 2] + fx * dt) * drag;
        push[k + 3] = (push[k + 3] + fy * dt) * drag;
        push[k] += push[k + 2] * dt;
        push[k + 1] += push[k + 3] * dt;
        if (Math.abs(push[k]) + Math.abs(push[k + 1]) + Math.abs(push[k + 2]) < 1e-3)
          push.fill(0, k, k + 4);
        else this.pushed = true;
        out[0] += push[k];
        out[1] += push[k + 1];
        out[2] += Math.hypot(push[k], push[k + 1]) * 0.8;
      }
      if (this.born < BORN && t < WHEN.zoom[1]) {
        const k = clamp(this.born * 1.15 - (i / days.count) * 0.8 - this.delay[i] * 0.45);
        const bounce = k < 0.72 ? 1 - (k / 0.72) ** 2 : 0.035 * (1 - ((k - 0.86) / 0.14) ** 2);
        out[1] += bounce * (TALL + 1);
      }
      spots.set(out, n * 4);

      [c[0], c[1], c[2]] = INK;
      const over = sets.past.has(i);
      if (days.used[i] < 0) mix(PEARL, sorted);
      if (over) mix(HOT, 1 - bell);
      if (sets.bell.has(i)) mix(HOT, bell);
      if (alarm) mix(sets.crash.has(i) ? PEARL : INK, alarm);
      if (tested && days.held[i] >= 0) mix(days.held[i] ? INK : PEARL, tested);
      if (i === follow && t > WHEN.line[0]) mix(OWN, step(WHEN.line[0], WHEN.line[1], t));
      const k = n * 4;
      tints[k] = c[0];
      tints[k + 1] = c[1];
      tints[k + 2] = c[2];
      tints[k + 3] = 255;
      if (away && t > WHEN.line[1]) {
        const d = Math.hypot(out[0] - away[0], out[1] - away[1]);
        if (d < Math.max(out[3], 0.14) && d <= best) [best, found] = [d, n];
      }
    }
    const ground = GROUND.map((g, n) => g + (ALARM[n] - g) * alarm);
    painter.draw(spots, tints, ground, this.lean);

    const page = (n: number): Spot => ({
      x: this.width / 2 + spots[n * 4] * unit,
      y: this.height / 2 - spots[n * 4 + 1] * unit,
      r: spots[n * 4 + 3] * unit,
    });
    const put = (x: number, y: number) => ({
      x: this.width / 2 + x * unit,
      y: this.height / 2 - y * unit,
      r: 0,
    });
    const { line: l, pile: a, bell: b, abacus: q } = this.at;
    const wall = a.wall + (b.wall - a.wall) * bell;
    const years = [];
    for (let year = this.f.narrow ? 2005 : 2002; year <= 2022; year += this.f.narrow ? 5 : 4)
      years.push({ year, x: put(l.xOf(Date.UTC(year, 0, 1)), 0).x });
    this.o.onFrame({
      time: t,
      followed: page(days.count - 1),
      pointed: found < 0 ? null : { ...page(found), day: this.order[found] },
      crash: alarm > 0.9 ? days.crash.map((i) => page(this.order.indexOf(i))) : [],
      rows: tested > 0.9 ? q.rows.flatMap((y) => [put(q.left, y), put(q.right, y)]) : [],
      wall: { x: put(wall, 0).x, top: put(0, a.floor + 5.2).y, bottom: put(0, a.floor).y },
      line: { years, bottom: put(0, -4.25).y },
    });
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.frame = -1;
    removeEventListener('resize', this.resize);
    removeEventListener('pointermove', this.point);
    removeEventListener('pointerdown', this.tap);
    document.documentElement.removeEventListener('pointerleave', this.leave);
    document.removeEventListener('visibilitychange', this.wake);
    this.painter.dispose();
  }
}
