/** Joins the page to the beads: scroll in, and words, labels and dates out. */
import Lenis from 'lenis';
import { Beads, type Spot } from '@/beads/Beads';
import { dayOn, type Data } from '@/beads/days';
import { chapterTime, clamp, step } from '@/beads/timeline';
import { signed } from '@/lib/api';

const DATE = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export async function start(root: HTMLElement): Promise<() => void> {
  const page = document.documentElement;
  const all = (name: string) => [...root.querySelectorAll<HTMLElement>(`[data-${name}]`)];
  const [followed, pointed, wall, head] = ['followed', 'pointed', 'wall', 'head'].map(
    (name) => all(name)[0],
  );
  const [chapters, years, crash, rows] = ['chapter', 'year', 'crash', 'row'].map(all);
  const input = root.querySelector<HTMLInputElement>('[data-day]')!;
  const beats = all('from').map((el) => ({
    el,
    from: Number(el.dataset.from),
    to: Number(el.dataset.to),
    shown: false,
  }));
  const data: Data = await fetch('/demo/beads.json').then((r) => {
    if (!r.ok) throw new Error(`The days did not load (${r.status})`);
    return r.json();
  });

  const put = (el: HTMLElement, s: Spot | null | undefined, lift = 0) => {
    el.hidden = !s;
    if (s) el.style.transform = `translate(${s.x.toFixed(1)}px, ${(s.y + lift).toFixed(1)}px)`;
  };
  /** A note beside a bead, kept inside the window. */
  const note = (el: HTMLElement, s: Spot | null, day: number) => {
    if (!s || s.y < 0 || s.y > innerHeight) return put(el, null);
    if (el.dataset.is !== String(day)) {
      el.dataset.is = String(day);
      el.children[0].textContent = DATE.format(beads.days.date[day]);
      const close = beads.days.used[day] > 0.7;
      el.children[1].textContent =
        signed(data.move[day] / 100, 1) +
        (close ? `, forecast ${signed(-data.limit[day] / 100, 1)}` : '');
    }
    put(el, s, -s.r - 10);
    el.dataset.side = s.x > innerWidth - 190 ? 'left' : s.x < 130 ? 'right' : '';
  };

  const beads: Beads = new Beads({
    canvas: root.querySelector('canvas')!,
    data,
    onFrame(r) {
      const t = r.time;
      page.classList.toggle('named', t > 0.5);
      page.classList.toggle('landed', t > 5);
      for (const b of beats) {
        const now = t > b.from && t < b.to;
        if (now !== b.shown) {
          b.shown = now;
          b.el.classList.toggle('on', now);
        }
        if (!now) continue;
        const k = clamp((t - b.from) / (b.to - b.from));
        b.el.style.setProperty('--in', b.from < 0 ? '1' : step(0, 0.3, k).toFixed(3));
        b.el.style.setProperty('--out', b.to > 5 ? '0' : step(0.88, 1, k).toFixed(3));
      }
      const quiet = (t > 3.44 && t < 3.72) || t < 2.3 || t > 4.95;
      note(followed, quiet || (t > 4 && t < 4.42) ? null : r.followed, beads.follow);
      const same = r.pointed?.day === beads.follow;
      note(pointed, r.pointed && !same && !quiet ? r.pointed : null, r.pointed?.day ?? 0);
      const axis = step(2.24, 2.36, t) * (1 - step(2.78, 2.86, t));
      years.forEach((el, i) => {
        const y = axis > 0 ? r.line.years[i] : undefined;
        put(el, y && { x: y.x, y: r.line.bottom, r: 0 });
        el.style.opacity = axis.toFixed(2);
        if (y) el.textContent = String(y.year);
      });
      const standing =
        step(3.14, 3.24, t) * (1 - step(3.44, 3.47, t)) +
        step(3.7, 3.73, t) * (1 - step(3.97, 4, t));
      put(wall, standing > 0 ? { x: r.wall.x, y: r.wall.bottom, r: 0 } : null);
      wall.style.setProperty('--up', `${((r.wall.bottom - r.wall.top) * standing).toFixed(1)}px`);
      wall.style.setProperty('--seen', standing.toFixed(2));
      const label = t < 3.765 ? 'Aegis forecast' : 'Bell curve forecast';
      if (wall.textContent !== label) wall.textContent = label;
      crash.forEach((el, i) => put(el, r.crash[i], (r.crash[i]?.r ?? 0) + 12));
      const gap = r.rows.length ? r.rows[2].y - r.rows[0].y : 0;
      put(head, r.rows[0], -gap * (innerWidth < innerHeight ? 0.75 : 1));
      head.style.setProperty('--long', `${r.rows.length ? r.rows[1].x - r.rows[0].x : 0}px`);
      rows.forEach((el, i) => {
        const [a, b] = [r.rows[i * 2], r.rows[i * 2 + 1]];
        put(el, a);
        if (a) el.style.setProperty('--long', `${(b.x - a.x).toFixed(1)}px`);
      });
    },
  });
  page.classList.add('live');
  beads.resize();
  beads.wake();

  const pick = () => {
    const time = Date.parse(input.value);
    if (Number.isNaN(time)) return;
    beads.pick(dayOn(beads.days, time));
  };
  input.addEventListener('change', pick);

  const lenis = new Lenis({ lerp: 0.1, anchors: true });
  let tops: number[] = [];
  const scroll = () => beads.seek(chapterTime(tops, scrollY));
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

  return () => {
    cancelAnimationFrame(frame);
    watch.disconnect();
    removeEventListener('scroll', scroll);
    input.removeEventListener('change', pick);
    lenis.destroy();
    beads.dispose();
    page.classList.remove('live', 'named', 'landed');
  };
}
