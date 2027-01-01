/** What is known about each bead. Moves and limits are in hundredths of a percent. */
export type Data = {
  from: string;
  gaps: number[];
  start: number;
  move: number[];
  limit: number[];
  bell: number[];
  tested: [number, string];
  one: { day: number; call: 'BUY' | 'SELL' | 'HOLD'; votes: Record<string, number> };
};

export type Days = {
  count: number;
  date: number[];
  year: number[];
  /** The index at the close */
  price: number[];
  /** How far the day fell, where 1 is exactly the forecast. Below 0 it rose. */
  used: number[];
  bell: number[];
  past: number[];
  pastBell: number[];
  /** The days of the worst year, 2020, that fell past the forecast */
  crash: number[];
  /** The tested days: 1 if Aegis held the index, 0 if it was in cash, -1 for every other day */
  held: number[];
};

const DAY = 864e5;

export function read(d: Data): Days {
  let at = Date.parse(d.from);
  let close = d.start;
  const date = d.gaps.map((gap) => (at += gap * DAY));
  const price = d.move.map((m) => (close *= 1 + m / 1e4));
  const used = d.move.map((m, i) => -m / d.limit[i]);
  const bell = d.move.map((m, i) => -m / d.bell[i]);
  const year = date.map((t) => new Date(t).getUTCFullYear());
  const over = (list: number[]) => list.flatMap((x, i) => (x > 1 ? [i] : []));
  const past = over(used);
  const [first, flags] = d.tested;
  return {
    count: d.move.length,
    date,
    year,
    price,
    used,
    bell,
    past,
    pastBell: over(bell),
    crash: past.filter((i) => year[i] === 2020),
    held: date.map((_, i) => Number(flags[i - first] ?? -1)),
  };
}

/** The last trading day on or before a date, or the first day there is. */
export function dayOn(days: Days, time: number): number {
  let [low, high] = [0, days.count - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (days.date[middle] <= time) low = middle;
    else high = middle - 1;
  }
  return low;
}
