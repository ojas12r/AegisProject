'use client';
import { useState } from 'react';

export function Copy({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('done');
    } catch {
      setState('failed'); // the browser refused, so the text stays there to select by hand
    }
    setTimeout(() => setState('idle'), 2000);
  };
  return (
    <button className="copy" onClick={copy} aria-live="polite">
      {{ idle: 'Copy', done: 'Copied', failed: 'Select it to copy' }[state]}
    </button>
  );
}
