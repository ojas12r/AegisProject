/** The first and the last day of a year, as positions in the record. */
export function yearOf(data: { from: string; gaps: number[] }, year: number): [number, number] {
  const edge = (y: number) => (Date.UTC(y, 0, 1) - Date.parse(data.from)) / 864e5;
  let day = 0;
  let first = -1;
  let last = -1;
  data.gaps.forEach((gap, i) => {
    day += gap;
    if (day >= edge(year) && first < 0) first = i;
    if (day < edge(year + 1)) last = i;
  });
  return [first, last];
}
