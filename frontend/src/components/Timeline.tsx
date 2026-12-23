'use client';
import { useEffect, useRef, useState } from 'react';
import { day, VERDICT, type Call } from '@/lib/api';

export type Point = { date: string; price: number; call: Call };

const COLOR: Record<Call, string> = { BUY: '#8fe6c6', SELL: '#ff9d86', HOLD: '#4a5686' };
const BEAT = 300; // milliseconds per trading day

/** Steps through the days on its own until the last one. */
export function usePlay(length: number, at: number, seek: (i: number) => void) {
  const [playing, setPlaying] = useState(false);
  const now = useRef(at);
  now.current = at;

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      if (now.current >= length - 1) setPlaying(false);
      else seek(now.current + 1);
    }, BEAT);
    return () => clearInterval(timer);
  }, [playing, length, seek]);

  const toggle = () => {
    if (!playing && at >= length - 1) seek(0);
    setPlaying(!playing);
  };
  return { playing, toggle, stop: () => setPlaying(false), start: () => setPlaying(true) };
}

/** The price line with one bar per day beneath it, coloured by that day's verdict. */
export function Timeline({
  points,
  at,
  playing,
  onToggle,
  onSeek,
}: {
  points: Point[];
  at: number;
  playing: boolean;
  onToggle: () => void;
  onSeek: (i: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = canvas.current!;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const el = canvas.current!;
    const height = el.clientHeight;
    if (!width || !points.length) return;

    const scale = devicePixelRatio || 1;
    el.width = Math.round(width * scale);
    el.height = Math.round(height * scale);
    const c = el.getContext('2d')!;
    c.scale(scale, scale);

    const prices = points.map((p) => p.price);
    const low = Math.min(...prices);
    const high = Math.max(...prices);
    const slot = width / points.length;
    const x = (i: number) => (i + 0.5) * slot;
    const y = (v: number) => 8 + (1 - (v - low) / (high - low || 1)) * (height - 44);

    points.forEach((p, i) => {
      c.globalAlpha = i <= at ? 1 : 0.3;
      c.fillStyle = COLOR[p.call];
      c.fillRect(i * slot, height - 16, Math.max(1, slot - (slot > 4 ? 1 : 0)), 16);
    });

    const line = (from: number, to: number, alpha: number) => {
      c.globalAlpha = alpha;
      c.beginPath();
      for (let i = from; i <= to; i++) c.lineTo(x(i), y(prices[i]));
      c.strokeStyle = '#fff';
      c.lineWidth = 2.25;
      c.lineJoin = 'round';
      c.stroke();
    };
    line(at, points.length - 1, 0.25);
    line(0, at, 1);

    c.globalAlpha = 1;
    c.fillStyle = '#fff';
    c.fillRect(x(at) - 1, 0, 2, height);
    c.beginPath();
    c.arc(x(at), y(prices[at]), 6, 0, 7);
    c.fill();
  }, [points, at, width]);

  const p = points[at];
  return (
    <div className="timeline">
      <button className="play" onClick={onToggle} aria-label={playing ? 'Pause' : 'Play the days'}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={playing ? 'M5 3h5v18H5zM14 3h5v18h-5z' : 'M6 3l15 9-15 9z'} />
        </svg>
      </button>
      <div className="track">
        <canvas ref={canvas} />
        <input
          type="range"
          min={0}
          max={points.length - 1}
          value={at}
          aria-label="Day"
          aria-valuetext={p && `${day(p.date)}, ${VERDICT[p.call]}`}
          onChange={(e) => onSeek(+e.target.value)}
        />
      </div>
    </div>
  );
}
