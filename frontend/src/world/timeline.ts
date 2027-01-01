/** Scroll position in, scene time out. Time runs from 0 to the number of chapters. */
export type Keys<T extends number | readonly number[]> = readonly (readonly [number, T])[];

const ease = (x: number) => x * x * (3 - 2 * x);
export const clamp = (x: number, low = 0, high = 1) => Math.min(high, Math.max(low, x));
export const step = (from: number, to: number, x: number) => ease(clamp((x - from) / (to - from)));

/** The value at time t, eased between keys and held at both ends. */
export function track<T extends number | readonly number[]>(t: number, keys: Keys<T>): T {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [at, to] = keys[i];
    if (t > at) continue;
    const [before, from] = keys[i - 1];
    const k = ease((t - before) / (at - before));
    if (typeof from === 'number') return (from + ((to as number) - from) * k) as T;
    return (from as readonly number[]).map(
      (n, j) => n + ((to as readonly number[])[j] - n) * k,
    ) as unknown as T;
  }
  return keys[keys.length - 1][1];
}

/** `tops` holds the top of every chapter and the end of the last one, in page pixels. */
export function chapterTime(tops: readonly number[], scroll: number): number {
  if (scroll <= tops[0]) return 0;
  for (let i = 1; i < tops.length; i++)
    if (scroll < tops[i]) return i - 1 + (scroll - tops[i - 1]) / (tops[i] - tops[i - 1]);
  return tops.length - 1;
}
