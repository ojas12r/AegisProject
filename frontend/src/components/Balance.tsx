'use client';
import { useEffect, useRef } from 'react';
import { ACT, NAMES } from '@/lib/api';

export type Vote = { name: string; stance: number; weight: number };

type Spring = { at: number; to: number; speed: number; stiff: number; drag: number };
type Block = { x: Spring; y: Spring; pull: number; lands: number };
type Size = { w: number; h: number; cx: number; py: number; reach: number; arm: number; k: number };

const spring = (at: number, stiff: number, drag: number): Spring => ({
  at,
  to: at,
  speed: 0,
  stiff,
  drag,
});

const step = (s: Spring, dt: number) => {
  s.speed += (s.stiff * (s.to - s.at) - s.drag * s.speed) * dt;
  s.at += s.speed * dt;
};

const moving = (s: Spring) => Math.abs(s.to - s.at) > 0.02 || Math.abs(s.speed) > 0.05;

/** Tilt in degrees. Steeper near the middle, so a small lean is still visible. */
export const tilt = (balance: number) => Math.tanh(balance * 2.1) * 9.5;

function measure(el: SVGSVGElement): Size {
  const { width: w, height: h } = el.getBoundingClientRect();
  const small = w < 640;
  const arm = Math.min(w / 2 - (small ? 14 : 48), 720);
  return {
    w,
    h,
    cx: w / 2,
    py: h - (small ? 78 : Math.min(112, h * 0.44)),
    arm,
    reach: arm - (small ? 40 : 90),
    k: small ? 0.66 : 1.12,
  };
}

export type Spot = { x: number; y: number; w: number; h: number };

/** Where each block sits. Blocks that would overlap pile up, and a pile too tall for the space gets thinner. */
export function stack(votes: Vote[], s: Pick<Size, 'k' | 'reach' | 'py'>): Spot[] {
  const pile = (thin: number) => {
    const spots: Spot[] = [];
    for (const v of votes) {
      const w = (58 + v.weight * 210) * s.k;
      const h = (24 + v.weight * 92) * s.k * thin;
      const x = v.stance * s.reach;
      const under = spots.filter((p) => Math.abs(p.x - x) < (p.w + w) / 2 + 3);
      spots.push({ x, w, h, y: Math.max(6, ...under.map((p) => p.y + p.h + 3)) });
    }
    return spots;
  };
  const spots = pile(1);
  const top = Math.max(...spots.map((p) => p.y + p.h));
  return top > s.py ? pile((s.py - 15) / (top - 15)) : spots;
}

/**
 * The verdict as a balance. Each vote stands where its stance puts it and is as big as its share of
 * the vote, so the tilt is the weighted sum that decides the call. When an end comes down to its
 * dashed line, the panel acts.
 */
