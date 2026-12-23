'use client';
import { useState } from 'react';
import { Balance } from './Balance';
import { lean, reason } from '@/lib/words';
import { day, signed, VERDICT, type ReplayDay } from '@/lib/api';

export type Example = { label: string; day: ReplayDay; later: number };

/** Four recorded days in a product window. Choosing one slides the same blocks to that day's votes. */
export function Verdicts({ examples }: { examples: Example[] }) {
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const { day: d, later } = examples[index];

  return (
    <div className="window">
      <div className="window-bar">
        <b>Nifty 50</b>
        <div className="choices" role="group" aria-label="Recorded days">
          {examples.map((e, i) => (
            <button key={e.label} aria-pressed={i === index} onClick={() => setIndex(i)}>
              {e.label}
            </button>
          ))}
        </div>
      </div>
      <div className={`window-body stage ${d.call.toLowerCase()}`}>
        <div className="readout">
          <strong>{VERDICT[d.call]}</strong>
          <p>
            <b>{day(d.date)}</b>
            <br />
            {lean(d.balance, d.call, d.vetoed)}
          </p>
          <p className="later">
            Five sessions later
            <b>{signed(later)}</b>
          </p>
        </div>
        <Balance
          votes={Object.entries(d.voices).map(([name, [stance, weight]]) => ({
            name,
            stance,
            weight,
          }))}
          picked={picked}
          onPick={(name) => setPicked(picked === name ? null : name)}
        />
      </div>
      <p className="window-note" aria-live="polite">
        {picked && d.voices[picked] ? reason(picked, d) : 'Select a block to read its reason.'}
      </p>
    </div>
  );
}
