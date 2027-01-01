/** Joins the page to the scene: scroll in, words, labels and the reading out. */
import Lenis from 'lenis';
import { chapterTime, clamp, step } from '@/world/timeline';
import { yearOf } from '@/world/days';
import type { Data, Spot, World as Scene } from '@/world/World';

const MONTH = new Intl.DateTimeFormat('en-GB', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const DAY = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const CALL = { BUY: 'Buy', SELL: 'Sell', HOLD: 'Hold' };

export async function start(root: HTMLElement, onReady: () => void): Promise<() => void> {
  const page = document.documentElement;
  const all = (name: string) => [...root.querySelectorAll<HTMLElement>(`[data-${name}]`)];
  const [load, main, side] = ['load', 'main', 'side'].map((name) => all(name)[0]);
  const chapters = all('chapter');
  const rings = all('ring');
  const held = all('held');
  const beats = all('from').map((el) => ({
    el,
    from: Number(el.dataset.from),
    to: Number(el.dataset.to),
    shown: false,
  }));

  const [{ World }, data] = await Promise.all([
    import('@/world/World'),
    fetch('/demo/world.json').then((r) => r.json() as Promise<Data>),
  ]);
  const first = Date.parse(data.from);
  let sum = 0;
  const dates = data.gaps.map((gap) => first + (sum += gap) * 864e5);
  let through = 0;
  const broke = data.depth.map((d) => (through += d > 1 ? 1 : 0));

  const [start2020, end2020] = yearOf(data, 2020);
  const ofYear = data.depth.slice(start2020, end2020 + 1).filter((d) => d > 1).length;

  let said = '';
  const say = (a: string, b: string, call = '') => {
    if (said === a + b) return;
    said = a + b;
    main.textContent = a;
    side.textContent = b;
    main.dataset.call = call;
  };
  const point = (els: HTMLElement[], spots: Spot[]) =>
    els.forEach((el, i) => {
      const s = spots[Number(el.dataset.at ?? i)];
      el.hidden = !s;
      if (!s) return;
      el.style.transform = `translate(${s.toX.toFixed(1)}px, ${s.toY.toFixed(1)}px)`;
      const [dx, dy] = [s.x - s.toX, s.y - s.toY];
      el.style.setProperty('--long', `${Math.hypot(dx, dy).toFixed(1)}px`);
      el.style.setProperty('--turn', `${Math.atan2(dy, dx).toFixed(3)}rad`);
    });

  const world: Scene = new World({
    canvas: root.querySelector('canvas')!,
    data,
    onLoad: (part) =>
      (load.textContent = Math.round(data.depth.length * part).toLocaleString('en-IN')),
    onFrame({ time, vote, day, rings: spots, held: tops }) {
      page.classList.toggle('named', time > 0.8);
      page.classList.toggle('landed', time > 5.04);
      for (const b of beats) {
        const now = time > b.from && time < b.to;
        if (now !== b.shown) {
          b.shown = now;
          b.el.classList.toggle('on', now);
        }
        if (!now) continue;
        const k = clamp((time - b.from) / (b.to - b.from));
        b.el.style.setProperty('--in', b.from < 0 ? '1' : step(0, 0.3, k).toFixed(3));
        b.el.style.setProperty('--out', step(0.88, 1, k).toFixed(3));
      }
      const v = data.votes[vote];
      point(rings, spots);
      point(held, tops);
      if (spots.length)
        rings.forEach((el) => {
          const lean = v.stance[el.dataset.ring!];
          const word =
            lean === undefined ? 'no news' : lean > 0.2 ? 'buy' : lean < -0.2 ? 'sell' : 'hold';
          const slot = el.lastElementChild!;
          if (slot.textContent !== word) slot.textContent = word;
        });
      if (time < 1.1) say('', '');
      else if (time < 2.06) say(DAY.format(Date.parse(v.date)), CALL[v.call], v.call);
      else if (time < 3.05)
        say(
          MONTH.format(dates[day]),
          broke[day] ? `${broke[day]} came through` : 'None came through yet',
        );
      else if (time > 3.37 && time < 3.65) say(`${ofYear} came through`, 'in 2020');
      else if (time > 3.65 && time < 3.98)
        say(`${data.bell.length} came through`, 'with a bell curve');
      else if (time < 4.1)
        say(`${through} came through`, `of ${data.depth.length.toLocaleString('en-IN')} days`);
      else
        say(
          `${Math.round(data.invested)}% invested`,
          `${100 - Math.round(data.invested)}% in cash, to stay under the limit`,
        );
    },
  });
  await world.ready();
  page.classList.add('live');

  const lenis = new Lenis({ lerp: 0.1, anchors: true });
  let tops: number[] = [];
  const scroll = () => world.seek(chapterTime(tops, scrollY));
  const measure = () => {
    tops = chapters.map((c) => c.offsetTop);
    tops.push(Math.max(tops[tops.length - 1] + 1, page.scrollHeight - innerHeight));
    scroll();
  };
  let frame = requestAnimationFrame(function run(now) {
    lenis.raf(now);
    frame = requestAnimationFrame(run);
  });
  const watch = new ResizeObserver(measure);
  watch.observe(document.body);
  addEventListener('scroll', scroll, { passive: true });
  measure();
  onReady();

  return () => {
    cancelAnimationFrame(frame);
    watch.disconnect();
    removeEventListener('scroll', scroll);
    lenis.destroy();
    world.dispose();
    page.classList.remove('live', 'named', 'landed');
  };
}