export function Balance({
  votes,
  picked,
  onPick,
  onMove,
}: {
  votes: Vote[];
  picked?: string | null;
  onPick?: (name: string) => void;
  onMove?: (name: string, stance: number) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const arm = useRef<SVGGElement>(null);
  const groups = useRef(new Map<string, SVGGElement>());
  const blocks = useRef(new Map<string, Block>());
  const angle = useRef(spring(0, 70, 13));
  const size = useRef<Size>(null);
  const wake = useRef(() => {});
  const layout = useRef(() => {});
  const justDragged = useRef(false);

  const balance = votes.reduce((sum, v) => sum + v.stance * v.weight, 0);
  const byWeight = [...votes].sort((a, b) => b.weight - a.weight);

  // Place every block for the current votes. Runs after each render and on resize.
  layout.current = () => {
    const el = svg.current;
    if (!el) return;
    const s = (size.current = measure(el));
    if (!s.w) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const now = performance.now();
    const font = s.w < 640 ? 12 : 17;

    const set = (name: string, values: Record<string, string | number>) => {
      const node = el.querySelector(`[data-part="${name}"]`)!;
      for (const key in values) node.setAttribute(key, String(values[key]));
    };
    const foot = s.w < 640 ? 34 : 60;
    set('stand', { d: `M${s.cx} ${s.py + 4}L${s.cx + foot} ${s.h}H${s.cx - foot}Z` });
    set('bar', { x: -s.arm, width: 2 * s.arm });

    const act = (tilt(ACT) * Math.PI) / 180;
    const line = s.w < 640 ? 24 : 44;
    for (const [name, side] of [
      ['sell', -1],
      ['buy', 1],
    ] as const) {
      const y = s.py + s.arm * Math.sin(act) + 8;
      const end = s.cx + side * s.arm * Math.cos(act);
      set(`${name}-line`, { d: `M${end - side * line * 1.6} ${y}H${end + side * line * 0.2}` });
      set(`${name}-text`, { x: end - side * line * 0.7, y: y + font + 8, 'font-size': font + 2 });
    }

    // A voice that fell silent leaves the beam, and drops on again if it returns.
    for (const name of blocks.current.keys()) {
      if (!votes.some((v) => v.name === name)) blocks.current.delete(name);
    }

    const spots = stack(byWeight, s);
    const thinnest = Math.min(...spots.map((p) => p.h));
    const label = Math.min(font, thinnest * 0.62);
    byWeight.forEach((v, order) => {
      const { x, y, w, h } = spots[order];
      let block = blocks.current.get(v.name);
      if (!block) {
        block = { x: spring(x, 120, 20), y: spring(-y - 44, 120, 20), pull: 0, lands: 0 };
        block.lands = now + 120 + order * 90; // they settle one after another, heaviest first
        blocks.current.set(v.name, block);
      }
      block.x.to = x;
      block.y.to = -y;
      block.pull = v.stance * v.weight;

      const [rect, text] = groups.current.get(v.name)!.children;
      rect.setAttribute('x', String(-w / 2));
      rect.setAttribute('y', String(-h));
      rect.setAttribute('width', String(w));
      rect.setAttribute('height', String(h));
      text.setAttribute('y', String(-h / 2 + label * 0.35));
      text.setAttribute('font-size', String(label));

      if (still) {
        block.lands = 0;
        Object.assign(block.x, { at: x, speed: 0 });
        Object.assign(block.y, { at: -y, speed: 0 });
      }
    });
    if (still) Object.assign(angle.current, { at: tilt(balance), speed: 0 });
    wake.current();
  };

  useEffect(() => layout.current());

  useEffect(() => {
    let frame = 0;
    let before = 0;

    const draw = (now: number) => {
      const s = size.current!;
      const dt = Math.min(0.034, (now - before) / 1000) / 2;
      before = now;
      let busy = false;
      let pull = 0;

      for (const [name, b] of blocks.current) {
        const group = groups.current.get(name);
        if (!group) continue;
        if (now >= b.lands) {
          for (let n = 0; n < 2; n++) {
            step(b.x, dt);
            step(b.y, dt);
          }
          if (b.lands && Math.abs(b.y.at - b.y.to) < 14) b.lands = 0;
        }
        if (!b.lands) pull += b.pull; // a block only counts once it has landed
        busy ||= !!b.lands || moving(b.x) || moving(b.y);
        group.style.opacity = now >= b.lands || !b.lands ? '1' : '0';
        group.setAttribute('transform', `translate(${b.x.at.toFixed(2)} ${b.y.at.toFixed(2)})`);
      }

      angle.current.to = tilt(pull);
      for (let n = 0; n < 2; n++) step(angle.current, dt);
      busy ||= moving(angle.current);
      arm.current?.setAttribute(
        'transform',
        `translate(${s.cx} ${s.py}) rotate(${angle.current.at.toFixed(3)})`,
      );
      frame = busy ? requestAnimationFrame(draw) : 0;
    };

    wake.current = () => {
      if (frame) return;
      before = performance.now();
      frame = requestAnimationFrame(draw);
    };
    wake.current();

    const watch = new ResizeObserver(() => layout.current());
    watch.observe(svg.current!);
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
      wake.current = () => {};
    };
  }, []);

  // A drag moves the block's vote, a plain press asks for its reason.
  const grab = (name: string) => (e: React.PointerEvent<SVGGElement>) => {
    if (!onMove) return;
    const target = e.currentTarget;
    const from = e.clientX;
    let dragged = false;
    target.setPointerCapture(e.pointerId);

    const move = (ev: PointerEvent) => {
      if (!dragged && Math.abs(ev.clientX - from) < 6) return;
      dragged = true;
      const { cx, reach } = size.current!;
      const left = svg.current!.getBoundingClientRect().left;
      const stance = (ev.clientX - left - cx) / reach;
      onMove(name, Math.max(-1, Math.min(1, Math.round(stance * 50) / 50)));
    };
    const drop = () => {
      target.removeEventListener('pointermove', move);
      justDragged.current = dragged; // the browser sends a click right after a drag ends
      setTimeout(() => (justDragged.current = false));
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', drop, { once: true });
    target.addEventListener('pointercancel', drop, { once: true });
  };

  const nudge = (v: Vote) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPick?.(v.name);
    }
    const way = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (way && onMove) {
      e.preventDefault();
      onMove(v.name, Math.max(-1, Math.min(1, Math.round((v.stance + way * 0.1) * 100) / 100)));
    }
  };

  return (
    <svg
      ref={svg}
      className="balance"
      role="group"
      aria-label={`Balance of opinion, ${balance.toFixed(2)} on a scale from minus one, sell, to plus one, buy`}
    >
      <path data-part="stand" className="stand" />
      <path data-part="sell-line" className="mark" />
      <text data-part="sell-text">Sell</text>
      <path data-part="buy-line" className="mark" />
      <text data-part="buy-text">Buy</text>
      <g ref={arm}>
        <rect data-part="bar" className="bar-line" y="-5" height="10" rx="5" />
        {byWeight.map((v) => (
          <g
            key={v.name}
            ref={(el) => {
              if (el) groups.current.set(v.name, el);
            }}
            transform="translate(0 -4000)"
            className={'block' + (onMove ? ' loose' : '')}
            role="button"
            tabIndex={0}
            aria-pressed={picked === v.name}
            aria-label={`${NAMES[v.name]}, ${Math.round(v.weight * 100)}% of the vote, leaning ${v.stance > 0.05 ? 'buy' : v.stance < -0.05 ? 'sell' : 'neither way'}`}
            onPointerDown={grab(v.name)}
            onClick={() => !justDragged.current && onPick?.(v.name)}
            onKeyDown={nudge(v)}
          >
            <rect rx="4" />
            <text>{NAMES[v.name]}</text>
          </g>
        ))}
      </g>
    </svg>
  );
}
