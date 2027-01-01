'use client';
import { useEffect, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  HistogramSeries,
  LineSeries,
  type IChartApi,
} from 'lightweight-charts';
import { day, money, signed, type Bar } from '@/lib/api';

type Chart = { api: IChartApi; draw: (bars: Bar[]) => void };

function build(el: HTMLElement): Chart {
  const chart = createChart(el, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: 'transparent' },
      textColor: '#565b66',
      fontFamily: 'Instrument Sans Variable, sans-serif',
      fontSize: 13,
    },
    grid: { vertLines: { visible: false }, horzLines: { color: '#e3e6e7' } },
    rightPriceScale: { borderVisible: false },
    timeScale: { borderVisible: false },
  });
  const quiet = { priceLineVisible: false, lastValueVisible: false };

  const candles = chart.addSeries(CandlestickSeries, {
    upColor: '#0a7d5f',
    wickUpColor: '#0a7d5f',
    downColor: '#d2402b',
    wickDownColor: '#d2402b',
    borderVisible: false,
  });
  const line = (color: string) =>
    chart.addSeries(LineSeries, {
      color,
      lineWidth: 2,
      crosshairMarkerVisible: false,
      ...quiet,
    });
  const fast = line('#1a1c26');
  const slow = line('#c98a3a');
  const volume = chart.addSeries(HistogramSeries, {
    priceScaleId: '',
    color: '#cfd4d6',
    ...quiet,
  });
  volume.priceScale().applyOptions({ scaleMargins: { top: 0.86, bottom: 0 } });

  const draw = (bars: Bar[]) => {
    candles.setData(
      bars.map((b) => ({ time: b.Date, open: b.Open, high: b.High, low: b.Low, close: b.Close })),
    );
    fast.setData(bars.map((b) => ({ time: b.Date, value: b.EMA_21 })));
    slow.setData(bars.map((b) => ({ time: b.Date, value: b.SMA_200 })));
    volume.setData(
      bars.some((b) => b.Volume > 0) ? bars.map((b) => ({ time: b.Date, value: b.Volume })) : [],
    );
    chart.timeScale().fitContent();
  };
  return { api: chart, draw };
}

export function PriceChart({ bars }: { bars: Bar[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<Chart>(null);

  useEffect(() => {
    const made = (chart.current = build(ref.current!));
    return () => made.api.remove();
  }, []);
  useEffect(() => chart.current?.draw(bars), [bars]);

  return (
    <div
      ref={ref}
      className="price"
      role="img"
      aria-label={`Daily prices from ${bars[0]?.Date} to ${bars.at(-1)?.Date}`}
    />
  );
}

type Series = { name: string; color: string; values: number[]; dash?: boolean };
const FORMATS = {
  growth: (n: number) => signed((n - 1) * 100, 0),
  times: (n: number) => n.toFixed(1) + '×',
  money,
};
export function Lines({
  dates,
  series,
  unit,
  height = 300,
  log = false,
}: {
  dates: string[];
  series: Series[];
  unit: keyof typeof FORMATS;
  height?: number;
  log?: boolean; // equal distances mean equal percentage changes, for long histories
}) {
  const format = FORMATS[unit];

  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [at, setAt] = useState<number | null>(null);

  useEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = log ? Math.log : (n: number) => n;
  const all = series.flatMap((s) => s.values.map(scale));
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const pad = (hi - lo) * 0.06 || 1;

  const right = 118;
  const x = (i: number) => (i / (dates.length - 1)) * (width - right);
  const y = (v: number) =>
    height - 30 - ((scale(v) - lo + pad) / (hi - lo + 2 * pad)) * (height - 44);

  const ends = series
    .map((s) => ({ ...s, end: s.values.at(-1)!, ly: y(s.values.at(-1)!) }))
    .sort((a, b) => a.ly - b.ly);

  ends.forEach((e, i) => {
    if (i && e.ly - ends[i - 1].ly < 36) e.ly = ends[i - 1].ly + 36;
  });
  const i = at ?? dates.length - 1;
  return (
    <div ref={ref} className="lines">
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={series.map((s) => `${s.name} ends at ${format(s.values.at(-1)!)}`).join(', ')}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt(
            Math.max(
              0,
              Math.min(
                dates.length - 1,
                Math.round(((e.clientX - r.left) / (width - right)) * (dates.length - 1)),
              ),
            ),
          );
        }}
        onPointerLeave={() => setAt(null)}
      >
        {series.map((s) => (
          <path
            key={s.name}
            fill="none"
            stroke={s.color}
            strokeWidth="2.5"
            strokeDasharray={s.dash ? '5 5' : undefined}
            strokeLinejoin="round"
            d={'M' + s.values.map((v, k) => `${x(k).toFixed(1)} ${y(v).toFixed(1)}`).join('L')}
          />
        ))}
        {at !== null && (
          <path d={`M${x(at)} 8V${height - 28}`} stroke="#1a1c26" strokeOpacity=".35" />
        )}
        {ends.map((e) => (
          <g key={e.name}>
            <circle cx={x(i)} cy={y(e.values[i])} r="4.5" fill={e.color} />
            <text x={width - right + 12} y={e.ly} fill={e.color} className="lab">
              {e.name}
            </text>
            <text x={width - right + 12} y={e.ly + 16} className="val">
              {format(e.values[i])}
            </text>
          </g>
        ))}
        <text x="0" y={height - 6} className="val">
          {day(dates[0])}
        </text>
        <text x={width - right} y={height - 6} textAnchor="end" className="val">
          {day(dates[i])}
        </text>
      </svg>
    </div>
  );
}
